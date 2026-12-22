from datetime import datetime, timezone
from unittest.mock import AsyncMock, MagicMock, patch
from bson import ObjectId
from fastapi import FastAPI
from httpx import AsyncClient, ASGITransport
from pymongo.errors import DuplicateKeyError
import pytest

from app.api.auth import create_access_token, validate_init_data, validate_widget_data
from app.api.routers.admin import _validate_future_datetime, router as admin_router
from app.api.routers.auth import router as auth_router
from app.api.routers.games import router as games_router
from app.config.settings import get_settings
from app.db.mongo import create_indexes
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.services.chat_access import verify_user_can_publish_to_chat
from app.services.render import TELEGRAM_MAX_MESSAGE_LENGTH, format_game_header, format_game_message
from app.utils.dates import format_iso_utc, parse_date_time
from app.utils.location import parse_location_input


def _build_api_app() -> FastAPI:
    app = FastAPI()
    app.include_router(auth_router, prefix="/auth")
    app.include_router(games_router, prefix="/games")
    app.include_router(admin_router, prefix="/admin")
    return app


def _token(uid: ObjectId | str, is_super_admin: bool = False) -> str:
    return create_access_token(
        user_id=str(uid),
        is_super_admin=is_super_admin,
        secret=get_settings().jwt_secret,
    )


def test_validate_auth_rejects_empty_bot_token():
    with pytest.raises(ValueError, match="Bot token"):
        validate_init_data("auth_date=9999999999&hash=abc", "")
    with pytest.raises(ValueError, match="Bot token"):
        validate_widget_data({"id": 1, "auth_date": 9999999999, "hash": "abc"}, "   ")


@pytest.mark.asyncio
async def test_widget_auth_rejects_non_string_hash_without_500():
    app = _build_api_app()
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        res = await client.post("/auth/widget", json={"id": 1, "auth_date": 9999999999, "hash": 123})
        assert res.status_code == 422


@pytest.mark.asyncio
async def test_revoked_admin_jwt_loses_super_admin_immediately(monkeypatch):
    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "500")
    get_settings.cache_clear()
    app = _build_api_app()
    revoked_oid = ObjectId()
    # Token still carries stale is_super_admin=True, while DB doc + ADMIN_TELEGRAM_IDS say False
    stale_admin_token = _token(revoked_oid, is_super_admin=True)
    revoked_user = {
        "_id": revoked_oid,
        "telegram_id": 999,
        "display_name": "User999",
        "is_super_admin": False,
        "is_active": True,
    }

    with patch("app.api.dependencies.get_db", return_value=MagicMock()), \
         patch("app.api.dependencies.UserRepository") as dep_user_cls, \
         patch("app.api.routers.games.get_db", return_value=MagicMock()):
        dep_user_cls.return_value.get_by_id = AsyncMock(return_value=revoked_user)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            me = await client.get("/auth/me", headers={"Authorization": f"Bearer {stale_admin_token}"})
            assert me.status_code == 200
            assert me.json()["is_super_admin"] is False

            all_games = await client.get("/games?scope=all", headers={"Authorization": f"Bearer {stale_admin_token}"})
            assert all_games.status_code == 403


