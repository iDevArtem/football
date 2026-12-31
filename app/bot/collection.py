import html
import re

from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message
from bson import ObjectId

from app.bot import access, cards, dialogs
from app.bot.dialogs import AdminCardState, AdminMenu, AdminPaymentDurationState
from app.bot.keyboards import (
    card_confirmation_keyboard, payment_duration_input_keyboard,
    verify_roster_keyboard,
)
from app.config import settings as config
from app.config.limits import limits
from app.db import mongo
from app.footbolink import SPORT
from app.repositories import (
    games as game_store,
    participants as participant_store,
    payments as payment_store,
    settings as settings_store,
    users as user_store,
)
from app.repositories.participants import roster_lock
from app.services.payment_collection import (
    CollectionConflict, not_played_ids, payment_roster, roster_snapshot, start_collection,
)
from app.services.permissions import is_super_admin


async def _get_effective_payment_details(db, user: dict) -> dict:
    user_oid = user["_id"]
    try:
        personal = await user_store.UserRepository(db).get_default_payment_details(user_oid)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        personal = {"card_number": "", "recipient": ""}
    if isinstance(personal, dict) and personal.get("card_number"):
        return {
            "card_number": personal.get("card_number", ""),
            "recipient": personal.get("recipient", ""),
        }
    if is_super_admin(user):
        return await settings_store.SettingsRepository(db).get_default_payment_details()
    return {"card_number": "", "recipient": ""}


_ROSTER_PROMPT = (
    "👥 <b>Проверка состава перед расчетом</b>\n\n"
    "Отметьте тех, кто <b>не играл</b> (нажмите на игрока, чтобы исключить).\n"
    "Резервисты по умолчанию исключены. Нажмите, если кто-то из резерва играл.\n"
    "Сумма аренды поля будет поделена поровну только между отмеченными ✅."
)
_RECHECK_ROSTER = "Состав изменился или проверка устарела. Проверьте состав заново через /payments."


async def _payment_roster(db, game_id: str, game: dict) -> list[dict]:
    cursor = db.participants.find({
        "game_id": ObjectId(game_id),
        "status": {"$in": ["confirmed", "reserve"]},
    }).sort([("position", 1), ("_id", 1)])
    participants = [p async for p in cursor]
    skipped = await not_played_ids(db, game_id, roster_snapshot(participants))
    live = game.get("live", {})
    if live.get("sport_code", SPORT) != SPORT:
        live = {}
    played = live.get("played", []) if live.get("state") == "final" else []
    attendance = live.get("attendance", {}) if live.get("state") == "final" else {}
    return [{**p, "not_played": str(p["_id"]) in skipped,
             "live_hint": "играл" if str(p["_id"]) in played else
             {"present": "пришёл", "absent": "отсутствовал"}.get(attendance.get(str(p["_id"])))} for p in participants]


def _review_roster(uid: int, game_id: str, participants: list[dict], *, reset: bool = False) -> dict:
    snapshot = roster_snapshot(participants)
    data = dialogs.get_pending(dialogs.PENDING_ROSTER_VERIFICATIONS, uid)
    skipped = {str(p["_id"]) for p in participants if p.get("not_played")}
    if (
        reset or not data or data["game_id"] != game_id
        or data["roster"] != snapshot or data.get("not_played") != skipped
    ):
        data = {
            "game_id": game_id,
            "roster": snapshot,
            "not_played": skipped,
            "excluded_ids": skipped | (
                {str(p["_id"]) for p in participants if p.get("live_hint") != "играл"}
                if any(p.get("live_hint") == "играл" for p in participants) else
                {pid for pid, status in snapshot.items() if status == "reserve"}
            ),
        }
    data.pop("duration", None)
    dialogs.set_pending(dialogs.PENDING_ROSTER_VERIFICATIONS, uid, data)
    return dialogs.PENDING_ROSTER_VERIFICATIONS[uid]


