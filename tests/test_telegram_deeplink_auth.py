import asyncio
from datetime import datetime, timedelta, timezone

import pytest
from bson import ObjectId

from app.repositories.auth_tokens import AuthTokenRepository, _hash_token
from tests.test_hybrid_auth_api import make_fake_db


@pytest.mark.asyncio
async def test_repo_create_telegram_login_token_defaults():
    db = make_fake_db()
    repo = AuthTokenRepository(db)

    raw_token = await repo.create_telegram_login_token(ttl_seconds=300)

    assert isinstance(raw_token, str)
    assert len(raw_token) == 43
    assert len(f"auth_{raw_token}") <= 64
    assert len(db.auth_tokens.docs) == 1

    doc = db.auth_tokens.docs[0]
    assert doc["type"] == "telegram_login"
    assert doc["token_hash"] == _hash_token(raw_token)
    assert doc["status"] == "pending"
    assert doc["telegram_id"] is None
    assert doc["user_id"] is None
    assert doc["target_email"] is None
    assert doc["confirmed_at"] is None
    assert doc["used_at"] is None
    assert doc["expires_at"] > doc["created_at"]


@pytest.mark.asyncio
async def test_repo_begin_confirm_idempotent_and_guards():
    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(ttl_seconds=300)

    assert await repo.begin_telegram_login_confirm("   ", 1001) is None
    assert await repo.begin_telegram_login_confirm("unknown-token", 1001) is None

    doc1 = await repo.begin_telegram_login_confirm(raw_token, 1001)
    assert doc1 is not None
    assert doc1["status"] == "awaiting_confirm"
    assert doc1["telegram_id"] == 1001

    # Idempotent repeat by same telegram_id
    doc2 = await repo.begin_telegram_login_confirm(raw_token, 1001)
    assert doc2 is not None
    assert doc2["_id"] == doc1["_id"]
    assert doc2["telegram_id"] == 1001

    # Hijack by another telegram_id is rejected
    assert await repo.begin_telegram_login_confirm(raw_token, 2002) is None
    assert db.auth_tokens.docs[0]["telegram_id"] == 1001

    # Expired token is rejected
    expired_token = await repo.create_telegram_login_token(ttl_seconds=-10)
    assert await repo.begin_telegram_login_confirm(expired_token, 1001) is None


@pytest.mark.asyncio
async def test_repo_confirm_and_cancel_guards():
    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(ttl_seconds=300)
    token_doc = await repo.begin_telegram_login_confirm(raw_token, 1001)
    assert token_doc is not None
    oid = token_doc["_id"]
    user_oid = ObjectId()

    # Wrong telegram_id or invalid oid
    assert await repo.confirm_telegram_login(oid, 2002, user_oid) is None
    assert await repo.confirm_telegram_login("not-an-oid", 1001, user_oid) is None

    confirmed = await repo.confirm_telegram_login(oid, 1001, user_oid)
    assert confirmed is not None
    assert confirmed["status"] == "confirmed"
    assert confirmed["user_id"] == user_oid
    assert confirmed["confirmed_at"] is not None

    # Cannot cancel once confirmed
    assert await repo.cancel_telegram_login(oid, 1001) is None

    # Fresh token cancellation flow
    raw2 = await repo.create_telegram_login_token(ttl_seconds=300)
    doc2 = await repo.begin_telegram_login_confirm(raw2, 3003)
    assert doc2 is not None
    assert await repo.cancel_telegram_login(doc2["_id"], 4004) is None
    cancelled = await repo.cancel_telegram_login(doc2["_id"], 3003)
    assert cancelled is not None
    assert cancelled["status"] == "cancelled"
    assert await repo.confirm_telegram_login(doc2["_id"], 3003, user_oid) is None