@pytest.mark.asyncio
async def test_private_game_idor_invite_token_and_payment_card_isolation():
    app = _build_api_app()
    gid = str(ObjectId())
    p1_id = ObjectId()
    owner_oid = ObjectId()
    part_oid = ObjectId()
    stranger_oid = ObjectId()
    users_by_id = {
        str(owner_oid): {"_id": owner_oid, "telegram_id": 100, "display_name": "Owner", "is_super_admin": False, "is_active": True},
        str(part_oid): {"_id": part_oid, "telegram_id": 200, "display_name": "Игрок 200", "is_super_admin": False, "is_active": True},
        str(stranger_oid): {"_id": stranger_oid, "telegram_id": 300, "display_name": "Stranger", "is_super_admin": False, "is_active": True},
    }
    private_game = {
        "_id": ObjectId(gid),
        "title": "Secret Match",
        "start_at": datetime(2026, 12, 20, 17, 0, tzinfo=timezone.utc),
        "status": "payment_collection",
        "is_public": False,
        "invite_token": "secret-invite-123",
        "created_by": owner_oid,
        "co_organizers": [],
        "max_players": 15,
        "price": 100,
        "payment_details": {"card_number": "4441 1111 2222 3333", "recipient": "Иван И."},
        "messages": [{"chat_id": -1001, "message_id": 10, "chat_title": "Secret Chat"}],
    }
    participants = [
        {"_id": p1_id, "user_id": part_oid, "display_name": "Игрок 200", "type": "player", "status": "confirmed", "position": 1}
    ]
    payments = [{"participant_id": p1_id, "status": "pending", "amount": 100}]

    class _EmptyCursor:
        def sort(self, *a, **kw):
            return self
        def __aiter__(self):
            return self
        async def __anext__(self):
            raise StopAsyncIteration

    db = MagicMock()
    db.chats.find_one = AsyncMock(return_value=None)
    db.participants.find_one = AsyncMock(return_value=None)
    db.club_memberships.find = MagicMock(side_effect=lambda *a, **kw: _EmptyCursor())
    db.users.find = MagicMock(side_effect=lambda *a, **kw: _EmptyCursor())

    async def _get_user(uid):
        return users_by_id.get(str(uid))

    with patch("app.api.dependencies.get_db", return_value=db), \
         patch("app.api.dependencies.UserRepository") as dep_user_cls, \
         patch("app.api.routers.games.get_db", return_value=db), \
         patch("app.api.routers.games.get_bot", return_value=None), \
         patch("app.api.routers.games.GameRepository") as g_cls, \
         patch("app.api.routers.games.ParticipantRepository") as p_cls, \
         patch("app.api.routers.games.PaymentRepository") as pay_cls:
        dep_user_cls.return_value.get_by_id = AsyncMock(side_effect=_get_user)
        g_cls.return_value.get_by_id = AsyncMock(return_value=private_game)
        p_cls.return_value.list_by_game = AsyncMock(return_value=participants)
        pay_cls.return_value.list_by_game = AsyncMock(return_value=payments)

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Anonymous user blocked (401)
            r_anon = await client.get(f"/games/{gid}")
            assert r_anon.status_code == 401

            # 2. Unrelated authenticated user blocked (403)
            stranger_headers = {"Authorization": f"Bearer {_token(stranger_oid)}"}
            r_stranger = await client.get(f"/games/{gid}", headers=stranger_headers)
            assert r_stranger.status_code == 403

            # 3. Valid invite_token grants read access, but NOT organizer card (stranger is not a participant)
            r_invite = await client.get(f"/games/{gid}?invite=secret-invite-123", headers=stranger_headers)
            assert r_invite.status_code == 200
            d_inv = r_invite.json()
            assert d_inv["payment_details"] == {"card_number": "", "recipient": ""}
            assert d_inv["linked_chats"] == []
            assert "invite_token" not in d_inv

            # 4. Participant sees game and payment card
            part_headers = {"Authorization": f"Bearer {_token(part_oid)}"}
            r_part = await client.get(f"/games/{gid}", headers=part_headers)
            assert r_part.status_code == 200
            assert r_part.json()["payment_details"]["card_number"] == "4441 1111 2222 3333"

            # 5. Public game hides payment card & masks participant user_id from anonymous visitors
            public_game = {**private_game, "is_public": True}
            g_cls.return_value.get_by_id = AsyncMock(return_value=public_game)
            r_pub_anon = await client.get(f"/games/{gid}")
            assert r_pub_anon.status_code == 200
            d_pub = r_pub_anon.json()
            assert d_pub["payment_details"] == {"card_number": "", "recipient": ""}
            assert d_pub["linked_chats"] == []
            assert d_pub["participants"][0]["user_id"] is None
            assert d_pub["participants"][0]["is_masked"] is True
            assert d_pub["start_at"].endswith("Z")


def test_timezone_rendering_and_dst_validation():
    # Naive UTC 17:00 in Nov (UTC+2) must render as 19:00 Europe/Kyiv, never 17:00
    game = {
        "_id": ObjectId(),
        "title": "Вечерний матч",
        "start_at": datetime(2026, 11, 6, 17, 0),  # naive UTC as returned by legacy DB
        "status": "registration_open",
        "max_players": 15,
        "hourly_rate": 600,
        "duration_minutes": 90,
    }
    header = format_game_header(game, 5)
    assert "<b>19:00</b>" in header
    assert format_iso_utc(game["start_at"]) == "2026-11-06T17:00:00Z"

    # Nonexistent spring-forward DST time in Europe/Kyiv rejected
    with pytest.raises(ValueError, match="DST"):
        parse_date_time("2026-03-29", "03:30", "Europe/Kyiv")

    # Malformed HH:MM rejected
    with pytest.raises(ValueError):
        parse_date_time("2026-11-06", "9:5", "Europe/Kyiv")

    # Naive future datetime normalized to UTC
    naive_future = datetime(2099, 11, 6, 19, 0)
    normalized = _validate_future_datetime(naive_future)
    assert normalized is not None
    assert normalized.tzinfo == timezone.utc
    assert normalized.hour == 17


