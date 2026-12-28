import html

from aiogram.exceptions import TelegramBadRequest
from aiogram.types import CallbackQuery, InlineKeyboardButton, InlineKeyboardMarkup

from app.bot import access, cards, dialogs
from app.bot.keyboards import friends_payment_keyboard
from app.db import mongo
from app.repositories import (
    games as game_store,
    participants as participant_store,
    payments as payment_store,
    users as user_store,
)
from app.repositories.payments import OrganizerPayment
from app.services.permissions import get_game_manager_ids
from app.services.render import collected_for


async def check_and_notify_all_paid(bot, game_id: str) -> None:
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id)
    if not game or game.get("status") != "payment_collection":
        return
    part_repo = participant_store.ParticipantRepository(db)
    all_parts = [p for p in await part_repo.list_by_game(game_id) if p.get("status") in ("confirmed", "reserve")]
    if not all_parts:
        return
    pay_repo = payment_store.PaymentRepository(db)
    payments = await pay_repo.list_by_game(game_id)
    pay_by_pid = {str(p["participant_id"]): p for p in payments}

    fallback_price = game.get("price", 0)
    paid_count = 0
    for p in all_parts:
        pay = pay_by_pid.get(str(p["_id"]))
        if pay:
            st = pay.get("status", "pending")
        else:
            st = "not_played" if p.get("status") == "reserve" else "pending"
        if st == "pending":
            return
        if st == "paid":
            paid_count += 1
    if paid_count == 0:
        return

    if await game_repo.try_mark_all_paid_notified(game_id):
        manager_ids = get_game_manager_ids(game)
        if manager_ids:
            title = game.get("title", "Футбол")
            collected_str = collected_for((pay_by_pid.get(str(p["_id"])) for p in all_parts), fallback_price)
            text = (
                f"🎉 <b>Все игроки отметили оплату матча «{html.escape(title)}»!</b>\n\n"
                f"💰 Собрано: <b>{collected_str}</b>\n"
                "Проверьте поступления на карту и наличные, затем завершите сбор оплат."
            )
            kb = InlineKeyboardMarkup(inline_keyboard=[
                [InlineKeyboardButton(text="✅ Завершить сбор оплат", callback_data=f"admin:{game_id}:do_close_payments")]
            ])
            users = await user_store.UserRepository(db).list_by_ids(manager_ids)
            users_by_id = {u["_id"]: u for u in users if isinstance(u, dict) and "_id" in u}
            for manager_id in manager_ids:
                user_doc = users_by_id.get(manager_id)
                tg_id = user_doc.get("telegram_id") if isinstance(user_doc, dict) else None
                if isinstance(tg_id, int) and not isinstance(tg_id, bool):
                    await dialogs.send_private_message(bot, tg_id, text, reply_markup=kb, parse_mode="HTML")


def _payment_toggle_toast(result: dict) -> str:
    action = result.get("action")
    method = result.get("payment_method")
    if action == "cancelled":
        return "↩️ Отметка оплаты снята"
    if action == "switched":
        return "💳 Способ оплаты изменён на карту" if method == "card" else "💸 Способ оплаты изменён на наличные"
    return "💳 Оплата картой отмечена" if method == "card" else "💸 Оплата наличными отмечена"


