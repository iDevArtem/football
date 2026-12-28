import html

from aiogram.exceptions import TelegramBadRequest
from aiogram.types import CallbackQuery, InlineKeyboardMarkup
from bson import ObjectId

from app.bot import access, cards, dialogs
from app.bot.dialogs import AdminMenu
from app.bot.keyboards import (
    organizers_menu_keyboard, transfer_confirm_keyboard,
    transfer_ownership_keyboard,
)
from app.config import settings as config
from app.db import mongo
from app.repositories import games as game_store, participants as participant_store, users as user_store
from app.repositories.games import ActiveGameLimit, HISTORY_STATUSES, active_game_slot
from app.services.permissions import is_super_admin


async def _load_organizer_menu_data(db, game: dict) -> tuple[list[dict], list[dict]]:
    game_id = str(game["_id"])
    owner_oid = access.to_object_id(game.get("created_by"))
    co_oids = [
        oid
        for oid in (access.to_object_id(uid) for uid in (game.get("co_organizers") or []))
        if oid is not None
    ]
    co_set = set(co_oids)
    user_repo = user_store.UserRepository(db)
    part_repo = participant_store.ParticipantRepository(db)
    participants = await part_repo.list_by_game(game_id)
    part_by_uid: dict[ObjectId, dict] = {}
    for p in participants:
        p_oid = access.to_object_id(p.get("user_id"))
        if p_oid is not None and p.get("type") == "player" and p.get("status") in ("confirmed", "reserve"):
            part_by_uid.setdefault(p_oid, p)

    co_organizers: list[dict] = []
    for cid in co_oids:
        user_doc = await access.safe_get_user_by_id(user_repo, cid)
        if isinstance(user_doc, dict):
            co_organizers.append(user_doc)
        elif cid in part_by_uid:
            co_organizers.append(part_by_uid[cid])
        else:
            co_organizers.append({"_id": cid})

    candidates: list[dict] = []
    for p_oid, p in part_by_uid.items():
        if p_oid != owner_oid and p_oid not in co_set:
            candidates.append(p)
    return co_organizers, candidates


async def _organizers_menu(db, game: dict) -> tuple[str, InlineKeyboardMarkup]:
    co_organizers, candidates = await _load_organizer_menu_data(db, game)
    max_co = config.get_settings().max_co_organizers_per_game
    text = (
        f"👥 <b>Организаторы игры</b>\n\n"
        f"Соорганизаторы ({len(co_organizers)}/{max_co}) могут управлять записью, составом и оплатами.\n"
    )
    if len(co_organizers) >= max_co:
        candidates = []
        text += "Назначение соорганизаторов отключено." if max_co == 0 else "Достигнут лимит соорганизаторов."
    else:
        text += "Нажмите ❌ чтобы убрать соорганизатора или ➕ чтобы добавить участника."
    return text, organizers_menu_keyboard(str(game["_id"]), co_organizers, candidates)


async def _edit_or_send_private(callback: CallbackQuery, text: str, reply_markup) -> None:
    msg = getattr(callback, "message", None)
    chat = getattr(msg, "chat", None)
    if msg is not None and getattr(chat, "type", None) == "private":
        try:
            await msg.edit_text(text, reply_markup=reply_markup, parse_mode="HTML")
            return
        except TelegramBadRequest:
            pass
    await dialogs.send_private_message(
        callback.bot,
        callback.from_user.id,
        text,
        reply_markup=reply_markup,
        parse_mode="HTML",
    )