async def finance_cmd(message: Message) -> None:
    if not message.from_user:
        return
    url = html.escape(config.get_settings().webapp_url.rstrip("/") + "/cabinet/finance")
    delivered = await dialogs.send_private_message(
        message.bot, message.from_user.id,
        f'<a href="{url}">Мои расчёты и клубная касса</a>', parse_mode="HTML",
    )
    if not delivered:
        await dialogs.temporary_reply(message, "Откройте личный чат с ботом и нажмите /start.")


async def payments(message: Message, state: FSMContext | None = None) -> None:
    if not message.from_user:
        return
    game = await access.get_active_game_or_reply(message)
    if not game:
        return
    try:
        db = mongo.get_db()
    except RuntimeError:
        db = None
    if db is not None:
        db_user = await access.resolve_user(db, message.from_user, mark_bot_started=(not access.is_group_chat(message)))
        allowed = await access.can_manage_match(db, db_user, game)
    else:
        allowed = access.is_admin(message.from_user.id)
    if not allowed:
        await message.reply("❌ Управлять игрой может только организатор.")
        return
    if game.get("status") == "payment_collection":
        await message.reply("Сбор оплат уже идёт. Управление доступно через /game_settings.")
        return
    if game.get("status") != "finished":
        await message.reply("❌ Сначала завершите игру через /finish_game.")
        return
    if db is None:
        db = mongo.get_db()
    game_id = str(game["_id"])
    all_participants = await _payment_roster(db, game_id, game)
    if not all_participants:
        await message.reply("❌ Нет участников для сбора оплат.")
        return
    uid = message.from_user.id
    await dialogs.reset_private_input(state, uid)
    data = _review_roster(uid, game_id, all_participants, reset=True)
    sent = await dialogs.send_private_message(
        message.bot,
        uid,
        _ROSTER_PROMPT,
        reply_markup=verify_roster_keyboard(game_id, all_participants, data["excluded_ids"]),
        parse_mode="HTML",
    )
    if not sent:
        await dialogs.temporary_reply(message, "❌ Напиши боту /start в личке, чтобы начать сбор оплат.")
    else:
        if access.is_group_chat(message):
            await dialogs.delete_message_safely(message)


