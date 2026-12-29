from aiogram.exceptions import TelegramBadRequest
from aiogram.fsm.context import FSMContext
from aiogram.types import CallbackQuery, Message

from app.bot import access, cards, dialogs
from app.bot.dialogs import AddFriendState
from app.bot.keyboards import friends_cancel_keyboard
from app.config import settings as config
from app.config.limits import limits
from app.db import mongo
from app.repositories import games as game_store, participants as participant_store
from app.repositories.participants import RegistrationClosed
from app.services import activity_notifications
from app.services.game_registration import REGISTRATION_CLOSED, join_terms, join_version
from app.services.activity_notifications import find_promoted_participants


async def game_callback(callback: CallbackQuery, state: FSMContext) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные кнопки", show_alert=True)
        return
    _, game_id, action = parts
    choice, version = action, None
    if action.startswith(("join:", "reserve:")):
        choice, version = action.split(":", 1)
        action = "join"
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    participants_repo = participant_store.ParticipantRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    is_private_cb = bool(callback.message and getattr(callback.message.chat, "type", None) == "private")
    db_user = await access.resolve_user(db, callback.from_user, mark_bot_started=is_private_cb)
    user_oid = db_user["_id"]
    await cards.capture_inline_message_if_present(game_id, callback, db_user=db_user)
    await access.track_group_member_if_present(db, callback, db_user=db_user)
    if game.get("status") == "cancelled":
        await callback.answer("Игра отменена", show_alert=True)
        return
    if game.get("status") in REGISTRATION_CLOSED:
        await callback.answer("Запись закрыта", show_alert=True)
        return
    if game.get("status") in {"game_started", "finished", "payment_collection", "closed"} and action in {"join", "decline", "add_friend", "cancel_friend"}:
        await callback.answer("Матч завершен или уже идет", show_alert=True)
        return

    if action == "join":
        if version is not None and version != join_version(game)[:24]:
            await callback.answer("Условия изменились. Проверьте обновлённую карточку.", show_alert=True)
            await cards.update_game_message(callback.bot, game)
            return
        existing = await participants_repo.get_player(game_id, user_oid)
        was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))
        try:
            # Old cards have no version or explicit reserve option.
            options = {} if version is None else {
                "expected_terms": join_terms(game), "allow_reserve": choice == "reserve",
            }
            participant = await participants_repo.join_player(game, db_user, keep_active=True, **options)
        except RegistrationClosed as exc:
            await callback.answer(str(exc), show_alert=True)
            return
        await callback.answer("✅ Ты записан" if participant["status"] == "confirmed" else "🟡 Ты в резерве")
        game = await game_repo.get(game_id)
        await cards.update_game_message(callback.bot, game)
        if not was_active:
            actor_name = (
                participant.get("display_name")
                or db_user.get("display_name")
                or callback.from_user.full_name
                or callback.from_user.username
                or str(callback.from_user.id)
            )
            await activity_notifications.notify_roster_activity(
                callback.bot,
                game_id,
                "join",
                actor_name=actor_name,
                result_status=participant.get("status"),
            )
        return

    if action == "decline":
        before_participants = await participants_repo.list_by_game(game_id)
        existing = next(
            (
                p
                for p in before_participants
                if p.get("type") == "player" and access.to_object_id(p.get("user_id")) == user_oid
            ),
            None,
        )
        was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))
        if not was_active:
            await callback.answer("Тебя уже нет в составе")
            return
        try:
            declined = await participants_repo.decline_player(game, user_oid)
        except RegistrationClosed as exc:
            await callback.answer(str(exc), show_alert=True)
            return
        if declined is None:
            await callback.answer("Тебя уже нет в составе")
            return
        await callback.answer("❌ Отметил, что ты не будешь")
        game = await game_repo.get(game_id)
        await cards.update_game_message(callback.bot, game)
        after_participants = await participants_repo.list_by_game(game_id)
        promoted = find_promoted_participants(before_participants, after_participants)
        actor_name = (
            (existing.get("display_name") if existing else None)
            or db_user.get("display_name")
            or callback.from_user.full_name
            or callback.from_user.username
            or str(callback.from_user.id)
        )
        await activity_notifications.notify_roster_activity(
            callback.bot,
            game_id,
            "decline",
            actor_name=actor_name,
            promoted_names=[p["display_name"] for p in promoted],
        )
        return

    if action == "add_friend":
        if not access.can_add_friends_now(game):
            await callback.answer("Друзей пока нельзя добавлять. Смотри время открытия в сообщении игры", show_alert=True)
            return
        count = await participants_repo.count_friends_by_user(game_id, user_oid)
        max_friends = config.get_settings().max_friends_per_game
        if count >= max_friends:
            await callback.answer(f"Достигнут лимит друзей ({max_friends})", show_alert=True)
            return
        prompt = await dialogs.send_private_message(callback.bot, callback.from_user.id, "Введите имя друга одним сообщением:")
        if not prompt:
            dialogs.PENDING_PRIVATE_ACTIONS[callback.from_user.id] = {
                "type": "add_friend",
                "game_id": game_id,
            }
            await callback.answer("Нажми /start в личке с ботом, и я сразу запрошу имя друга!", show_alert=True)
            return
        pending_data = {"game_id": game_id, "prompt_chat_id": prompt.chat.id, "prompt_message_id": prompt.message_id}
        await dialogs.reset_private_input(state, callback.from_user.id)
        dialogs.set_pending(dialogs.PENDING_FRIEND_INPUTS, callback.from_user.id, pending_data)
        # Set FSM state ONLY when triggered inside private chat; never leak FSM into group chats.
        if is_private_cb:
            await state.set_state(AddFriendState.waiting_name)
            await state.update_data(**pending_data)
        await callback.answer("Открыл ввод друга в личке")
        return

    if action == "cancel_friend":
        friends = await participants_repo.list_friends_by_user(game_id, user_oid)
        if not friends:
            await callback.answer("У тебя нет добавленных друзей для отмены", show_alert=True)
            return
        sent = await dialogs.send_private_message(
            callback.bot,
            callback.from_user.id,
            "Выбери друга, которого нужно отменить:",
            reply_markup=friends_cancel_keyboard(game_id, friends),
        )
        if not sent:
            await callback.answer("Напиши боту /start в личке, чтобы отменить друга", show_alert=True)
            return
        await callback.answer("Открыл список друзей в личке")
        return

    await callback.answer("Неизвестное действие", show_alert=True)


