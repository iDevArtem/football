import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from bson import ObjectId

from app.bot.dialogs import PENDING_DURATION_INPUTS, PENDING_ROSTER_VERIFICATIONS
from app.bot.handlers import admin_callback, admin_payment_duration_input
from app.bot.payments import check_and_notify_all_paid


def _async_cursor(items):
    class _Cursor:
        def sort(self, *args, **kwargs):
            return self

        def __aiter__(self):
            self._it = iter(items)
            return self

        async def __anext__(self):
            try:
                return next(self._it)
            except StopIteration:
                raise StopAsyncIteration

    return _Cursor()


@pytest.mark.asyncio
async def test_custom_duration_input_flow_validation_and_back_clears_state():
    game_id = "6724123456789abcdef01234"
    admin_id = 999
    p1 = {"_id": ObjectId(), "display_name": "Иван", "status": "confirmed", "type": "player"}
    p2 = {"_id": ObjectId(), "display_name": "Пётр", "status": "confirmed", "type": "player"}
    game_doc = {
        "_id": ObjectId(game_id),
        "title": "Футбол",
        "status": "finished",
        "hourly_rate": 600,
        "duration_minutes": 90,
        "friends_allowed": False,
    }

    db = MagicMock()
    db.participants.find = MagicMock(side_effect=lambda *a, **kw: _async_cursor([p1, p2]))

    PENDING_ROSTER_VERIFICATIONS.pop(admin_id, None)
    PENDING_DURATION_INPUTS.pop(admin_id, None)

    state = MagicMock()
    state.set_state = AsyncMock()
    state.update_data = AsyncMock()
    state.get_data = AsyncMock(return_value={})
    state.clear = AsyncMock()

    callback = MagicMock()
    callback.from_user.id = admin_id
    callback.bot = MagicMock()
    callback.message = MagicMock()
    callback.message.chat.type = "private"
    callback.message.message_id = 555
    callback.message.edit_text = AsyncMock()
    callback.answer = AsyncMock()

    with patch("app.bot.access.is_admin", return_value=True), \
         patch("app.db.mongo.get_db", return_value=db), \
         patch("app.repositories.games.GameRepository") as game_cls, \
         patch("app.repositories.settings.SettingsRepository") as settings_cls:
        game_repo = MagicMock()
        game_repo.get = AsyncMock(return_value=game_doc)
        game_cls.return_value = game_repo

        settings_repo = MagicMock()
        settings_repo.get_default_payment_details = AsyncMock(
            return_value={"card_number": "4441 1111 2222 3333", "recipient": "Иван И."}
        )
        settings_cls.return_value = settings_repo

        # Step 1: confirm_payments -> roster verification
        callback.data = f"admin:{game_id}:confirm_payments"
        await admin_callback(callback, state)
        assert admin_id in PENDING_ROSTER_VERIFICATIONS

        # Step 2: pay_dur_menu -> enters custom minutes waiting state
        callback.data = f"admin:{game_id}:pay_dur_menu"
        await admin_callback(callback, state)
        assert admin_id in PENDING_DURATION_INPUTS
        prompt_text = callback.message.edit_text.call_args[0][0]
        assert "Сколько минут играли?" in prompt_text
        assert "600 грн/час" in prompt_text

        # Step 2b: Back button clears PENDING_DURATION_INPUTS so stale text cannot hijack
        callback.data = f"admin:{game_id}:confirm_payments"
        await admin_callback(callback, state)
        assert admin_id not in PENDING_DURATION_INPUTS
        state.clear.assert_awaited()

        # Re-enter pay_dur_menu
        callback.data = f"admin:{game_id}:pay_dur_menu"
        await admin_callback(callback, state)
        assert admin_id in PENDING_DURATION_INPUTS

        # Step 3a: Invalid inputs rejected, state kept
        for bad in ["abc", "0", "-10", "601"]:
            msg = MagicMock(text=bad, answer=AsyncMock())
            msg.from_user.id = admin_id
            await admin_payment_duration_input(msg, state)
            assert admin_id in PENDING_DURATION_INPUTS
            assert "от 1 до 600" in msg.answer.call_args[0][0]

        # Step 3b: Valid 80 min -> round((80/60)*600) = 800 грн, clears state, shows card confirmation
        msg_ok = MagicMock(text="80", answer=AsyncMock())
        msg_ok.from_user.id = admin_id
        await admin_payment_duration_input(msg_ok, state)
        assert admin_id not in PENDING_DURATION_INPUTS
        card_text = msg_ok.answer.call_args[0][0]
        card_kb = msg_ok.answer.call_args[1]["reply_markup"]
        assert "80 мин" in card_text
        assert "800 грн" in card_text
        callbacks = [b.callback_data for row in card_kb.inline_keyboard for b in row]
        assert f"admin:{game_id}:card_keep:80" in callbacks
        assert f"admin:{game_id}:card_edit:80" in callbacks