def test_location_rejects_nan_inf_and_supports_commas_in_address():
    assert parse_location_input("Arena, Addr, nan, inf") is None
    assert parse_location_input("nan, 30.5") is None
    assert parse_location_input("Arena, 95.0, 30.5") is None
    assert parse_location_input("Arena, 50.45, 200.0") is None

    parsed = parse_location_input("Арена Чемпион, Київ, вул. Полева 5, 50.4501, 30.5234")
    assert parsed == {
        "title": "Арена Чемпион",
        "address": "Київ, вул. Полева 5",
        "latitude": 50.4501,
        "longitude": 30.5234,
    }


def test_render_message_respects_telegram_4096_limit():
    game = {
        "_id": ObjectId(),
        "title": "Матч",
        "start_at": datetime(2026, 11, 6, 17, 0, tzinfo=timezone.utc),
        "status": "finished",
        "max_players": 15,
        "finish_note": "A" * 5000,
    }
    participants = [
        {"_id": ObjectId(), "display_name": f"Игрок {i}", "type": "player", "status": "confirmed"}
        for i in range(40)
    ]
    msg = format_game_message(game, participants)
    assert len(msg) <= TELEGRAM_MAX_MESSAGE_LENGTH


@pytest.mark.asyncio
async def test_muted_restricted_member_cannot_publish(monkeypatch):
    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900")
    get_settings.cache_clear()
    db = MagicMock()
    db.chats.find_one = AsyncMock(return_value={"chat_id": -1001, "is_active": True})
    bot = MagicMock()
    bot.get_chat_member = AsyncMock(
        return_value=MagicMock(status="restricted", is_member=True, can_send_messages=False)
    )
    allowed = await verify_user_can_publish_to_chat(
        bot,
        db,
        {"_id": ObjectId(), "telegram_id": 100, "is_active": True},
        -1001,
    )
    assert allowed is False
    bot.get_chat_member.assert_awaited_once_with(-1001, 100)


@pytest.mark.asyncio
async def test_join_player_handles_concurrent_duplicate_key():
    gid = ObjectId()
    db = MagicMock()
    db.participants.count_documents = AsyncMock(return_value=1)
    db.participants.find_one = AsyncMock(
        side_effect=[None, {"_id": ObjectId(), "game_id": gid, "telegram_id": 111, "status": "confirmed", "position": 2}]
    )
    db.games.find_one = AsyncMock(return_value=None)
    db.games.find_one_and_update = AsyncMock(return_value={"_id": gid, "last_position": 2})
    db.participants.insert_one = AsyncMock(side_effect=DuplicateKeyError("E11000"))
    db.participants.update_one = AsyncMock()

    class _EmptyCursor:
        def sort(self, *a, **kw):
            return self
        def __aiter__(self):
            return self
        async def __anext__(self):
            raise StopAsyncIteration

    db.participants.find = MagicMock(return_value=_EmptyCursor())

    repo = ParticipantRepository(db)
    user_doc = {"_id": ObjectId(), "display_name": "Ivan", "telegram_id": 111}
    res = await repo.join_player({"_id": gid, "max_players": 15}, user_doc)
    assert res["status"] == "confirmed"
    db.participants.update_one.assert_awaited_once()


@pytest.mark.asyncio
async def test_normalize_roster_respects_manual_reserve_and_guards_status():
    gid = ObjectId()
    p1, p2 = ObjectId(), ObjectId()

    class _Cursor:
        def __init__(self, docs):
            self._docs = docs
        def sort(self, *a, **kw):
            return self
        def __aiter__(self):
            self._it = iter(self._docs)
            return self
        async def __anext__(self):
            try:
                return next(self._it)
            except StopIteration:
                raise StopAsyncIteration

    # Only 2 players for max_players=15, but p2 has manual_reserve=True -> p2 must stay reserve!
    docs = [
        {"_id": p1, "status": "reserve", "position": 1, "manual_reserve": False},
        {"_id": p2, "status": "confirmed", "position": 2, "manual_reserve": True},
    ]
    db = MagicMock()
    db.games.find_one = AsyncMock(return_value=None)
    db.participants.find = MagicMock(return_value=_Cursor(docs))
    db.participants.bulk_write = AsyncMock()

    repo = ParticipantRepository(db)
    await repo.normalize_roster(str(gid), 15)

    ops = db.participants.bulk_write.call_args[0][0]
    assert len(ops) == 2
    assert ops[0]._filter == {"_id": p1, "status": {"$in": ["confirmed", "reserve"]}}
    assert ops[0]._doc["$set"]["status"] == "confirmed"
    assert ops[1]._filter == {"_id": p2, "status": {"$in": ["confirmed", "reserve"]}}
    assert ops[1]._doc["$set"]["status"] == "reserve"