async def payment_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные кнопки", show_alert=True)
        return
    _, game_id, action = parts

    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    pay_repo = payment_store.PaymentRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    is_private_cb = bool(callback.message and getattr(callback.message.chat, "type", None) == "private")
    db_user = await access.resolve_user(db, callback.from_user, mark_bot_started=is_private_cb)
    user_oid = db_user["_id"]
    await cards.capture_inline_message_if_present(game_id, callback, db_user=db_user)
    await access.track_group_member_if_present(db, callback, db_user=db_user)
    if game.get("status") != "payment_collection":
        await callback.answer("Сбор оплат сейчас недоступен", show_alert=True)
        return

    if action == "friends":
        result = await dialogs.send_private_friends_payment_menu(
            callback.bot,
            callback.from_user.id,
            game_id,
            user_id=user_oid,
        )
        if result == "no_friends":
            await callback.answer("У тебя нет друзей в основном составе", show_alert=True)
            return
        if not result:
            dialogs.PENDING_PRIVATE_ACTIONS[callback.from_user.id] = {"type": "friends_payment", "game_id": game_id}
            await callback.answer("Напиши боту /start в личке — я сразу открою оплату друзей", show_alert=True)
            return
        await callback.answer("Открыл оплату друзей в личке")
        return

    if action == "not_played":
        await callback.answer("Статус «Не играл» выставляет только организатор.", show_alert=True)
        return

    method_map = {"card": "card", "cash": "cash", "paid": "card"}
    payment_method = method_map.get(action)
    if not payment_method:
        await callback.answer("Неизвестное действие", show_alert=True)
        return

    try:
        res = await pay_repo.toggle_payment_by_user(
            game_id, user_oid, payment_method, updated_by_user_id=user_oid,
        )
    except OrganizerPayment as exc:
        await callback.answer(str(exc), show_alert=True)
        return
    if not res.get("ok"):
        reason = res.get("reason")
        if reason == "not_played":
            await callback.answer("Оплата не требуется: организатор отметил как «не играл».", show_alert=True)
        elif reason == "not_found":
            await callback.answer("Ты не найден в составе этой игры", show_alert=True)
        else:
            await callback.answer("Не удалось обновить оплату", show_alert=True)
        return

    if res.get("action") == "cancelled":
        await game_repo.reset_all_paid_notified(game_id)

    game = await game_repo.get(game_id)
    await cards.update_game_message(callback.bot, game)
    await callback.answer(_payment_toggle_toast(res))
    if res.get("status") == "paid":
        await check_and_notify_all_paid(callback.bot, game_id)


async def friend_payment_close_callback(callback: CallbackQuery) -> None:
    if callback.message:
        try:
            await callback.message.delete()
        except TelegramBadRequest:
            pass
    await callback.answer()


async def friend_payment_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":")
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    pay_repo = payment_store.PaymentRepository(db)
    participants_repo = participant_store.ParticipantRepository(db)

    if len(parts) != 3:
        await callback.answer("Некорректное действие", show_alert=True)
        return

    _, participant_id, short_action = parts
    if short_action == "n":
        await callback.answer("Статус «Не играл» выставляет только организатор.", show_alert=True)
        return

    method_map = {"c": "card", "h": "cash", "p": "card"}
    payment_method = method_map.get(short_action)
    if not payment_method:
        await callback.answer("Некорректное действие", show_alert=True)
        return

    participant = await participants_repo.get(participant_id)
    if not participant:
        await callback.answer("Участник не найден", show_alert=True)
        return

    game_id = str(participant["game_id"])
    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    is_private_cb = bool(callback.message and getattr(callback.message.chat, "type", None) == "private")
    db_user = await access.resolve_user(db, callback.from_user, mark_bot_started=is_private_cb)
    user_oid = db_user["_id"]
    await cards.capture_inline_message_if_present(game_id, callback, db_user=db_user)
    if game.get("status") != "payment_collection":
        await callback.answer("Сбор оплат сейчас недоступен", show_alert=True)
        return

    is_mgr = await access.can_manage_match(db, db_user, game)
    try:
        res = await pay_repo.toggle_payment_method(
            game_id, participant_id, payment_method, user_oid,
            is_admin=is_mgr, updated_by_user_id=user_oid,
        )
    except OrganizerPayment as exc:
        await callback.answer(str(exc), show_alert=True)
        return
    if not res.get("ok"):
        reason = res.get("reason")
        if reason == "not_played":
            await callback.answer("Оплата не требуется: организатор отметил как «не играл».", show_alert=True)
        else:
            await callback.answer("Не могу изменить оплату этого друга", show_alert=True)
        return

    if res.get("action") == "cancelled":
        await game_repo.reset_all_paid_notified(game_id)

    game = await game_repo.get(game_id)
    await cards.update_game_message(callback.bot, game)

    friends = await participants_repo.list_friends_by_user(game_id, user_oid)
    friends = [friend for friend in friends if friend.get("status") in ("confirmed", "reserve")]
    payments = await pay_repo.list_by_game(game_id)
    payments_by_participant_id = {str(payment["participant_id"]): payment for payment in payments}
    price = game.get("price", 0) if game else 0
    if callback.message:
        try:
            await callback.message.edit_reply_markup(
                reply_markup=friends_payment_keyboard(
                    game_id, friends, payments_by_participant_id, price_per_player=price
                )
            )
        except TelegramBadRequest:
            pass
    await callback.answer(_payment_toggle_toast(res))
    if res.get("status") == "paid":
        await check_and_notify_all_paid(callback.bot, game_id)