@pytest.mark.asyncio
async def test_repo_poll_and_claim_lifecycle_and_atomic_replay():
    db = make_fake_db()
    repo = AuthTokenRepository(db)

    # Blank & missing
    assert await repo.poll_and_claim_telegram_login("   ") == ("expired", None)
    assert await repo.poll_and_claim_telegram_login("does-not-exist") == ("expired", None)

    # Pending -> awaiting_confirm -> confirmed -> single-use claim
    raw_token = await repo.create_telegram_login_token(ttl_seconds=300)
    assert await repo.poll_and_claim_telegram_login(raw_token) == ("pending", None)

    doc = await repo.begin_telegram_login_confirm(raw_token, 1001)
    assert doc is not None
    assert await repo.poll_and_claim_telegram_login(raw_token) == ("pending", None)

    user_oid = ObjectId()
    await repo.confirm_telegram_login(doc["_id"], 1001, user_oid)

    res1, res2 = await asyncio.gather(
        repo.poll_and_claim_telegram_login(raw_token),
        repo.poll_and_claim_telegram_login(raw_token),
    )
    statuses = sorted([res1[0], res2[0]])
    assert statuses == ["confirmed", "expired"]
    claimed = res1[1] if res1[0] == "confirmed" else res2[1]
    assert claimed is not None
    assert claimed["status"] == "used"
    assert claimed["used_at"] is not None
    assert claimed["user_id"] == user_oid

    # Subsequent poll is expired
    assert await repo.poll_and_claim_telegram_login(raw_token) == ("expired", None)

    # Cancelled
    raw_cancel = await repo.create_telegram_login_token(ttl_seconds=300)
    doc_cancel = await repo.begin_telegram_login_confirm(raw_cancel, 1001)
    assert doc_cancel is not None
    await repo.cancel_telegram_login(doc_cancel["_id"], 1001)
    assert await repo.poll_and_claim_telegram_login(raw_cancel) == ("cancelled", None)

    # Expired (including naive datetime normalization)
    raw_exp = await repo.create_telegram_login_token(ttl_seconds=300)
    exp_doc = next(d for d in db.auth_tokens.docs if d["token_hash"] == _hash_token(raw_exp))
    exp_doc["expires_at"] = (datetime.now(timezone.utc) - timedelta(seconds=5)).replace(tzinfo=None)
    assert await repo.poll_and_claim_telegram_login(raw_exp) == ("expired", None)


@pytest.mark.asyncio
async def test_repo_poll_and_claim_naive_future_expires_at():
    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    doc = await repo.begin_telegram_login_confirm(raw_token, 1001)
    assert doc is not None
    user_oid = ObjectId()
    await repo.confirm_telegram_login(doc["_id"], 1001, user_oid)

    stored = next(d for d in db.auth_tokens.docs if d["_id"] == doc["_id"])
    stored["expires_at"] = (datetime.now(timezone.utc) + timedelta(seconds=120)).replace(tzinfo=None)

    status_name, claimed = await repo.poll_and_claim_telegram_login(raw_token)
    assert status_name == "confirmed"
    assert claimed is not None
    assert claimed["status"] == "used"


# ---------------------------------------------------------------------------
# Task 2: HTTP API tests (/auth/telegram-bot/start & /auth/telegram-bot/poll)
# ---------------------------------------------------------------------------

def _make_api_client(fake_db, **settings_overrides):
    from fastapi.testclient import TestClient

    from app.config.settings import get_settings
    from app.main import app
    from tests.test_hybrid_auth_api import make_test_settings

    settings = make_test_settings(**settings_overrides)
    app.dependency_overrides[get_settings] = lambda: settings
    return app, TestClient(app), settings


def test_api_telegram_bot_start_success():
    from unittest.mock import patch

    db = make_fake_db()
    app, client, _ = _make_api_client(db, bot_username=" @mini_football_robot ")
    try:
        with (
            patch("app.db.mongo.get_db", return_value=db),
            patch("app.api.routers.auth.get_db", return_value=db),
        ):
            res = client.post("/auth/telegram-bot/start")
    finally:
        app.dependency_overrides.clear()

    assert res.status_code == 200, res.text
    body = res.json()
    token = body["token"]
    assert body["expires_in"] == 300
    assert body["deep_link"] == f"https://t.me/mini_football_robot?start=auth_{token}"
    assert len(f"auth_{token}") <= 64


def test_api_telegram_bot_start_unconfigured_bot():
    from unittest.mock import patch

    db = make_fake_db()
    app, client, _ = _make_api_client(db, bot_username="   ")
    try:
        with (
            patch("app.db.mongo.get_db", return_value=db),
            patch("app.api.routers.auth.get_db", return_value=db),
        ):
            res = client.post("/auth/telegram-bot/start")
    finally:
        app.dependency_overrides.clear()

    assert res.status_code == 503