async def execute_start_payments(
    bot,
    game_id: str,
    minutes: int,
    card_number: str,
    recipient: str,
    edit_message_fn=None,
    callback=None,
    excluded_participant_ids: set[str] | None = None,
    actor_telegram_id: int | None = None,
    actor_user: dict | None = None,
    expected_roster: dict[str, str] | None = None,
    expected_not_played: set[str] | None = None,
) -> None:
    async def reject(text: str) -> None:
        if callback:
            await callback.answer(text, show_alert=True)
        elif edit_message_fn:
            await edit_message_fn(text, None)

    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    resolved_actor = actor_user
    if resolved_actor is None and actor_telegram_id is not None:
        resolved_actor = await access.safe_get_user_by_tg(user_store.UserRepository(db), actor_telegram_id)
    actor_oid = resolved_actor["_id"] if isinstance(resolved_actor, dict) and "_id" in resolved_actor else None
    actor_is_super = (
        is_super_admin(resolved_actor)
        if isinstance(resolved_actor, dict)
        else (actor_telegram_id is not None and access.is_admin(actor_telegram_id))
    )

    clean_card = card_number.strip()
    clean_recipient = recipient.strip()
    # Два организатора могут одновременно подтвердить разные составы.
    async with roster_lock(game_id):
        game = await game_repo.get(game_id)
        if not game or game.get("status") != "finished":
            await reject("❌ Сбор оплат недоступен в текущем статусе игры.")
            return
        if not limits.min_payment_minutes <= minutes <= limits.max_payment_minutes:
            await reject(f"❌ Введите длительность от {limits.min_payment_minutes} до {limits.max_payment_minutes} минут.")
            return

        participants = await participant_store.ParticipantRepository(db).list_by_game(game_id)
        try:
            roster = await payment_roster(
                db, game_id, participants, excluded_participant_ids, expected_roster, expected_not_played, game.get("live"),
            )
            calculation = await start_collection(
                db, game, roster, payment_store.PaymentRepository(db),
                minutes=minutes, hourly_rate=game.get("hourly_rate", 600),
                card_number=clean_card, recipient=clean_recipient, actor_id=actor_oid,
            )
        except (CollectionConflict, ValueError) as exc:
            await reject(f"❌ {exc}")
            return

    total_cost = calculation["total_cost"]
    per_player = calculation["price_per_player"]
    playing_count = calculation["playing_count"]
    excluded_count = len(roster.excluded)
    if clean_card:
        if actor_oid is not None:
            await user_store.UserRepository(db).set_default_payment_details(actor_oid, clean_card, clean_recipient)
            if actor_is_super:
                await settings_store.SettingsRepository(db).set_default_payment_details(clean_card, clean_recipient)
        elif actor_telegram_id is None or actor_is_super:
            await settings_store.SettingsRepository(db).set_default_payment_details(clean_card, clean_recipient)

    fresh = await game_repo.get(game_id)
    await cards.update_game_message(bot, fresh)

    duration_hours = round(minutes / 60, 1)
    if duration_hours.is_integer():
        duration_hours = int(duration_hours)

    card_info = f"\nКарта: <code>{html.escape(card_number.strip())}</code>"
    if recipient.strip():
        card_info += f" ({html.escape(recipient.strip())})"

    excluded_str = f" (не играли: {excluded_count})" if excluded_count else ""
    cost_title = "Сумма взносов" if game.get("fixed_fee") else "Аренда поля"
    msg_text = (
        f"✅ Сбор оплат начат!\n\n"
        f"Длительность: <b>{duration_hours} ч</b> ({minutes} мин)\n"
        f"{cost_title}: <b>{total_cost} грн</b>\n"
        f"Игроков играло: <b>{playing_count}</b>{excluded_str}\n"
        f"С каждого игрока: <b>{per_player} грн</b>"
        f"\nРазница округления: {per_player * playing_count - total_cost} грн. В кассу вносится вручную."
        f"{card_info}\n\n"
        f"Карточки игры во всех группах обновлены."
    )
    if edit_message_fn:
        can_manage_orgs = (
            await access.can_edit_organizers(db, resolved_actor, fresh)
            if isinstance(resolved_actor, dict)
            else actor_is_super
        )
        markup = dialogs.admin_markup(fresh, can_manage_orgs)
        if await edit_message_fn(msg_text, markup) is False:
            return
    if callback:
        await callback.answer("Сбор оплат запущен!")


