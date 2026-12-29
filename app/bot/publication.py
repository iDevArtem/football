import logging

from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.types import Message
from bson import ObjectId

from app.api.sync import watch_publication
from app.bot import access, cards, dialogs
from app.bot.dialogs import AdminMenu
from app.bot.keyboards import broadcast_groups_keyboard
from app.config.limits import limits
from app.db import mongo
from app.repositories import chats as chat_store, games as game_store, users as user_store
from app.repositories.games import HISTORY_STATUSES
from app.services import activity_notifications, chat_access, rich_message


logger = logging.getLogger(__name__)


async def render_broadcast_menu(
    bot,
    tg_chat_id: int,
    game_id: str,
    message: Message | None = None,
    *,
    user: dict | None = None,
) -> None:
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        return
    user_doc = user if isinstance(user, dict) else await access.safe_get_user_by_tg(user_store.UserRepository(db), tg_chat_id)
    if user_doc is None:
        user_doc = {"_id": ObjectId(), "telegram_id": tg_chat_id, "is_super_admin": access.is_admin(tg_chat_id), "is_active": True}
    chats = await chat_access.list_accessible_chats(bot, db, user_doc)
    linked_ids = {m["chat_id"] for m in game.get("messages", [])}
    kb = broadcast_groups_keyboard(game_id, chats, linked_ids)
    text = (
        "📢 <b>Клич в группах</b>\n\n"
        "Бот отвечает на карточку в каждой группе, когда игрок записывается или выходит. "
        "Предыдущий ответ бот удаляет, если Telegram разрешает.\n\n"
        "• ➕ — опубликовать карточку в чате\n"
        "• ✅ — отозвать (удалить) карточку из чата\n"
        "• 🔄 Вниз — переотправить свежую карточку вниз чата (старая удаляется)\n"
    )
    if len(chats) > limits.max_publish_chats:
        text += f"За раз можно опубликовать карточку в {limits.max_publish_chats} чатах. Остальные выберите отдельно.\n"
    if not chats:
        text += "\n<i>Нет доступных групп. Добавьте бота в группу или напишите в ней сообщение.</i>"
    if message and getattr(getattr(message, "chat", None), "type", None) == "private":
        try:
            await message.edit_text(text, reply_markup=kb, parse_mode="HTML")
            return
        except TelegramBadRequest:
            pass
    await dialogs.send_private_message(bot, tg_chat_id, text, reply_markup=kb, parse_mode="HTML")


async def _remove_cards(bot, game: dict, chat_id: int, *, repost: bool) -> None:
    for card in game.get("messages", []):
        if card["chat_id"] != chat_id:
            continue
        try:
            await bot.delete_message(chat_id=chat_id, message_id=card["message_id"])
        except (TelegramBadRequest, TelegramForbiddenError):
            if repost:
                try:
                    await bot.edit_message_reply_markup(
                        chat_id=chat_id, message_id=card["message_id"], reply_markup=None,
                    )
                except Exception:
                    logger.debug("Failed to disable previous game card", exc_info=True)
        if card.get("venue_message_id"):
            try:
                await bot.delete_message(chat_id=chat_id, message_id=card["venue_message_id"])
            except (TelegramBadRequest, TelegramForbiddenError):
                pass
            except Exception:
                if not repost:
                    raise
                logger.debug("Failed to delete old venue", exc_info=True)


async def link_group_card(bot, repo, game, chat_id, message_id, title, *, repost, photo=False):
    """Only replace a published card once Telegram has accepted its successor."""
    game_id = str(game["_id"])
    if repost:
        await repo.remove_linked_message(game_id, chat_id)
    await repo.add_linked_message(game_id, chat_id, message_id, title, **({"photo": True} if photo else {}))
    if repost:
        await _remove_cards(bot, game, chat_id, repost=True)
        await activity_notifications.clear_activity_notifications(bot, game, chat_ids=[chat_id])


