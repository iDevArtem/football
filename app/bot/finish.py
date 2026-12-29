import asyncio

from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.types import Message

from app.bot import access, cards, dialogs
from app.bot.dialogs import AdminFinishGameState, AdminMenu
from app.bot.keyboards import admin_finish_game_keyboard, admin_post_finish_keyboard
from app.config.limits import limits
from app.db import mongo
from app.services.game_registration import GATHERING
from app.repositories import games as game_store
from app.services import rich_message
from app.services.live import LOCKED
from app.services.game_money import free_game


async def finish_game_cmd(message: Message, state: FSMContext) -> None:
    if not message.from_user:
        return
    db = mongo.get_db()
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=(not access.is_group_chat(message)))
    game = await access.get_active_game_or_reply(message)
    if not game:
        return
    if not await access.can_manage_match(db, db_user, game):
        await message.reply("❌ Управлять игрой может только организатор.")
        return
    game_id = str(game["_id"])
    if game.get("status") in {"cancelled", "finished", "payment_collection", "closed"}:
        await message.reply(f"❌ Игра уже в статусе «{game.get('status')}».")
        return
    if game.get("status") in GATHERING:
        await message.reply("Сначала подтвердите встречу.")
        return
    if game.get("live", {}).get("state") in LOCKED:
        await message.reply("Подтвердите итог в LIVE в карточке игры.")
        return
    uid = message.from_user.id
    sent = await dialogs.send_private_message(
        message.bot,
        uid,
        "🏁 <b>Завершение игры</b>\n\n"
        "Отправьте <b>фото</b>, <b>видео</b> или <b>текстовый отчет</b> (счёт, яркие моменты, комментарий).\n"
        "Медиа и текст прикрепятся прямо к карточке матча во всех группах.\n\n"
        "<i>Или выберите действие ниже:</i>",
        reply_markup=admin_finish_game_keyboard(game_id),
        parse_mode="HTML",
    )
    if not sent:
        await dialogs.temporary_reply(message, "❌ Напиши боту /start в личке, чтобы завершить игру.")
        return
    await dialogs.reset_private_input(state, uid)
    pending_finish = {"game_id": game_id, "admin_message_id": getattr(sent, "message_id", None)}
    dialogs.set_pending(dialogs.PENDING_FINISH_INPUTS, uid, pending_finish)
    if not access.is_group_chat(message):
        await state.set_state(AdminFinishGameState.waiting_content)
        await state.update_data(**pending_finish)
    else:
        await dialogs.delete_message_safely(message)


FINISH_ALBUM_BUFFERS: dict[str, list[Message]] = {}


async def admin_finish_game_content(message: Message, state: FSMContext) -> None:
    uid = message.from_user.id
    data = (await state.get_data()) if state else {}
    if not data or not data.get("game_id"):
        data = dialogs.get_pending(dialogs.PENDING_FINISH_INPUTS, uid) or {}
    game_id = data.get("game_id")
    admin_message_id = data.get("admin_message_id")

    # Album buffering for multi-photo/video uploads (Telegram sends albums as separate messages)
    if message.media_group_id:
        group_id = message.media_group_id
        if group_id in FINISH_ALBUM_BUFFERS:
            FINISH_ALBUM_BUFFERS[group_id].append(message)
            return

        FINISH_ALBUM_BUFFERS[group_id] = [message]
        await asyncio.sleep(0.35)
        messages = FINISH_ALBUM_BUFFERS.pop(group_id, [message])
    else:
        messages = [message]

    db = mongo.get_db()
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id) if game_id else None
    if not game or not await access.can_manage_match(db, db_user, game):
        for m in messages:
            await dialogs.delete_message_safely(m)
        dialogs.PENDING_FINISH_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        return

    if game.get("live", {}).get("state") in LOCKED:
        dialogs.PENDING_FINISH_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.reply("Подтвердите итог в LIVE в карточке игры.")
        return

    if game.get("status") in {"finished", "payment_collection", "cancelled", "closed"}:
        dialogs.PENDING_FINISH_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.answer("❌ Игра уже завершена или отменена. Отчёт не отправлен.")
        return

    media_items = []
    finish_note = None

    for m in messages:
        if m.photo:
            media_items.append({"type": "photo", "file_id": m.photo[-1].file_id})
        elif m.video:
            media_items.append({"type": "video", "file_id": m.video.file_id})
        elif m.text:
            finish_note = m.text.strip() or finish_note

        if m.caption and not finish_note:
            finish_note = m.caption.strip()

        await dialogs.delete_message_safely(m)

    if finish_note and len(finish_note) > limits.max_finish_note_length:
        await message.answer(f"❌ Сократите отчёт до {limits.max_finish_note_length} символов и отправьте ещё раз.")
        return
    if not media_items and not finish_note:
        await message.answer(
            "❌ Отправьте <b>фото</b>, <b>видео</b> или <b>текстовый отчет</b> (или нажмите «Завершить без отчета»).",
            reply_markup=admin_finish_game_keyboard(game_id),
            parse_mode="HTML",
        )
        return

    dialogs.PENDING_FINISH_INPUTS.pop(uid, None)
    if state:
        await state.clear()

    if not await game_repo.finish_game(
        game_id,
        finish_note=finish_note,
        media_items=media_items,
    ):
        await message.answer("❌ Статус игры изменился. Отчёт не отправлен.")
        return
    game = await game_repo.get(game_id)
    await cards.update_game_message(message.bot, game)

    if media_items:
        unique_chat_ids = list(dict.fromkeys(
            m["chat_id"] for m in game.get("messages", []) if "chat_id" in m
        ))
        await rich_message.broadcast_media_report(message.bot, unique_chat_ids, media_items)

    post_finish_text = (
        "🏁 <b>Игра завершена! Отчёт опубликован в группах.</b>\n\n"
        + ("Можно убрать игру в архив." if free_game(game) else "Теперь можно перейти к расчёту аренды и сбору оплат.")
    )
    await dialogs.update_prompt(message, admin_message_id, post_finish_text, admin_post_finish_keyboard(game_id, free=free_game(game)))