@pytest.mark.asyncio
async def test_check_and_notify_all_paid_shows_card_cash_breakdown():
    game_id = "6724123456789abcdef01234"
    owner_oid = ObjectId()
    p1_id, p2_id = ObjectId(), ObjectId()
    game = {
        "_id": ObjectId(game_id),
        "title": "Футбол 5х5",
        "status": "payment_collection",
        "created_by": owner_oid,
        "price": 60,
    }
    participants = [
        {"_id": p1_id, "status": "confirmed"},
        {"_id": p2_id, "status": "confirmed"},
    ]
    payments = [
        {"participant_id": p1_id, "status": "paid", "payment_method": "card", "amount": 60},
        {"participant_id": p2_id, "status": "paid", "payment_method": "cash", "amount": 60},
    ]

    with patch("app.db.mongo.get_db", return_value=MagicMock()), \
         patch("app.repositories.games.GameRepository") as game_cls, \
         patch("app.repositories.participants.ParticipantRepository") as part_cls, \
         patch("app.repositories.payments.PaymentRepository") as pay_cls, \
         patch("app.repositories.users.UserRepository") as user_cls, \
         patch("app.bot.dialogs.send_private_message", new_callable=AsyncMock) as mock_send:
        game_repo = MagicMock()
        game_repo.get = AsyncMock(return_value=game)
        game_repo.try_mark_all_paid_notified = AsyncMock(return_value=True)
        game_cls.return_value = game_repo

        part_repo = MagicMock()
        part_repo.list_by_game = AsyncMock(return_value=participants)
        part_cls.return_value = part_repo

        pay_repo = MagicMock()
        pay_repo.list_by_game = AsyncMock(return_value=payments)
        pay_cls.return_value = pay_repo

        user_repo = MagicMock()
        user_repo.list_by_ids = AsyncMock(return_value=[{"_id": owner_oid, "telegram_id": 999}])
        user_cls.return_value = user_repo

        await check_and_notify_all_paid(MagicMock(), game_id)
        mock_send.assert_awaited_once()
        sent_text = mock_send.call_args[0][2]
        assert "💰 Собрано: <b>💳 60 + 💸 60 = 120 грн</b>" in sent_text
        assert "карту и наличные" in sent_text


@pytest.mark.asyncio
async def test_payments_command_clears_stale_duration_fsm_state():
    from app.bot.handlers import payments as payments_cmd

    game_id = "6724123456789abcdef01234"
    admin_id = 999
    p1 = {"_id": ObjectId(), "display_name": "Иван", "status": "confirmed", "type": "player"}
    game_doc = {"_id": ObjectId(game_id), "status": "finished", "hourly_rate": 600}

    db = MagicMock()
    db.participants.find = MagicMock(return_value=_async_cursor([p1]))
    PENDING_DURATION_INPUTS[admin_id] = {"game_id": game_id}

    msg = MagicMock()
    msg.from_user.id = admin_id
    msg.chat.type = "private"
    msg.bot = MagicMock()
    msg.reply = AsyncMock()
    state = MagicMock()
    state.clear = AsyncMock()

    with patch("app.bot.access.is_admin", return_value=True), \
         patch("app.bot.access.get_active_game_or_reply", new_callable=AsyncMock, return_value=game_doc), \
         patch("app.db.mongo.get_db", return_value=db), \
         patch("app.bot.dialogs.send_private_message", new_callable=AsyncMock, return_value=MagicMock()):
        await payments_cmd(msg, state)

    assert admin_id not in PENDING_DURATION_INPUTS
    state.clear.assert_awaited_once()