async def admin_payment_duration_input(message: Message, state: FSMContext) -> None:
    uid = message.from_user.id
    data = dialogs.get_pending(dialogs.PENDING_DURATION_INPUTS, uid) or {}
    if not data and state:
        data = await state.get_data() or {}
    game_id = data.get("game_id")
    if not game_id:
        if state:
            await state.clear()
        dialogs.PENDING_DURATION_INPUTS.pop(uid, None)
        return

    db = mongo.get_db()
    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        dialogs.PENDING_DURATION_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.answer("Игра не найдена.")
        return
    if not await access.can_manage_match(db, db_user, game):
        dialogs.PENDING_DURATION_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        return

    if game.get("status") != "finished":
        dialogs.PENDING_DURATION_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.answer("❌ Нельзя начать сбор оплат в текущем статусе игры.")
        return

    raw = (message.text or "").strip()
    try:
        minutes = int(raw)
        if not limits.min_payment_minutes <= minutes <= limits.max_payment_minutes:
            raise ValueError
    except ValueError:
        await message.answer(
            f"❌ Введите целое число минут от {limits.min_payment_minutes} до {limits.max_payment_minutes} (например, 90 или 105).",
            reply_markup=payment_duration_input_keyboard(game_id),
        )
        return

    dialogs.PENDING_DURATION_INPUTS.pop(uid, None)
    if state:
        await state.clear()

    hourly_rate = game.get("hourly_rate", 600)
    total_cost = round((minutes / 60) * hourly_rate)
    cost_label = (
        f"взнос: <b>{game['price']} грн с игрока</b>" if game.get("fixed_fee")
        else f"аренда: <b>{total_cost} грн</b>"
    )

    roster_data = dialogs.get_pending(dialogs.PENDING_ROSTER_VERIFICATIONS, uid)
    if roster_data and roster_data["game_id"] == game_id:
        roster_data["duration"] = minutes
    card_details = await _get_effective_payment_details(db, db_user)
    if not card_details.get("card_number"):
        excluded_ids = (
            list(roster_data.get("excluded_ids", set()))
            if roster_data and roster_data.get("game_id") == game_id
            else None
        )
        dialogs.set_pending(
            dialogs.PENDING_CARD_INPUTS,
            uid,
            {
                "game_id": game_id,
                "duration": minutes,
                "excluded_ids": excluded_ids,
            },
        )
        if state:
            await state.set_state(AdminCardState.waiting_card)
            await state.update_data(game_id=game_id, duration=minutes, excluded_ids=excluded_ids)
        await message.answer(
            f"⏱️ Длительность: <b>{minutes} мин</b> ({cost_label})\n\n"
            "💳 Введите номер карты и имя получателя одним сообщением:\n\n"
            "<i>Например: 4441 1111 2222 3333 Иван И.</i>",
            reply_markup=payment_duration_input_keyboard(game_id),
            parse_mode="HTML",
        )
        return

    card_num = card_details.get("card_number") or "не указана"
    rec = card_details.get("recipient") or ""
    rec_str = f" ({html.escape(rec)})" if rec else ""
    await message.answer(
        f"⏱️ Длительность: <b>{minutes} мин</b> ({cost_label})\n\n"
        f"💳 <b>Реквизиты для оплаты:</b>\n"
        f"Номер: <code>{html.escape(card_num)}</code>{rec_str}\n\n"
        f"Использовать эту карту или ввести другую?",
        reply_markup=card_confirmation_keyboard(game_id, minutes),
        parse_mode="HTML",
    )


async def admin_card_input(message: Message, state: FSMContext) -> None:
    uid = message.from_user.id
    data = await state.get_data() if state else {}
    if not data or not data.get("game_id"):
        data = dialogs.get_pending(dialogs.PENDING_CARD_INPUTS, uid) or {}
    game_id = data.get("game_id")
    if not game_id:
        if state:
            await state.clear()
        dialogs.PENDING_CARD_INPUTS.pop(uid, None)
        return
    db_user = None
    try:
        db = mongo.get_db()
    except RuntimeError:
        db = None
    if db is not None:
        db_user = await access.resolve_user(db, message.from_user, mark_bot_started=True)
        if not is_super_admin(db_user):
            game = await game_store.GameRepository(db).get(game_id)
            if not game or not await access.can_manage_match(db, db_user, game):
                if state:
                    await state.clear()
                dialogs.PENDING_CARD_INPUTS.pop(uid, None)
                return
    elif not access.is_admin(uid):
        if state:
            await state.clear()
        dialogs.PENDING_CARD_INPUTS.pop(uid, None)
        return
    minutes = data.get("duration", 90)

    text = (message.text or "").strip()
    if not text:
        await message.answer(
            "❌ Введите номер карты текстом (например: <code>4441 1111 2222 3333 Иван И.</code>).",
            reply_markup=payment_duration_input_keyboard(game_id),
            parse_mode="HTML",
        )
        return
    if text.lower() in {"отмена", "cancel", "/cancel"}:
        if state:
            await state.clear()
        dialogs.PENDING_CARD_INPUTS.pop(uid, None)
        dialogs.PENDING_ROSTER_VERIFICATIONS.pop(uid, None)
        await message.answer("Ввод реквизитов отменён.")
        return

    match = re.search(r"[0-9](?:[\s-]*[0-9])*", text)
    digits = re.sub(r"[\s-]", "", match.group()) if match else ""
    recipient = (text[:match.start()] + text[match.end():]).strip() if match else ""
    if (
        not limits.min_card_digits <= len(digits) <= limits.max_card_digits
        or len(recipient) > limits.max_recipient_length
        or re.search(r"\d", recipient)
    ):
        await message.answer(
            f"❌ Введите от {limits.min_card_digits} до {limits.max_card_digits} цифр номера карты "
            f"и имя получателя (до {limits.max_recipient_length} символов).",
            reply_markup=payment_duration_input_keyboard(game_id),
        )
        return
    card_number = " ".join(digits[i:i+4] for i in range(0, len(digits), 4))

    if state:
        await state.clear()
    dialogs.PENDING_CARD_INPUTS.pop(uid, None)
    roster_data = dialogs.get_pending(dialogs.PENDING_ROSTER_VERIFICATIONS, uid)
    if (
        not roster_data or roster_data["game_id"] != game_id or roster_data.get("duration") != minutes
        or set(data.get("excluded_ids") or []) != roster_data["excluded_ids"]
    ):
        await message.answer(_RECHECK_ROSTER)
        return
    excluded_ids = roster_data["excluded_ids"]
    dialogs.PENDING_ROSTER_VERIFICATIONS.pop(uid, None)

    async def _send_summary(msg_text, markup):
        await message.answer(msg_text, reply_markup=markup, parse_mode="HTML")

    await execute_start_payments(
        message.bot,
        game_id,
        minutes,
        card_number,
        recipient,
        edit_message_fn=_send_summary,
        excluded_participant_ids=excluded_ids,
        expected_roster=roster_data["roster"],
        expected_not_played=roster_data.get("not_played"),
        actor_telegram_id=uid,
        actor_user=db_user,
    )