async def finish_action(menu: AdminMenu, action: str, game: dict, state: FSMContext) -> None:
    callback, game_id = menu.callback, menu.game_id
    uid = callback.from_user.id
    game_repo = menu.game_repo
    if game.get("live", {}).get("state") in LOCKED:
        await callback.answer("Подтвердите итог в LIVE в карточке игры.", show_alert=True)
        return
    if game.get("status") in {"finished", "payment_collection"}:
        await callback.answer("Нельзя завершить игру в текущем статусе", show_alert=True)
        return
    if action == "finish_game":
        dialogs.clear_user_pending_inputs(uid)
        text = (
            "🏁 <b>Завершение игры</b>\n\n"
            "Отправьте <b>фото</b>, <b>видео</b> или <b>текстовый отчет</b> (счёт, яркие моменты, комментарий).\n"
            "Медиа и текст прикрепятся прямо к карточке матча во всех группах.\n\n"
            "<i>Или выберите действие ниже:</i>"
        )
        admin_msg_id = await menu.edit(text, admin_finish_game_keyboard(game_id))
        if admin_msg_id is False:
            return
        dialogs.set_pending(dialogs.PENDING_FINISH_INPUTS, uid, {"game_id": game_id, "admin_message_id": admin_msg_id})
        if state:
            await state.set_state(AdminFinishGameState.waiting_content)
            await state.update_data(game_id=game_id, admin_message_id=admin_msg_id)
        await callback.answer()
        return

    dialogs.PENDING_FINISH_INPUTS.pop(uid, None)
    if state:
        await state.clear()
    if not await game_repo.finish_game(game_id):
        await callback.answer("Статус игры изменился. Откройте меню заново.", show_alert=True)
        return
    game = await game_repo.get(game_id)
    await cards.update_game_message(callback.bot, game)
    post_finish_text = (
        "🏁 <b>Игра завершена!</b>\n\n"
        + ("Можно убрать игру в архив." if free_game(game) else "Теперь можно перейти к расчёту аренды и сбору оплат.")
    )
    post_finish_kb = admin_post_finish_keyboard(game_id, free=free_game(game))
    if callback.message:
        try:
            await callback.message.edit_text(post_finish_text, reply_markup=post_finish_kb, parse_mode="HTML")
        except TelegramBadRequest:
            await dialogs.send_private_message(callback.bot, uid, post_finish_text, reply_markup=post_finish_kb, parse_mode="HTML")
    else:
        await dialogs.send_private_message(callback.bot, uid, post_finish_text, reply_markup=post_finish_kb, parse_mode="HTML")
    await callback.answer("Игра завершена 🏁")