@pytest.mark.asyncio
async def test_api_telegram_bot_poll_statuses_and_single_use():
    from unittest.mock import patch

    from app.api.auth import decode_access_token
    from tests.test_hybrid_auth_api import JWT_SECRET

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    user_oid = ObjectId()
    await db.users.insert_one(
        {
            "_id": user_oid,
            "telegram_id": 555001,
            "telegram_username": "deepuser",
            "first_name": "Deep",
            "last_name": "User",
            "display_name": "Deep User",
            "is_active": True,
            "is_super_admin": False,
        }
    )

    raw_pending = await repo.create_telegram_login_token(300)
    raw_cancel = await repo.create_telegram_login_token(300)
    cancel_doc = await repo.begin_telegram_login_confirm(raw_cancel, 555001)
    await repo.cancel_telegram_login(cancel_doc["_id"], 555001)

    raw_ok = await repo.create_telegram_login_token(300)
    ok_doc = await repo.begin_telegram_login_confirm(raw_ok, 555001)
    await repo.confirm_telegram_login(ok_doc["_id"], 555001, user_oid)

    app, client, _ = _make_api_client(db)
    try:
        with (
            patch("app.db.mongo.get_db", return_value=db),
            patch("app.api.routers.auth.get_db", return_value=db),
        ):
            assert client.post("/auth/telegram-bot/poll", json={"token": raw_pending}).json() == {
                "status": "pending"
            }
            await repo.begin_telegram_login_confirm(raw_pending, 555001)
            assert client.post("/auth/telegram-bot/poll", json={"token": raw_pending}).json() == {
                "status": "pending"
            }

            assert client.post("/auth/telegram-bot/poll", json={"token": raw_cancel}).json() == {
                "status": "cancelled"
            }
            assert client.post("/auth/telegram-bot/poll", json={"token": "   "}).json() == {
                "status": "expired"
            }
            assert client.post("/auth/telegram-bot/poll", json={"token": "unknown"}).json() == {
                "status": "expired"
            }

            first = client.post("/auth/telegram-bot/poll", json={"token": raw_ok})
            assert first.status_code == 200, first.text
            payload = first.json()
            assert payload["status"] == "confirmed"
            assert payload["token_type"] == "bearer"
            assert payload["user"]["id"] == str(user_oid)
            claims = decode_access_token(payload["access_token"], JWT_SECRET)
            assert claims["sub"] == str(user_oid)

            second = client.post("/auth/telegram-bot/poll", json={"token": raw_ok})
            assert second.status_code == 200
            assert second.json() == {"status": "expired"}
    finally:
        app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_api_telegram_bot_poll_inactive_user():
    from unittest.mock import patch

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    user_oid = ObjectId()
    await db.users.insert_one(
        {
            "_id": user_oid,
            "telegram_id": 555002,
            "display_name": "Inactive",
            "is_active": False,
        }
    )
    raw_ok = await repo.create_telegram_login_token(300)
    ok_doc = await repo.begin_telegram_login_confirm(raw_ok, 555002)
    await repo.confirm_telegram_login(ok_doc["_id"], 555002, user_oid)

    app, client, _ = _make_api_client(db)
    try:
        with (
            patch("app.db.mongo.get_db", return_value=db),
            patch("app.api.routers.auth.get_db", return_value=db),
        ):
            res = client.post("/auth/telegram-bot/poll", json={"token": raw_ok})
    finally:
        app.dependency_overrides.clear()

    assert res.status_code == 401


# ---------------------------------------------------------------------------
# Task 3: Telegram Bot /start auth_<token> & tgauth: callback handlers
# ---------------------------------------------------------------------------

def _make_tg_user(tg_id: int, first_name: str = "Player", username: str = "player_tg"):
    from types import SimpleNamespace

    return SimpleNamespace(
        id=tg_id,
        first_name=first_name,
        last_name=None,
        username=username,
        full_name=first_name,
    )


def _make_bot_message(text: str, tg_user, chat_id: int, chat_type: str = "private"):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    return SimpleNamespace(
        text=text,
        from_user=tg_user,
        chat=SimpleNamespace(id=chat_id, type=chat_type, title="Chat"),
        answer=AsyncMock(),
        reply=AsyncMock(),
    )


def _make_callback(data: str, tg_user, edit_side_effect=None):
    from types import SimpleNamespace
    from unittest.mock import AsyncMock

    msg = SimpleNamespace(
        chat=SimpleNamespace(id=tg_user.id, type="private"),
        edit_text=AsyncMock(side_effect=edit_side_effect),
    )
    return SimpleNamespace(
        data=data,
        from_user=tg_user,
        message=msg,
        answer=AsyncMock(),
    )