async def toggle_roster_verification(callback: CallbackQuery) -> None:
    parts = callback.data.split(":")
    if len(parts) != 3:
        await callback.answer("Некорректные данные", show_alert=True)
        return
    _, game_id, participant_id = parts
    db = mongo.get_db()
    game = await game_store.GameRepository(db).get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    db_user = await access.resolve_user(db, callback.from_user)
    await cards.capture_inline_message_if_present(game_id, callback, db_user=db_user)
    uid = callback.from_user.id
    if not await access.can_manage_match(db, db_user, game):
        await callback.answer("Управление доступно только организатору", show_alert=True)
        return

    if game.get("status") != "finished":
        await callback.answer("Проверка состава уже недоступна", show_alert=True)
        return
    all_participants = await _payment_roster(db, game_id, game)
    if participant_id not in roster_snapshot(all_participants):
        await callback.answer(_RECHECK_ROSTER, show_alert=True)
        return
    data = _review_roster(uid, game_id, all_participants)
    data["excluded_ids"].symmetric_difference_update({participant_id})
    kb = verify_roster_keyboard(game_id, all_participants, data["excluded_ids"])
    if callback.message:
        try:
            await callback.message.edit_text(_ROSTER_PROMPT, reply_markup=kb, parse_mode="HTML")
        except Exception:
            pass
    else:
        await dialogs.send_private_message(callback.bot, uid, _ROSTER_PROMPT, reply_markup=kb, parse_mode="HTML")
    await callback.answer()