async def friend_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":")
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    participants_repo = participant_store.ParticipantRepository(db)

    if (len(parts) == 3 and parts[2] == "back") or callback.data.startswith("fc_back:"):
        game_id = parts[1]
        game = await game_repo.get(game_id)
        if game:
            await cards.update_game_message(callback.bot, game)
        if callback.message:
            try:
                await callback.message.delete()
            except TelegramBadRequest:
                pass
        await callback.answer()
        return

    if callback.data.startswith("fc:"):
        friend_id = parts[1]
        friend = await participants_repo.get(friend_id)
        if not friend:
            await callback.answer("Друг не найден", show_alert=True)
            return
        game_id = str(friend["game_id"])
    elif len(parts) == 4 and parts[3] == "cancel":
        _, game_id, friend_id, _ = parts
    else:
        await callback.answer("Некорректное действие", show_alert=True)
        return

    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    if game.get("status") in {"cancelled", "payment_collection", "game_started", "finished", "closed", *REGISTRATION_CLOSED}:
        await callback.answer("Отменить друга уже нельзя", show_alert=True)
        return

    db_user = await access.resolve_user(db, callback.from_user)
    before_participants = await participants_repo.list_by_game(game_id)
    friend_doc = next((p for p in before_participants if str(p["_id"]) == str(friend_id)), None)

    try:
        ok = await participants_repo.cancel_friend(game_id, friend_id, db_user["_id"])
    except RegistrationClosed as exc:
        await callback.answer(str(exc), show_alert=True)
        return
    if not ok:
        await callback.answer("Не могу отменить этого друга", show_alert=True)
        return

    if callback.message:
        try:
            await callback.message.delete()
        except TelegramBadRequest:
            pass

    game = await game_repo.get(game_id)
    await cards.update_game_message(callback.bot, game)
    after_participants = await participants_repo.list_by_game(game_id)
    promoted = find_promoted_participants(before_participants, after_participants)
    actor_name = db_user.get("display_name") or callback.from_user.full_name or callback.from_user.username or str(callback.from_user.id)
    await activity_notifications.notify_roster_activity(
        callback.bot,
        game_id,
        "cancel_friend",
        actor_name=actor_name,
        friend_name=friend_doc.get("display_name") if friend_doc else None,
        promoted_names=[p["display_name"] for p in promoted],
    )
    await callback.answer("Друг отменен")