@pytest.mark.asyncio
async def test_bot_start_auth_private_sends_confirm_buttons():
    from unittest.mock import patch

    from app.bot import handlers
    from tests.test_hybrid_auth_api import make_test_settings

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    tg_user = _make_tg_user(777001, "Alex", "alex_tg")
    msg = _make_bot_message(f"/start auth_{raw_token}", tg_user, chat_id=777001, chat_type="private")
    settings = make_test_settings(webapp_url="https://football.idev.wtf")

    with (
        patch("app.bot.handlers.get_db", return_value=db),
        patch("app.bot.handlers.get_settings", return_value=settings),
    ):
        await handlers.start(msg, state=None)

    assert len(db.auth_tokens.docs) == 1
    token_doc = db.auth_tokens.docs[0]
    assert token_doc["status"] == "awaiting_confirm"
    assert token_doc["telegram_id"] == 777001

    msg.answer.assert_awaited_once()
    sent_text = msg.answer.await_args.args[0]
    assert "football.idev.wtf" in sent_text
    kb = msg.answer.await_args.kwargs["reply_markup"]
    buttons = kb.inline_keyboard[0]
    assert len(buttons) == 2
    assert buttons[0].callback_data == f"tgauth:ok:{token_doc['_id']}"
    assert buttons[1].callback_data == f"tgauth:no:{token_doc['_id']}"
    for btn in buttons:
        assert len(btn.callback_data.encode("utf-8")) <= 64


@pytest.mark.asyncio
async def test_bot_start_auth_group_rejected():
    from unittest.mock import patch

    from app.bot import handlers

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    tg_user = _make_tg_user(777002)
    msg = _make_bot_message(f"/start auth_{raw_token}", tg_user, chat_id=-10012345, chat_type="supergroup")

    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.start(msg, state=None)

    assert db.auth_tokens.docs[0]["status"] == "pending"
    assert db.auth_tokens.docs[0]["telegram_id"] is None
    msg.reply.assert_awaited_once()
    assert "личных сообщениях" in msg.reply.await_args.args[0]


@pytest.mark.asyncio
async def test_bot_start_auth_blank_or_expired_rejected():
    from unittest.mock import patch

    from app.bot import handlers

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    expired_token = await repo.create_telegram_login_token(-5)
    tg_user = _make_tg_user(777003)

    for payload in ("/start auth_   ", f"/start auth_{expired_token}"):
        msg = _make_bot_message(payload, tg_user, chat_id=777003, chat_type="private")
        with patch("app.bot.handlers.get_db", return_value=db):
            await handlers.start(msg, state=None)
        msg.answer.assert_awaited_once()
        assert "недействительна" in msg.answer.await_args.args[0]


@pytest.mark.asyncio
async def test_bot_tgauth_ok_confirms_and_marks_bot_started():
    from unittest.mock import patch

    from app.bot import handlers
    from tests.test_hybrid_auth_api import make_test_settings

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    token_doc = await repo.begin_telegram_login_confirm(raw_token, 777004)
    tg_user = _make_tg_user(777004, "Ivan", "ivan_tg")
    cb = _make_callback(f"tgauth:ok:{token_doc['_id']}", tg_user)
    settings = make_test_settings()

    with (
        patch("app.bot.handlers.get_db", return_value=db),
        patch("app.bot.handlers.get_settings", return_value=settings),
    ):
        await handlers.handle_telegram_login_callback(cb)

    assert len(db.users.docs) == 1
    user_doc = db.users.docs[0]
    assert user_doc["telegram_id"] == 777004
    assert user_doc["bot_started"] is True

    updated_token = db.auth_tokens.docs[0]
    assert updated_token["status"] == "confirmed"
    assert updated_token["user_id"] == user_doc["_id"]

    cb.message.edit_text.assert_awaited_once()
    assert "✅ Вход подтверждён" in cb.message.edit_text.await_args.args[0]
    assert cb.message.edit_text.await_args.kwargs.get("reply_markup") is None
    cb.answer.assert_awaited_once()


@pytest.mark.asyncio
async def test_bot_tgauth_ok_inactive_user_cancels():
    from unittest.mock import patch

    from app.bot import handlers
    from tests.test_hybrid_auth_api import make_test_settings

    db = make_fake_db()
    await db.users.insert_one(
        {
            "_id": ObjectId(),
            "telegram_id": 777005,
            "first_name": "Blocked",
            "display_name": "Blocked",
            "is_active": False,
        }
    )
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    token_doc = await repo.begin_telegram_login_confirm(raw_token, 777005)
    tg_user = _make_tg_user(777005, "Blocked", "blocked_tg")
    cb = _make_callback(f"tgauth:ok:{token_doc['_id']}", tg_user)

    with (
        patch("app.bot.handlers.get_db", return_value=db),
        patch("app.bot.handlers.get_settings", return_value=make_test_settings()),
    ):
        await handlers.handle_telegram_login_callback(cb)

    assert db.auth_tokens.docs[0]["status"] == "cancelled"
    assert db.auth_tokens.docs[0]["user_id"] is None
    assert "деактивирован" in cb.message.edit_text.await_args.args[0]
    cb.answer.assert_awaited_once()