@pytest.mark.asyncio
async def test_close_friends_suppresses_scheduler_reopen():
    gid = ObjectId()
    db = MagicMock()
    db.games.find_one = AsyncMock(return_value={"_id": gid, "status": "friends_allowed"})
    db.games.update_one = AsyncMock(return_value=MagicMock(matched_count=1))

    repo = GameRepository(db)
    await repo.close_friends(str(gid))
    update_doc = db.games.update_one.call_args[0][1]["$set"]
    assert update_doc["friends_allowed"] is False
    assert update_doc["friends_auto_open_suppressed"] is True

    class _Empty:
        def __aiter__(self):
            return self
        async def __anext__(self):
            raise StopAsyncIteration

    db.games.find = MagicMock(return_value=_Empty())
    await repo.games_to_open_friends()
    find_filter = db.games.find.call_args[0][0]
    assert find_filter["friends_auto_open_suppressed"] == {"$ne": True}


@pytest.mark.asyncio
async def test_state_machine_blocks_resurrecting_closed_game_and_all_excluded_payment():
    app = _build_api_app()
    gid = str(ObjectId())
    admin_oid = ObjectId()
    admin_doc = {"_id": admin_oid, "telegram_id": 999, "display_name": "Admin", "is_super_admin": True, "is_active": True}
    admin_headers = {"Authorization": f"Bearer {_token(admin_oid, is_super_admin=True)}"}

    with patch("app.api.dependencies.get_db", return_value=MagicMock()), \
         patch("app.api.dependencies.UserRepository") as dep_user_cls, \
         patch("app.api.dependencies.GameRepository") as dep_game_cls, \
         patch("app.api.routers.admin.get_db", return_value=MagicMock()), \
         patch("app.api.routers.admin.GameRepository") as g_cls, \
         patch("app.api.routers.admin.ParticipantRepository") as p_cls:
        dep_user_cls.return_value.get_by_id = AsyncMock(return_value=admin_doc)
        closed_game = {"_id": ObjectId(gid), "status": "closed"}
        dep_game_cls.return_value.get = AsyncMock(return_value=closed_game)
        g_cls.return_value.get = AsyncMock(return_value=closed_game)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res_start = await client.post(f"/admin/games/{gid}/start", headers=admin_headers)
            assert res_start.status_code == 400

        # All-excluded payment start returns 400 instead of corrupting payment state
        p1 = ObjectId()
        finished_game = {"_id": ObjectId(gid), "status": "finished", "hourly_rate": 600}
        dep_game_cls.return_value.get = AsyncMock(return_value=finished_game)
        g_cls.return_value.get = AsyncMock(return_value=finished_game)
        p_cls.return_value.list_by_game = AsyncMock(return_value=[{"_id": p1, "status": "confirmed"}])
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res_pay = await client.post(
                f"/admin/games/{gid}/payment/start",
                json={"duration_minutes": 90, "excluded_participant_ids": [str(p1)]},
                headers=admin_headers,
            )
            assert res_pay.status_code == 400


@pytest.mark.asyncio
async def test_create_indexes_adds_all_audit_indexes():
    db = MagicMock()
    for coll in ("users", "auth_tokens", "clubs", "club_memberships", "club_invites", "chats", "games", "participants", "payments", "media",
                 "football_deliveries", "finance_spaces", "football_training", "venues", "club_teams", "club_seasons", "club_series", "calls", "contacts", "reports"):
        getattr(db, coll).create_index = AsyncMock()
    await create_indexes(db)

    chat_indexes = [c.args[0] for c in db.chats.create_index.await_args_list]
    game_indexes = [c.args[0] for c in db.games.create_index.await_args_list]
    part_indexes = [c.args[0] for c in db.participants.create_index.await_args_list]

    assert "added_by" in chat_indexes
    assert [("status", 1), ("start_at", 1)] in game_indexes
    assert [("status", 1), ("friends_allowed", 1), ("friends_allowed_after", 1)] in game_indexes
    assert [("user_id", 1), ("type", 1), ("status", 1)] in part_indexes


@pytest.mark.asyncio
async def test_bot_private_pending_friend_handler_registered_after_admin_card_input():
    from app.bot.handlers import router, admin_card_input, private_pending_friend_name

    callbacks = [h.callback for h in router.message.handlers]
    assert callbacks.index(admin_card_input) < callbacks.index(private_pending_friend_name)
