import pytest
from unittest.mock import AsyncMock, MagicMock
from bson import ObjectId

from app.repositories.payments import PaymentRepository
from app.repositories.games import GameRepository


def _make_repo_db(participant: dict | None, payment: dict | None):
    db = MagicMock()
    db.participants.find_one = AsyncMock(return_value=participant)
    db.payments.find_one = AsyncMock(return_value=payment)
    update_res = MagicMock(matched_count=1)
    db.payments.update_one = AsyncMock(return_value=update_res)
    return db


@pytest.mark.asyncio
async def test_toggle_pending_to_card_and_cancel_and_switch():
    gid = str(ObjectId())
    pid = ObjectId()
    part = {"_id": pid, "game_id": ObjectId(gid), "telegram_id": 100, "type": "player", "status": "confirmed"}

    # pending -> card = paid
    db = _make_repo_db(part, {"status": "pending", "payment_method": None, "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", 100)
    assert res == {"ok": True, "action": "paid", "status": "paid", "payment_method": "card"}
    set_doc = db.payments.update_one.call_args[0][1]["$set"]
    assert set_doc["status"] == "paid"
    assert set_doc["payment_method"] == "card"
    assert set_doc["confirmed_by_user"] is True
    assert set_doc["confirmed_by_admin"] is False

    # card -> card = cancelled
    db = _make_repo_db(part, {"status": "paid", "payment_method": "card", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", 100)
    assert res == {"ok": True, "action": "cancelled", "status": "pending", "payment_method": None}
    set_doc = db.payments.update_one.call_args[0][1]["$set"]
    assert set_doc["status"] == "pending"
    assert set_doc["payment_method"] is None
    assert set_doc["confirmed_by_user"] is False
    assert set_doc["confirmed_by_admin"] is False

    # card -> cash = switched
    db = _make_repo_db(part, {"status": "paid", "payment_method": "card", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "cash", 100)
    assert res == {"ok": True, "action": "switched", "status": "paid", "payment_method": "cash"}

    # cash -> cash = cancelled
    db = _make_repo_db(part, {"status": "paid", "payment_method": "cash", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "cash", 100)
    assert res == {"ok": True, "action": "cancelled", "status": "pending", "payment_method": None}

    # legacy paid (payment_method missing/None) -> cash = switched (never falsely cancels)
    db = _make_repo_db(part, {"status": "paid", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "cash", 100)
    assert res == {"ok": True, "action": "switched", "status": "paid", "payment_method": "cash"}


@pytest.mark.asyncio
async def test_toggle_by_user_delegates_to_toggle_method():
    gid = str(ObjectId())
    pid = ObjectId()
    part = {"_id": pid, "game_id": ObjectId(gid), "telegram_id": 100, "type": "player", "status": "confirmed"}
    db = _make_repo_db(part, {"status": "pending", "payment_method": None, "amount": 60})
    res = await PaymentRepository(db).toggle_payment_by_user(gid, 100, "cash")
    assert res == {"ok": True, "action": "paid", "status": "paid", "payment_method": "cash"}

    db_missing = _make_repo_db(None, None)
    res_missing = await PaymentRepository(db_missing).toggle_payment_by_user(gid, 100, "cash")
    assert res_missing == {"ok": False, "reason": "not_found"}


@pytest.mark.asyncio
async def test_toggle_permissions_and_not_played_guard():
    gid = str(ObjectId())
    pid = ObjectId()
    friend = {"_id": pid, "game_id": ObjectId(gid), "added_by_telegram_id": 100, "type": "friend", "status": "confirmed"}

    # Other user cannot toggle friend
    db = _make_repo_db(friend, {"status": "pending", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", 999)
    assert res == {"ok": False, "reason": "forbidden"}

    # Owner cannot toggle not_played friend
    db = _make_repo_db(friend, {"status": "not_played", "amount": 0})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", 100)
    assert res == {"ok": False, "reason": "not_played"}

    # Guest can only be toggled by admin
    guest = {"_id": pid, "game_id": ObjectId(gid), "type": "guest", "status": "confirmed"}
    db = _make_repo_db(guest, {"status": "pending", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", 100, is_admin=False)
    assert res == {"ok": False, "reason": "forbidden"}
    res_admin = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", 999, is_admin=True)
    assert res_admin == {"ok": True, "action": "paid", "status": "paid", "payment_method": "card"}

    # Invalid method rejected
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "crypto", 100)
    assert res == {"ok": False, "reason": "invalid_method"}


@pytest.mark.asyncio
async def test_mark_by_participant_id_clears_method_on_pending_and_not_played():
    gid = str(ObjectId())
    pid = ObjectId()
    part = {"_id": pid, "game_id": ObjectId(gid), "telegram_id": 100, "type": "player", "status": "confirmed"}
    db = _make_repo_db(part, {"status": "paid", "payment_method": "card", "amount": 60})
    ok = await PaymentRepository(db).mark_by_participant_id(gid, str(pid), "not_played", 999, is_admin=True)
    assert ok is True
    assert db.payments.update_one.call_args[0][1]["$set"]["payment_method"] is None

    ok_paid = await PaymentRepository(db).mark_by_participant_id(
        gid, str(pid), "paid", 999, is_admin=True, payment_method="cash"
    )
    assert ok_paid is True
    assert db.payments.update_one.call_args[0][1]["$set"]["payment_method"] == "cash"


@pytest.mark.asyncio
async def test_record_cash_payments_removed_and_reset_all_paid_notified():
    assert not hasattr(PaymentRepository, "record_cash_payments")
    db = MagicMock()
    db.games.update_one = AsyncMock()
    gid = str(ObjectId())
    await GameRepository(db).reset_all_paid_notified(gid)
    db.games.update_one.assert_awaited_once_with(
        {"_id": ObjectId(gid)},
        {"$set": {"all_paid_notified": False}},
    )