async def organizer_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные", show_alert=True)
        return
    prefix, game_id, target_raw = parts

    db = mongo.get_db()
    user_repo = user_store.UserRepository(db)
    target_oid = access.to_object_id(target_raw)
    target_user_doc = None
    if target_oid is None:
        try:
            legacy_tg_id = int(target_raw)
        except ValueError:
            await callback.answer("Некорректный ID пользователя", show_alert=True)
            return
        target_user_doc = await access.safe_get_user_by_tg(user_repo, legacy_tg_id)
        if not isinstance(target_user_doc, dict) or "_id" not in target_user_doc:
            await callback.answer("Некорректный ID пользователя", show_alert=True)
            return
        target_oid = target_user_doc["_id"]

    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return

    db_user = await access.resolve_user(db, callback.from_user)
    await cards.capture_inline_message_if_present(game_id, callback, db_user=db_user)

    if not await access.can_edit_organizers(db, db_user, game):
        await callback.answer("Только создатель игры может управлять организаторами", show_alert=True)
        return

    if game.get("status") in HISTORY_STATUSES:
        await callback.answer("Игра отменена или уже в архиве", show_alert=True)
        return

    owner_oid = access.to_object_id(game.get("created_by"))

    if prefix == "oa":
        if target_oid == owner_oid:
            await callback.answer("Создатель игры уже является организатором", show_alert=True)
            return
        co_oids = [
            oid for oid in (access.to_object_id(u) for u in (game.get("co_organizers") or [])) if oid is not None
        ]
        if target_oid not in co_oids:
            max_co = config.get_settings().max_co_organizers_per_game
            if len(co_oids) >= max_co:
                await callback.answer(f"Максимум {max_co} соорганизаторов", show_alert=True)
                return
            ok = await game_repo.add_co_organizer(game_id, target_oid, max_co_organizers=max_co)
            if not ok:
                await callback.answer("Не удалось добавить соорганизатора", show_alert=True)
                return
            cards.safe_trigger_sync(game_id)
        fresh = await game_repo.get(game_id)
        text, keyboard = await _organizers_menu(db, fresh)
        await _edit_or_send_private(callback, text, keyboard)
        await callback.answer("Соорганизатор добавлен")
        return

    if prefix == "or":
        await game_repo.remove_co_organizer(game_id, target_oid)
        cards.safe_trigger_sync(game_id)
        fresh = await game_repo.get(game_id)
        text, keyboard = await _organizers_menu(db, fresh)
        await _edit_or_send_private(callback, text, keyboard)
        await callback.answer("Соорганизатор удалён")
        return

    if prefix == "ot":
        if target_oid == owner_oid:
            await callback.answer("Этот пользователь уже владелец игры", show_alert=True)
            return
        await _edit_or_send_private(
            callback,
            "👑 <b>Подтвердить передачу владения?</b>\n\n"
            "Прежний владелец станет соорганизатором, только если после передачи будет свободное место.",
            transfer_confirm_keyboard(game_id, str(target_oid)),
        )
        await callback.answer()
        return

    if prefix == "oc":
        if target_oid == owner_oid:
            await callback.answer("Этот пользователь уже владелец игры", show_alert=True)
            return
        if target_user_doc is None:
            target_user_doc = await access.safe_get_user_by_id(user_repo, target_oid)
        if not target_user_doc or not target_user_doc.get("is_active", True):
            await callback.answer("Пользователь недоступен", show_alert=True)
            return
        settings = config.get_settings()
        limit = None if is_super_admin(target_user_doc) else settings.max_active_games_per_user
        try:
            async with active_game_slot(game_repo, target_oid, limit):
                updated = await game_repo.transfer_ownership(
                    game_id, target_oid, max_co_organizers=settings.max_co_organizers_per_game,
                )
        except ActiveGameLimit:
            await callback.answer(
                f"У нового владельца достигнут лимит активных игр ({limit})", show_alert=True,
            )
            return
        if not updated:
            await callback.answer("Не удалось передать владение", show_alert=True)
            return
        cards.safe_trigger_sync(game_id)
        title = updated.get("title", "Матч")
        target_tg_id = target_user_doc.get("telegram_id") if isinstance(target_user_doc, dict) else None
        if isinstance(target_tg_id, int) and not isinstance(target_tg_id, bool):
            await dialogs.send_private_message(
                callback.bot,
                target_tg_id,
                f"👑 Вам передано владение игрой «{html.escape(title)}»!\n"
                "Используйте /my_games для управления.",
                parse_mode="HTML",
            )
        text = "👑 Владение игрой передано."
        keyboard = None
        if await access.can_manage_match(db, db_user, updated):
            keyboard = dialogs.admin_markup(updated, await access.can_edit_organizers(db, db_user, updated))
        else:
            text += " Свободных мест для соорганизаторов нет. Вы больше не управляете игрой."
        await _edit_or_send_private(callback, text, keyboard)
        await callback.answer("Владение игрой передано")
        return


async def open_organizer_menu(menu: AdminMenu, action: str, game: dict) -> None:
    db = mongo.get_db()
    db_user, game_id, callback = menu.user, menu.game_id, menu.callback

    if action == "orgs":
        if not await access.can_edit_organizers(db, db_user, game):
            await callback.answer("Только создатель игры может управлять организаторами", show_alert=True)
            return
        text, keyboard = await _organizers_menu(db, game)
        await menu.prompt(text, keyboard)
        return

    if action == "transfer_menu":
        if not await access.can_edit_organizers(db, db_user, game):
            await callback.answer("Только создатель игры может передать владение", show_alert=True)
            return
        co_organizers, participant_candidates = await _load_organizer_menu_data(db, game)
        owner_oid = access.to_object_id(game.get("created_by"))
        seen: set[ObjectId] = set()
        transfer_candidates: list[dict] = []
        for person in co_organizers + participant_candidates:
            person_oid = access.to_object_id(person.get("user_id") or person.get("_id"))
            if person_oid is not None and person_oid != owner_oid and person_oid not in seen:
                seen.add(person_oid)
                transfer_candidates.append(person)
        text = (
            "👑 <b>Передача владения игрой</b>\n\nВыберите нового владельца:"
            if transfer_candidates
            else "👑 <b>Передача владения игрой</b>\n\nНет доступных кандидатов (добавьте соорганизатора или дождитесь записи игроков)."
        )
        await menu.prompt(text, transfer_ownership_keyboard(game_id, transfer_candidates))