@pytest.mark.asyncio
async def test_bot_tgauth_no_cancels_and_wrong_user_rejected():
    from unittest.mock import patch

    from app.bot import handlers
    from tests.test_hybrid_auth_api import make_test_settings

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    token_doc = await repo.begin_telegram_login_confirm(raw_token, 777006)
    other_user = _make_tg_user(888999, "Other", "other")
    owner_user = _make_tg_user(777006, "Owner", "owner")

    # Wrong user cannot confirm or cancel
    cb_wrong_ok = _make_callback(f"tgauth:ok:{token_doc['_id']}", other_user)
    cb_wrong_no = _make_callback(f"tgauth:no:{token_doc['_id']}", other_user)
    with (
        patch("app.bot.handlers.get_db", return_value=db),
        patch("app.bot.handlers.get_settings", return_value=make_test_settings()),
    ):
        await handlers.handle_telegram_login_callback(cb_wrong_ok)
        await handlers.handle_telegram_login_callback(cb_wrong_no)

    assert db.auth_tokens.docs[0]["status"] == "awaiting_confirm"
    assert "устарела" in cb_wrong_ok.message.edit_text.await_args.args[0]
    assert "недействителен" in cb_wrong_no.message.edit_text.await_args.args[0]

    # Owner cancels cleanly
    cb_cancel = _make_callback(f"tgauth:no:{token_doc['_id']}", owner_user)
    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.handle_telegram_login_callback(cb_cancel)

    assert db.auth_tokens.docs[0]["status"] == "cancelled"
    assert "отменён" in cb_cancel.message.edit_text.await_args.args[0]
    cb_cancel.answer.assert_awaited_once()


@pytest.mark.asyncio
async def test_bot_tgauth_malformed_and_double_tap_bad_request():
    from unittest.mock import patch

    from aiogram.exceptions import TelegramBadRequest
    from aiogram.methods import EditMessageText

    from app.bot import handlers
    from tests.test_hybrid_auth_api import make_test_settings

    db = make_fake_db()
    tg_user = _make_tg_user(777007)

    for bad_data in ("tgauth:ok:not-an-oid", f"tgauth:evil:{ObjectId()}", "tgauth:onlyone"):
        cb_bad = _make_callback(bad_data, tg_user)
        await handlers.handle_telegram_login_callback(cb_bad)
        cb_bad.answer.assert_awaited_once_with("Некорректный запрос", show_alert=True)

    # Double-tap edit raises TelegramBadRequest("message is not modified")
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    token_doc = await repo.begin_telegram_login_confirm(raw_token, 777007)
    bad_req = TelegramBadRequest(
        method=EditMessageText(chat_id=777007, message_id=1, text="x"),
        message="Bad Request: message is not modified",
    )
    cb_double = _make_callback(f"tgauth:no:{token_doc['_id']}", tg_user, edit_side_effect=bad_req)
    with (
        patch("app.bot.handlers.get_db", return_value=db),
        patch("app.bot.handlers.get_settings", return_value=make_test_settings()),
    ):
        await handlers.handle_telegram_login_callback(cb_double)

    assert db.auth_tokens.docs[0]["status"] == "cancelled"
    cb_double.answer.assert_awaited_once()


@pytest.mark.asyncio
async def test_bot_tgauth_inaccessible_message_does_not_crash():
    from types import SimpleNamespace
    from unittest.mock import AsyncMock, patch

    from app.bot import handlers
    from tests.test_hybrid_auth_api import make_test_settings

    db = make_fake_db()
    repo = AuthTokenRepository(db)
    raw_token = await repo.create_telegram_login_token(300)
    token_doc = await repo.begin_telegram_login_confirm(raw_token, 777008)
    tg_user = _make_tg_user(777008, "OldMsg", "oldmsg")
    cb = SimpleNamespace(
        data=f"tgauth:ok:{token_doc['_id']}",
        from_user=tg_user,
        message=SimpleNamespace(chat=SimpleNamespace(id=777008, type="private"), message_id=1),
        answer=AsyncMock(),
    )

    with (
        patch("app.bot.handlers.get_db", return_value=db),
        patch("app.bot.handlers.get_settings", return_value=make_test_settings()),
    ):
        await handlers.handle_telegram_login_callback(cb)

    assert db.auth_tokens.docs[0]["status"] == "confirmed"
    cb.answer.assert_awaited_once()
