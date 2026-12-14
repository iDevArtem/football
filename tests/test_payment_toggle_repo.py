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
    uid = ObjectId()
    part = {"_id": pid, "game_id": ObjectId(gid), "user_id": uid, "type": "player", "status": "confirmed"}

    # pending -> card = paid
    db = _make_repo_db(part, {"status": "pending", "payment_method": None, "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", uid)
    assert res == {"ok": True, "action": "paid", "status": "paid", "payment_method": "card"}
    set_doc = db.payments.update_one.call_args[0][1]["$set"]
    assert set_doc["status"] == "paid"
    assert set_doc["payment_method"] == "card"
    assert set_doc["confirmed_by_user"] is True
    assert set_doc["confirmed_by_admin"] is False

    # card -> card = cancelled
    db = _make_repo_db(part, {"status": "paid", "payment_method": "card", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", uid)
    assert res == {"ok": True, "action": "cancelled", "status": "pending", "payment_method": None}
    set_doc = db.payments.update_one.call_args[0][1]["$set"]
    assert set_doc["status"] == "pending"
    assert set_doc["payment_method"] is None
    assert set_doc["confirmed_by_user"] is False
    assert set_doc["confirmed_by_admin"] is False

    # card -> cash = switched
    db = _make_repo_db(part, {"status": "paid", "payment_method": "card", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "cash", uid)
    assert res == {"ok": True, "action": "switched", "status": "paid", "payment_method": "cash"}

    # cash -> cash = cancelled
    db = _make_repo_db(part, {"status": "paid", "payment_method": "cash", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "cash", uid)
    assert res == {"ok": True, "action": "cancelled", "status": "pending", "payment_method": None}

    # legacy paid (payment_method missing/None) -> cash = switched (never falsely cancels)
    db = _make_repo_db(part, {"status": "paid", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "cash", uid)
    assert res == {"ok": True, "action": "switched", "status": "paid", "payment_method": "cash"}


@pytest.mark.asyncio
async def test_toggle_by_user_delegates_to_toggle_method():
    gid = str(ObjectId())
    pid = ObjectId()
    uid = ObjectId()
    part = {"_id": pid, "game_id": ObjectId(gid), "user_id": uid, "type": "player", "status": "confirmed"}
    db = _make_repo_db(part, {"status": "pending", "payment_method": None, "amount": 60})
    res = await PaymentRepository(db).toggle_payment_by_user(gid, uid, "cash")
    assert res == {"ok": True, "action": "paid", "status": "paid", "payment_method": "cash"}

    db_missing = _make_repo_db(None, None)
    res_missing = await PaymentRepository(db_missing).toggle_payment_by_user(gid, uid, "cash")
    assert res_missing == {"ok": False, "reason": "not_found"}


@pytest.mark.asyncio
async def test_toggle_permissions_and_not_played_guard():
    gid = str(ObjectId())
    pid = ObjectId()
    owner_uid = ObjectId()
    other_uid = ObjectId()
    friend = {"_id": pid, "game_id": ObjectId(gid), "added_by_user_id": owner_uid, "type": "friend", "status": "confirmed"}

    # Other user cannot toggle friend
    db = _make_repo_db(friend, {"status": "pending", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", other_uid)
    assert res == {"ok": False, "reason": "forbidden"}

    # Owner cannot toggle not_played friend
    db = _make_repo_db(friend, {"status": "not_played", "amount": 0})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", owner_uid)
    assert res == {"ok": False, "reason": "not_played"}

    # Guest can only be toggled by admin
    guest = {"_id": pid, "game_id": ObjectId(gid), "type": "guest", "status": "confirmed"}
    db = _make_repo_db(guest, {"status": "pending", "amount": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", owner_uid, is_admin=False)
    assert res == {"ok": False, "reason": "forbidden"}
    res_admin = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "card", other_uid, is_admin=True)
    assert res_admin == {"ok": True, "action": "paid", "status": "paid", "payment_method": "card"}

    # Invalid method rejected
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "crypto", owner_uid)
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


@pytest.mark.asyncio
async def test_admin_override_from_not_played_restores_amount_from_game_price():
    gid = str(ObjectId())
    pid = ObjectId()
    part = {"_id": pid, "game_id": ObjectId(gid), "telegram_id": 100, "type": "player", "status": "confirmed"}

    # toggle_payment_method (admin): not_played (amount=0) -> paid restores amount=60
    db = _make_repo_db(part, {"status": "not_played", "payment_method": None, "amount": 0})
    db.games.find_one = AsyncMock(return_value={"_id": ObjectId(gid), "price": 60})
    res = await PaymentRepository(db).toggle_payment_method(gid, str(pid), "cash", 999, is_admin=True)
    assert res == {"ok": True, "action": "paid", "status": "paid", "payment_method": "cash"}
    set_doc = db.payments.update_one.call_args[0][1]["$set"]
    assert set_doc["amount"] == 60

    # mark_by_participant_id (admin): not_played (amount=0) -> paid restores amount=60
    db2 = _make_repo_db(part, {"status": "not_played", "payment_method": None, "amount": 0})
    db2.games.find_one = AsyncMock(return_value={"_id": ObjectId(gid), "price": 60})
    ok = await PaymentRepository(db2).mark_by_participant_id(
        gid, str(pid), "paid", 999, is_admin=True, payment_method="card"
    )
    assert ok is True
    assert db2.payments.update_one.call_args[0][1]["$set"]["amount"] == 60

    # mark_by_participant_id (admin): paid (amount=60) -> not_played resets amount=0
    db3 = _make_repo_db(part, {"status": "paid", "payment_method": "card", "amount": 60})
    ok2 = await PaymentRepository(db3).mark_by_participant_id(gid, str(pid), "not_played", 999, is_admin=True)
    assert ok2 is True
    assert db3.payments.update_one.call_args[0][1]["$set"]["amount"] == 0
    assert db3.payments.update_one.call_args[0][1]["$set"]["payment_method"] is None


@pytest.mark.asyncio
async def test_ensure_for_game_preserves_paid_method_and_resets_others():
    gid = str(ObjectId())
    p_paid, p_pending, p_excl = ObjectId(), ObjectId(), ObjectId()
    participants = [
        {"_id": p_paid, "status": "confirmed"},
        {"_id": p_pending, "status": "confirmed"},
        {"_id": p_excl, "status": "reserve"},
    ]

    class _AsyncIter:
        def __init__(self, items):
            self._it = iter(items)

        def __aiter__(self):
            return self

        async def __anext__(self):
            try:
                return next(self._it)
            except StopIteration:
                raise StopAsyncIteration

    existing_by_pid = {
        p_paid: {"status": "paid", "payment_method": "cash", "amount": 50},
        p_pending: {"status": "pending", "payment_method": "card", "amount": 50},
        p_excl: None,
    }

    db = MagicMock()
    db.participants.find = MagicMock(return_value=_AsyncIter(participants))
    db.payments.find_one = AsyncMock(side_effect=lambda q: existing_by_pid[q["participant_id"]])
    db.payments.update_one = AsyncMock()

    await PaymentRepository(db).ensure_for_game(gid, amount=70, excluded_participant_ids={str(p_excl)})

    # Already paid record is preserved untouched (including recorded amount), so only pending & excluded update
    assert db.payments.update_one.await_count == 2
    calls = {call[0][0]["participant_id"]: call[0][1]["$set"] for call in db.payments.update_one.call_args_list}
    assert p_paid not in calls

    # Pending: amount updated, status=pending, payment_method=None
    assert calls[p_pending]["amount"] == 70
    assert calls[p_pending]["status"] == "pending"
    assert calls[p_pending]["payment_method"] is None

    # Excluded: amount=0, status=not_played, payment_method=None
    assert calls[p_excl]["amount"] == 0
    assert calls[p_excl]["status"] == "not_played"
    assert calls[p_excl]["payment_method"] is None
