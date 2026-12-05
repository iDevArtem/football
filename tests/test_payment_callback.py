import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from bson import ObjectId

from app.bot.handlers import payment_callback, friend_payment_callback


@pytest.mark.asyncio
async def test_payment_callback_toggle_card_cancel_switch_and_legacy():
    game_id = "6724123456789abcdef01234"
    user_id = 123456789
    mock_game = {
        "_id": ObjectId(game_id),
        "title": "Футбол",
        "status": "payment_collection",
        "price": 60,
    }

    with patch("app.bot.handlers.get_db", return_value=MagicMock()), \
         patch("app.bot.handlers.GameRepository") as mock_game_repo_cls, \
         patch("app.bot.handlers.PaymentRepository") as mock_pay_repo_cls, \
         patch("app.bot.handlers.update_game_message", new_callable=AsyncMock) as mock_update, \
         patch("app.bot.handlers.check_and_notify_all_paid", new_callable=AsyncMock) as mock_notify, \
         patch("app.api.sync.trigger_sync") as mock_sync:

        game_repo = MagicMock()
        game_repo.get = AsyncMock(return_value=mock_game)
        game_repo.reset_all_paid_notified = AsyncMock()
        mock_game_repo_cls.return_value = game_repo

        pay_repo = MagicMock()
        mock_pay_repo_cls.return_value = pay_repo

        # 1. Pay by card
        pay_repo.toggle_payment_by_user = AsyncMock(return_value={
            "ok": True, "action": "paid", "status": "paid", "payment_method": "card",
        })
        cb = MagicMock(data=f"pay:{game_id}:card", bot=MagicMock(), answer=AsyncMock())
        cb.from_user.id = user_id
        await payment_callback(cb)
        pay_repo.toggle_payment_by_user.assert_awaited_with(game_id, user_id, "card")
        cb.answer.assert_awaited_with("💳 Оплата картой отмечена")
        mock_notify.assert_awaited_once()
        mock_sync.assert_called_with(game_id)

        # 2. Switch to cash
        mock_notify.reset_mock()
        pay_repo.toggle_payment_by_user = AsyncMock(return_value={
            "ok": True, "action": "switched", "status": "paid", "payment_method": "cash",
        })
        cb2 = MagicMock(data=f"pay:{game_id}:cash", bot=MagicMock(), answer=AsyncMock())
        cb2.from_user.id = user_id
        await payment_callback(cb2)
        cb2.answer.assert_awaited_with("💸 Способ оплаты изменён на наличные")
        mock_notify.assert_awaited_once()

        # 3. Cancel by clicking cash again -> resets all_paid_notified
        mock_notify.reset_mock()
        pay_repo.toggle_payment_by_user = AsyncMock(return_value={
            "ok": True, "action": "cancelled", "status": "pending", "payment_method": None,
        })
        cb3 = MagicMock(data=f"pay:{game_id}:cash", bot=MagicMock(), answer=AsyncMock())
        cb3.from_user.id = user_id
        await payment_callback(cb3)
        cb3.answer.assert_awaited_with("↩️ Отметка оплаты снята")
        game_repo.reset_all_paid_notified.assert_awaited_once_with(game_id)
        mock_notify.assert_not_awaited()

        # 4. Legacy pay:{gid}:paid maps to card
        pay_repo.toggle_payment_by_user = AsyncMock(return_value={
            "ok": True, "action": "paid", "status": "paid", "payment_method": "card",
        })
        cb_legacy = MagicMock(data=f"pay:{game_id}:paid", bot=MagicMock(), answer=AsyncMock())
        cb_legacy.from_user.id = user_id
        await payment_callback(cb_legacy)
        pay_repo.toggle_payment_by_user.assert_awaited_with(game_id, user_id, "card")
        assert mock_update.await_count == 4


