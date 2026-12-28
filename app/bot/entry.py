import html
from urllib.parse import urlparse

from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.types import (
    CallbackQuery, ChatMemberUpdated, InlineKeyboardButton, InlineKeyboardMarkup, Message,
)
from bson import ObjectId

from app.bot import access, dialogs, editing
from app.config import settings as config
from app.db import mongo
from app.repositories import chats as chat_store, users as user_store
from app.repositories.auth_tokens import AuthTokenRepository
from app.repositories.users import ConflictError


async def on_my_chat_member(event: ChatMemberUpdated) -> None:
    if event.chat.type in ("group", "supergroup"):
        db = mongo.get_db()
        chat_repo = chat_store.ChatRepository(db)
        is_active = event.new_chat_member.status in ("member", "administrator")
        if is_active:
            added_by_oid = None
            if getattr(event, "from_user", None):
                db_user = await access.resolve_user(db, event.from_user)
                added_by_oid = db_user["_id"]
            await chat_repo.upsert_chat(
                event.chat.id,
                event.chat.title or "Группа",
                event.chat.type,
                added_by=added_by_oid,
            )
        else:
            await chat_repo.set_active_status(event.chat.id, False)


async def start(message: Message, state: FSMContext | None = None) -> None:
    if message.from_user:
        await dialogs.reset_private_input(state, message.from_user.id)
        dialogs.PENDING_ROSTER_VERIFICATIONS.pop(message.from_user.id, None)

    db = mongo.get_db()
    is_private = not access.is_group_chat(message)
    text = (message.text or "").strip()
    parts = text.split(maxsplit=1)
    payload = parts[1].strip() if len(parts) > 1 else ""

    if message.from_user and payload.startswith("link_"):
        if not is_private:
            await message.reply(
                "❌ Для привязки Telegram перейдите по ссылке в личные сообщения с ботом."
            )
            return
        raw_token = payload[len("link_"):].strip()
        token_repo = AuthTokenRepository(db)
        user_repo = user_store.UserRepository(db)
        token_doc = await token_repo.consume_token(raw_token, "telegram_link")
        if not token_doc:
            existing = await access.safe_get_user_by_tg(user_repo, message.from_user.id)
            if isinstance(existing, dict) and "_id" in existing:
                await user_repo.set_bot_started(existing["_id"], True)
            await message.answer(
                "❌ Ссылка для привязки Telegram недействительна или уже использована.\n"
                "Запросите новую ссылку в настройках профиля."
            )
            return

        try:
            await user_repo.link_telegram(
                token_doc["user_id"],
                message.from_user.id,
                getattr(message.from_user, "username", None),
                mark_bot_started=True,
            )
        except ConflictError:
            existing = await access.safe_get_user_by_tg(user_repo, message.from_user.id)
            if isinstance(existing, dict) and "_id" in existing:
                await user_repo.set_bot_started(existing["_id"], True)
            await message.answer(
                "❌ Этот Telegram-аккаунт уже привязан к другому профилю.\n"
                "Отвяжите его от другого аккаунта или войдите через Telegram."
            )
            return
        except ValueError:
            await message.answer("❌ Не удалось привязать аккаунт: профиль не найден.")
            return

        await message.answer(
            "✅ Telegram успешно привязан к вашему аккаунту!\n"
            "Теперь вы будете получать карточки игр клуба и уведомления прямо здесь."
        )
        return

    if message.from_user and payload.startswith("auth_"):
        if not is_private:
            await message.reply(
                "❌ Для входа на сайт откройте ссылку в личных сообщениях с ботом."
            )
            return
        raw_token = payload[len("auth_"):].strip()
        token_repo = AuthTokenRepository(db)
        token_doc = await token_repo.begin_telegram_login_confirm(
            raw_token,
            message.from_user.id,
        )
        if not token_doc:
            await message.answer(
                "❌ Ссылка для входа недействительна или устарела. Начните вход на сайте заново."
            )
            return

        host = urlparse((config.get_settings().webapp_url or "").strip()).netloc
        host_suffix = f" (<b>{html.escape(host)}</b>)" if host else ""
        kb = InlineKeyboardMarkup(
            inline_keyboard=[
                [
                    InlineKeyboardButton(
                        text="✅ Подтвердить вход",
                        callback_data=f"tgauth:ok:{token_doc['_id']}",
                    ),
                    InlineKeyboardButton(
                        text="❌ Отмена",
                        callback_data=f"tgauth:no:{token_doc['_id']}",
                    ),
                ]
            ]
        )
        await message.answer(
            f"🔐 Запрос на вход на сайт{host_suffix}.\n\n"
            "Если это вы нажали «Продолжить через Telegram» в браузере — подтвердите вход:",
            reply_markup=kb,
            parse_mode="HTML",
        )
        return

    db_user = None
    if message.from_user:
        db_user = await access.resolve_user(db, message.from_user, mark_bot_started=is_private)

    if await dialogs.process_pending_private_action(message, db_user=db_user):
        return

    await message.answer(
        "⚽ Бот для записи на футбол.\n\n"
        "Команды:\n"
        f"• <code>/new_game {editing.example_start()}</code> — создать игру\n"
        "• <code>/my_games</code> — мои активные игры\n\n"
        "Формат создания: <code>/new_game ГГГГ-ММ-ДД ЧЧ:ММ</code>\n"
        "(по умолчанию: макс 15 чел, аренда 600 грн/час, 90 мин)",
        parse_mode="HTML",
    )


async def _safe_edit_tgauth_message(callback: CallbackQuery, text: str) -> None:
    if not callback.message or not hasattr(callback.message, "edit_text"):
        return
    try:
        await callback.message.edit_text(text, reply_markup=None)
    except TelegramBadRequest:
        pass


async def handle_telegram_login_callback(callback: CallbackQuery) -> None:
    """Handle confirm/cancel inline buttons for deep-link web login."""
    parts = (callback.data or "").split(":")
    if (
        len(parts) != 3
        or parts[1] not in ("ok", "no")
        or not ObjectId.is_valid(parts[2])
        or not callback.from_user
    ):
        await callback.answer("Некорректный запрос", show_alert=True)
        return

    action = parts[1]
    token_oid = ObjectId(parts[2])
    db = mongo.get_db()
    token_repo = AuthTokenRepository(db)

    if action == "no":
        cancelled = await token_repo.cancel_telegram_login(token_oid, callback.from_user.id)
        if cancelled:
            await _safe_edit_tgauth_message(callback, "❌ Вход на сайт отменён.")
        else:
            await _safe_edit_tgauth_message(callback, "⌛ Запрос на вход уже недействителен.")
        await callback.answer()
        return

    db_user = await access.resolve_user(db, callback.from_user, mark_bot_started=True)
    if not bool(db_user.get("is_active", True)):
        await token_repo.cancel_telegram_login(token_oid, callback.from_user.id)
        await _safe_edit_tgauth_message(callback, "❌ Ваш аккаунт деактивирован.")
        await callback.answer()
        return

    confirmed = await token_repo.confirm_telegram_login(
        token_oid,
        callback.from_user.id,
        db_user["_id"],
    )
    if confirmed:
        await _safe_edit_tgauth_message(
            callback,
            "✅ Вход подтверждён!\n\nМожете вернуться в браузер — страница авторизуется автоматически.",
        )
    else:
        await _safe_edit_tgauth_message(
            callback,
            "⌛ Ссылка для входа устарела или уже использована. Начните вход на сайте заново.",
        )
    await callback.answer()