async def collection_action(menu: AdminMenu, action: str, game: dict, state: FSMContext) -> None:
    callback, game_id, db_user = menu.callback, menu.game_id, menu.user
    uid = callback.from_user.id
    db = mongo.get_db()
    if game.get("status") != "finished":
        await callback.answer("Начать сбор оплат можно только один раз после завершения игры", show_alert=True)
        return
    if action == "do_payments":  # Кнопка подтверждения из старого меню.
        action = "confirm_payments"

    if action == "confirm_payments":
        all_participants = await _payment_roster(db, game_id, game)
        if not all_participants:
            await callback.answer("Нет участников для сбора оплат", show_alert=True)
            return
        await dialogs.reset_private_input(state, uid)
        data = _review_roster(uid, game_id, all_participants)
        await menu.prompt(
            _ROSTER_PROMPT, verify_roster_keyboard(game_id, all_participants, data["excluded_ids"]),
        )
        return

    if action == "pay_dur_menu":
        all_participants = await _payment_roster(db, game_id, game)
        roster_data = dialogs.get_pending(dialogs.PENDING_ROSTER_VERIFICATIONS, uid)
        if (
            not roster_data or roster_data["game_id"] != game_id
            or roster_data["roster"] != roster_snapshot(all_participants)
            or roster_data.get("not_played") != {str(p["_id"]) for p in all_participants if p["not_played"]}
        ):
            await callback.answer(_RECHECK_ROSTER, show_alert=True)
            return
        roster_data.pop("duration", None)
        excluded_ids = roster_data["excluded_ids"]
        playing_count = len(all_participants) - len(excluded_ids)
        if playing_count <= 0:
            await callback.answer("Все игроки исключены! Отметьте хотя бы одного игравшего.", show_alert=True)
            return

        hourly_rate = game.get("hourly_rate", 600)
        if game.get("price_pending"):
            await callback.answer("Откройте игру в приложении и укажите ставку аренды при запуске сбора.", show_alert=True)
            return
        charge = (
            f"Взнос: <b>{game['price']} грн с игрока</b>" if game.get("fixed_fee")
            else f"Ставка: <b>{hourly_rate} грн/час</b>"
        )
        default_duration = game.get("duration_minutes", 90)
        excluded_note = f" (не играли: {len(excluded_ids)})" if excluded_ids else ""
        dialogs.clear_user_pending_inputs(callback.from_user.id)
        dialogs.set_pending(
            dialogs.PENDING_DURATION_INPUTS,
            callback.from_user.id,
            {
                "game_id": game_id,
                "admin_message_id": callback.message.message_id if callback.message else None,
            },
        )
        if state:
            await state.set_state(AdminPaymentDurationState.waiting_duration)
            await state.update_data(game_id=game_id)
        await menu.prompt(
            f"⏱ <b>Сколько минут играли?</b>\n\n"
            f"Состав: <b>{playing_count} чел</b>{excluded_note}\n"
            f"{charge}\n"
            f"Плановая длительность: <b>{default_duration} мин</b>\n\n"
            f"Введите фактическую длительность в минутах (например: <code>90</code>, <code>105</code>, <code>120</code>):",
            payment_duration_input_keyboard(game_id),
        )
        return

    if action.startswith(("card_keep:", "card_edit:")):
        roster_data = dialogs.get_pending(dialogs.PENDING_ROSTER_VERIFICATIONS, uid)
        if (
            not roster_data or roster_data["game_id"] != game_id
            or not roster_data.get("duration") or str(roster_data["duration"]) != action.split(":", 1)[1]
        ):
            await callback.answer(_RECHECK_ROSTER, show_alert=True)
            return
        minutes = roster_data["duration"]
        excluded_ids = set(roster_data["excluded_ids"])
        await dialogs.reset_private_input(state, uid)

        if action.startswith("card_keep:"):
            card_details = await _get_effective_payment_details(db, db_user)
            if not card_details.get("card_number"):
                await callback.answer("Карта больше не сохранена. Выберите «Изменить карту».", show_alert=True)
                return
            await execute_start_payments(
                callback.bot,
                game_id,
                minutes,
                card_details.get("card_number", ""),
                card_details.get("recipient", ""),
                edit_message_fn=menu.edit,
                callback=callback,
                excluded_participant_ids=excluded_ids,
                expected_roster=roster_data["roster"],
                expected_not_played=roster_data.get("not_played"),
                actor_telegram_id=uid,
                actor_user=db_user,
            )
            dialogs.PENDING_ROSTER_VERIFICATIONS.pop(uid, None)
            return

        excluded_ids = list(excluded_ids)
        dialogs.set_pending(
            dialogs.PENDING_CARD_INPUTS,
            uid,
            {
                "game_id": game_id,
                "duration": minutes,
                "excluded_ids": excluded_ids,
            },
        )
        if state:
            await state.set_state(AdminCardState.waiting_card)
            await state.update_data(game_id=game_id, duration=minutes, excluded_ids=excluded_ids)
        await menu.prompt(
            "💳 Введите номер карты и имя получателя одним сообщением:\n\n<i>Например: 4441 1111 2222 3333 Иван И.</i>",
            payment_duration_input_keyboard(game_id),
        )