async def publish(menu: AdminMenu, action: str) -> None:
    callback, game_id, user = menu.callback, menu.game_id, menu.user
    bot = callback.bot
    db = mongo.get_db()
    repo = menu.game_repo

    async def refresh():
        await render_broadcast_menu(bot, callback.from_user.id, game_id, callback.message, user=user)

    if action == "broadcast_menu":
        await refresh()
        await callback.answer()
        return

    batch = action in {"pub_all", "repub_all"}
    repost = action.startswith("repub")
    if batch:
        chats = await chat_access.list_accessible_chats(bot, db, user)
    else:
        try:
            cid = int(action.split(":", 1)[1])
            if not -(2**63) <= cid < 2**63:
                raise ValueError
        except ValueError:
            await callback.answer("Некорректный ID чата", show_alert=True)
            return
        remove = action.startswith("unpub:")
        if not await chat_access.verify_user_can_publish_to_chat(bot, db, user, cid):
            suffix = "" if remove else " для публикации"
            await callback.answer("Нет доступа к этой группе" + suffix, show_alert=True)
            return
        if remove:
            fresh = await repo.get(game_id)
            if not fresh or not await access.can_manage_match(db, user, fresh):
                await callback.answer("Игра недоступна для публикации", show_alert=True)
                return
            await _remove_cards(bot, fresh, cid, repost=False)
            await repo.remove_linked_message(game_id, cid)
            await activity_notifications.clear_activity_notifications(bot, fresh, chat_ids=[cid])
            await refresh()
            await callback.answer("Удалено из группы")
            return
        chat = await db.chats.find_one({"chat_id": cid})
        title = chat.get("title", str(cid)) if isinstance(chat, dict) else "Группа"
        chats = [{"chat_id": cid, "title": title}]

    # Telegram permission checks may outlive the original game or organizer assignment.
    sync_if_changed = watch_publication(game_id, bot, db)
    game = await repo.get(game_id)
    if not game or game.get("status") in HISTORY_STATUSES:
        await callback.answer("Игра недоступна для публикации", show_alert=True)
        return
    if not await access.can_manage_match(db, user, game):
        await callback.answer("Управление доступно только организатору", show_alert=True)
        return
    if batch:
        linked = {m["chat_id"] for m in game.get("messages", [])}
        chats = [c for c in chats if (c["chat_id"] in linked) == repost]
        if len(chats) > limits.max_publish_chats:
            await callback.answer(
                f"Лимит за одну публикацию — {limits.max_publish_chats} чатов. Выберите группы отдельно.",
                show_alert=True,
            )
            return

    participants, payments, markup, preview = await cards.load_game_card(db, game)
    photo = await cards.group_photo(db, game, participants) if chats else None
    failed = 0
    for chat in chats:
        cid = chat["chat_id"]
        title = chat.get("title", str(cid))
        try:
            sent = await rich_message.send_game_message(
                bot, cid, game, participants, payments=payments, reply_markup=markup, link_preview_options=preview,
                photo=photo,
            )
            await link_group_card(bot, repo, game, cid, sent.message_id, title, repost=repost,
                                  photo=bool(getattr(sent, "photo", None)))
            if not batch:
                sync_if_changed()
        except (TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter) as exc:
            failed += 1
            if cards.is_chat_deactivated_error(exc):
                await chat_store.ChatRepository(db).set_active_status(cid, False)
            logger.warning("Failed to publish game %s to chat %s: %s", game_id, cid, exc)
            if not batch:
                await callback.answer("Не удалось отправить сообщение в чат", show_alert=True)
                await refresh()
                return

    if batch:
        sync_if_changed()
    if not repost and game.get("club_id") is not None:
        cards.safe_trigger_dm_broadcast(game_id, bot=bot)
    if batch:
        await refresh()
        if failed:
            await callback.answer(
                f"Не удалось отправить карточку в {failed} из {len(chats)} групп. Повторите отправку для этих групп.",
                show_alert=True,
            )
            return
        await callback.answer("Переотправлено во всех группах" if repost else "Опубликовано во всех группах")
    else:
        await callback.answer(f"Переотправлено вниз в {title}" if repost else f"Опубликовано в {title}")
        await refresh()