@pytest.mark.asyncio
async def test_friend_payment_callback_toggle_card_cash_cancel_and_legacy():
    game_id = "6724123456789abcdef01234"
    user_id = 123456789
    participant_id = "6724123456789abcdef09999"

    mock_game = {
        "_id": ObjectId(game_id),
        "title": "Футбол",
        "status": "payment_collection",
        "price": 60,
    }
    mock_participant = {
        "_id": ObjectId(participant_id),
        "game_id": ObjectId(game_id),
        "added_by_telegram_id": user_id,
        "type": "friend",
        "status": "confirmed",
        "display_name": "Друг 1",
    }

    with patch("app.bot.handlers.get_db", return_value=MagicMock()), \
         patch("app.bot.handlers.GameRepository") as mock_game_repo_cls, \
         patch("app.bot.handlers.ParticipantRepository") as mock_part_repo_cls, \
         patch("app.bot.handlers.PaymentRepository") as mock_pay_repo_cls, \
         patch("app.bot.handlers.update_game_message", new_callable=AsyncMock), \
         patch("app.bot.handlers.check_and_notify_all_paid", new_callable=AsyncMock) as mock_notify, \
         patch("app.bot.handlers.is_admin", return_value=False), \
         patch("app.api.sync.trigger_sync"):

        game_repo = MagicMock()
        game_repo.get = AsyncMock(return_value=mock_game)
        game_repo.reset_all_paid_notified = AsyncMock()
        mock_game_repo_cls.return_value = game_repo

        part_repo = MagicMock()
        part_repo.get = AsyncMock(return_value=mock_participant)
        part_repo.list_friends_by_user = AsyncMock(return_value=[mock_participant])
        mock_part_repo_cls.return_value = part_repo

        pay_repo = MagicMock()
        pay_repo.list_by_game = AsyncMock(return_value=[])
        mock_pay_repo_cls.return_value = pay_repo

        # 1. Friend cash payment
        pay_repo.toggle_payment_method = AsyncMock(return_value={
            "ok": True, "action": "paid", "status": "paid", "payment_method": "cash",
        })
        cb = MagicMock(data=f"pf:{participant_id}:h", bot=MagicMock(), answer=AsyncMock())
        cb.from_user.id = user_id
        cb.message = MagicMock(edit_reply_markup=AsyncMock())
        await friend_payment_callback(cb)
        pay_repo.toggle_payment_method.assert_awaited_with(
            game_id, participant_id, "cash", user_id, is_admin=False
        )
        cb.answer.assert_awaited_with("💸 Оплата наличными отмечена")
        mock_notify.assert_awaited_once()

        # 2. Friend cancel payment
        mock_notify.reset_mock()
        pay_repo.toggle_payment_method = AsyncMock(return_value={
            "ok": True, "action": "cancelled", "status": "pending", "payment_method": None,
        })
        cb2 = MagicMock(data=f"pf:{participant_id}:h", bot=MagicMock(), answer=AsyncMock())
        cb2.from_user.id = user_id
        cb2.message = MagicMock(edit_reply_markup=AsyncMock())
        await friend_payment_callback(cb2)
        cb2.answer.assert_awaited_with("↩️ Отметка оплаты снята")
        game_repo.reset_all_paid_notified.assert_awaited_once_with(game_id)
        mock_notify.assert_not_awaited()

        # 3. Legacy pf:{pid}:p maps to card
        pay_repo.toggle_payment_method = AsyncMock(return_value={
            "ok": True, "action": "paid", "status": "paid", "payment_method": "card",
        })
        cb3 = MagicMock(data=f"pf:{participant_id}:p", bot=MagicMock(), answer=AsyncMock())
        cb3.from_user.id = user_id
        cb3.message = MagicMock(edit_reply_markup=AsyncMock())
        await friend_payment_callback(cb3)
        pay_repo.toggle_payment_method.assert_awaited_with(
            game_id, participant_id, "card", user_id, is_admin=False
        )
