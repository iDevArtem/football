from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery

from app.bot import access, cards, collection, commands, dialogs, editing, finish, organizers, publication
from app.bot.dialogs import AdminMenu
from app.bot.keyboards import admin_confirm_keyboard
from app.db import mongo
from app.services.game_money import free_game
from app.services.game_registration import CONFIRMED_STATUSES, GATHERING
from app.repositories import games as game_store
from app.repositories.games import EDITABLE_REGISTRATION_STATUSES, HISTORY_STATUSES


async def admin_callback(callback: CallbackQuery, state: FSMContext) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные кнопки", show_alert=True)
        return
    _, game_id, action = parts
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return

    db_user = await access.resolve_user(db, callback.from_user)
    await cards.capture_inline_message_if_present(game_id, callback, db_user=db_user)

    uid = callback.from_user.id
    if not await access.can_manage_match(db, db_user, game):
        await callback.answer("Управление доступно только организатору", show_alert=True)
        return

    status = game.get("status")
    if status in HISTORY_STATUSES:
        await callback.answer("Игра отменена или уже в архиве", show_alert=True)
        return
    if action in {"edit_teams", "edit_players"} and status not in EDITABLE_REGISTRATION_STATUSES:
        await callback.answer("После начала игры менять формат нельзя", show_alert=True)
        return
    if action.startswith("edit_") and status in {"finished", "payment_collection"}:
        await callback.answer("Игра уже завершена", show_alert=True)
        return

    menu = AdminMenu(callback, game_repo, game_id, db_user)
    if action == "settings":
        await dialogs.reset_private_input(state, uid)
        dialogs.PENDING_ROSTER_VERIFICATIONS.pop(uid, None)
        await menu.refresh()
        return

    if action == "toggle_public":
        new_public = not bool(game.get("is_public", False))
        await game_repo.set_public(game_id, new_public)
        cards.safe_trigger_sync(game_id)
        await menu.refresh("🌐 Открытый сбор включён" if new_public else "🔒 Игра сделана приватной")
        return

    if action in {"orgs", "transfer_menu"}:
        return await organizers.open_organizer_menu(menu, action, game)
    if action in {"broadcast_menu", "pub_all", "repub_all"} or action.startswith(("pub:", "repub:", "unpub:")):
        return await publication.publish(menu, action)
    if action.startswith("edit_"):
        return await editing.begin_edit(menu, action, state)
    if action in {"do_payments", "confirm_payments", "pay_dur_menu"} or action.startswith(("card_keep:", "card_edit:")):
        return await collection.collection_action(menu, action, game, state)
    if status in GATHERING and action in {"start_game", "finish_game", "do_finish_nocomment"}:
        await callback.answer("Сначала подтвердите встречу.", show_alert=True)
        return
    if action in {"finish_game", "do_finish_nocomment"}:
        return await finish.finish_action(menu, action, game, state)
    if action in {"confirm_game", "start_game", "open_friends", "close_friends", "do_open_registration", "do_close_registration"}:
        return await _change_registration(menu, action, game)

    if action in {"confirm_cancel", "do_cancel"} and status == "payment_collection":
        await callback.answer(commands.COLLECTION_CANCEL_WARNING, show_alert=True)
        return
    if action in {"confirm_close_payments", "do_close_payments"} and status != "payment_collection":
        await callback.answer("Завершить сбор оплат можно только в статусе сбора оплат", show_alert=True)
        return
    if action in {"confirm_archive", "do_archive"}:
        if status != "finished" or not free_game(game):
            await callback.answer("Условия игры изменились. Откройте меню заново.", show_alert=True)
            return
        if action == "confirm_archive":
            return await menu.prompt("Перенести завершённую игру в архив?", admin_confirm_keyboard(game_id, "archive"))
    if action == "confirm_cancel":
        return await menu.prompt(commands.cancel_prompt(game), admin_confirm_keyboard(game_id, "cancel"))
    if action == "confirm_close_registration":
        return await menu.prompt(
            "Подтвердить закрытие записи? Ее можно будет открыть обратно.",
            admin_confirm_keyboard(game_id, "close_registration"),
        )
    if action == "confirm_open_registration":
        return await menu.prompt("Открыть запись обратно?", admin_confirm_keyboard(game_id, "open_registration"))
    if action == "confirm_close_payments":
        return await menu.prompt(
            "Подтвердить завершение сбора оплат? Карточка игры будет архивирована, кнопки оплаты удалятся.",
            admin_confirm_keyboard(game_id, "close_payments"),
        )

    if action == "do_cancel":
        changed = await game_repo.cancel_game(game_id, "отменено организатором")
        success, error = "Игра отменена", "Не удалось отменить игру"
    elif action == "do_archive":
        changed = await game_repo.close_game(game_id, free_only=True)
        success, error = "Игра в архиве", "Условия игры изменились"
    elif action == "do_close_payments":
        changed = await game_repo.close_game(game_id)
        success, error = "Сбор оплат завершён ✅", "Не удалось завершить сбор оплат"
    else:
        await callback.answer("Неизвестное действие", show_alert=True)
        return
    if not changed:
        await callback.answer(error, show_alert=True)
        return
    await cards.update_game_message(callback.bot, await game_repo.get(game_id))
    if callback.message:
        await dialogs.delete_message_safely(callback.message)
    await callback.answer(success)


async def _change_registration(menu: AdminMenu, action: str, game: dict) -> None:
    callback, game_id, repo = menu.callback, menu.game_id, menu.game_repo
    if action == "confirm_game":
        changed = await repo.confirm_game(game_id)
        success, error = "Встреча подтверждена", "Проверьте статус и время начала встречи."
    elif action == "start_game":
        if game.get("status") not in CONFIRMED_STATUSES:
            await callback.answer("Нельзя начать игру в текущем статусе", show_alert=True)
            return
        changed = await repo.set_status(game_id, "game_started", allowed_from=CONFIRMED_STATUSES)
        success, error = "Игра началась ⚽", "Статус игры изменился. Откройте меню заново."
    elif action == "open_friends":
        changed = await repo.open_friends(game_id)
        success, error = "Друзья открыты", "Нельзя открыть друзей в текущем статусе игры"
    elif action == "close_friends":
        changed = await repo.close_friends(game_id)
        success, error = "Друзья закрыты", "Нельзя закрыть друзей в текущем статусе игры"
    elif action == "do_close_registration":
        changed = await repo.close_registration(game_id)
        success, error = "Запись закрыта", "Нельзя закрыть запись в текущем статусе"
    elif action == "do_open_registration":
        changed = await commands.reopen_registration(repo, game)
        success, error = "Запись открыта", "Нельзя открыть запись в текущем статусе"
    else:
        await callback.answer("Неизвестное действие", show_alert=True)
        return
    if not changed:
        await callback.answer(error, show_alert=True)
        return
    await cards.update_game_message(callback.bot, await repo.get(game_id))
    await menu.refresh(success)