async def process_friend_name(message: Message, state: FSMContext | None, data: dict) -> None:
    game_id = data.get("game_id")
    friend_name = (message.text or "").strip()

    if len(friend_name) < limits.min_friend_name_length:
        await dialogs.temporary_reply(message, "Имя слишком короткое. Введите имя друга.")
        return
    if len(friend_name) > limits.max_friend_name_length:
        await dialogs.temporary_reply(message, "Имя слишком длинное. Введите короче.")
        return

    db = mongo.get_db()
    game = await game_store.GameRepository(db).get(game_id)
    if not game:
        await dialogs.cleanup_friend_input(message, data)
        await dialogs.temporary_reply(message, "Игра не найдена.")
        if state:
            await state.clear()
        dialogs.PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    if game.get("status") in {"cancelled", *REGISTRATION_CLOSED, "game_started", "finished", "closed", "payment_collection"}:
        await dialogs.cleanup_friend_input(message, data)
        await dialogs.temporary_reply(message, "❌ Сейчас нельзя добавлять друзей.")
        if state:
            await state.clear()
        dialogs.PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    if not access.can_add_friends_now(game):
        await dialogs.cleanup_friend_input(message, data)
        await dialogs.temporary_reply(message, "❌ Время добавления друзей для этой игры ещё не наступило.")
        if state:
            await state.clear()
        dialogs.PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    db_user = await access.resolve_user(db, message.from_user, mark_bot_started=True)
    participants_repo = participant_store.ParticipantRepository(db)
    max_friends = config.get_settings().max_friends_per_game
    if await participants_repo.count_friends_by_user(game_id, db_user["_id"]) >= max_friends:
        await dialogs.cleanup_friend_input(message, data)
        await dialogs.temporary_reply(message, f"❌ Достигнут лимит друзей ({max_friends}).")
        if state:
            await state.clear()
        dialogs.PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    try:
        participant = await participants_repo.add_friend(game, db_user, friend_name, max_friends=max_friends)
    except RegistrationClosed as exc:
        await dialogs.cleanup_friend_input(message, data)
        if state:
            await state.clear()
        dialogs.PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        await dialogs.temporary_reply(message, str(exc))
        return
    if participant is None:
        await dialogs.cleanup_friend_input(message, data)
        await dialogs.temporary_reply(message, f"❌ Достигнут лимит друзей ({max_friends}).")
        if state:
            await state.clear()
        dialogs.PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return
    if state:
        await state.clear()
    dialogs.PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
    await dialogs.cleanup_friend_input(message, data)
    game = await game_store.GameRepository(db).get(game_id)
    await cards.update_game_message(message.bot, game)
    actor_name = db_user.get("display_name") or message.from_user.full_name or message.from_user.username or str(message.from_user.id)
    await activity_notifications.notify_roster_activity(
        message.bot,
        game_id,
        "add_friend",
        actor_name=actor_name,
        friend_name=participant.get("display_name") or friend_name,
        result_status=participant.get("status"),
    )
    await dialogs.temporary_reply(message, "✅ Друг добавлен" if participant["status"] == "confirmed" else "🟡 Друг добавлен в резерв")


async def add_friend_name(message: Message, state: FSMContext) -> None:
    data = await state.get_data()
    await process_friend_name(message, state, data)


async def private_pending_friend_name(message: Message, state: FSMContext) -> None:
    if state:
        current_state = await state.get_state()
        if current_state is not None and current_state != AddFriendState.waiting_name.state:
            return
    data = dialogs.get_pending(dialogs.PENDING_FRIEND_INPUTS, message.from_user.id)
    if not data:
        return
    await process_friend_name(message, state, data)
