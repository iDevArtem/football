import asyncio
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.methods import EditMessageText, SendMessage
from bson import ObjectId
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.auth import create_access_token
from app.api.routers.clubs import router as clubs_router
from app.api.sync import drain_background_tasks
from app.bot import handlers
from app.bot.bot_instance import set_bot
from app.config.settings import get_settings
from app.repositories.auth_tokens import AuthTokenRepository
from app.repositories.chats import ChatRepository
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.repositories.users import UserRepository
from app.services.dm_notifications import (
    MiniAppLink,
    broadcast_club_game_cards,
    notify_user_dm,
    update_dm_game_cards,
)
from app.services.render import format_game_message
from tests.test_canonical_games_and_access import InMemoryCollection


class _FakeDB:
    def __init__(self):
        self.users = InMemoryCollection(unique_fields=("email", "google_id", "telegram_id"))
        self.auth_tokens = InMemoryCollection(unique_fields=("token_hash",))
        self.clubs = InMemoryCollection(unique_fields=("slug",))
        self.club_memberships = InMemoryCollection(unique_fields=(("club_id", "user_id"),))
        self.chats = InMemoryCollection(unique_fields=("chat_id",))
        self.games = InMemoryCollection()
        self.participants = InMemoryCollection()
        self.payments = InMemoryCollection()
        self.settings = InMemoryCollection(unique_fields=("_id",))

    async def _attach_aggregate(self):
        pass


class _PaymentsCollection(InMemoryCollection):
    def __init__(self, participants_col: InMemoryCollection):
        super().__init__()
        self._participants = participants_col

    async def aggregate(self, pipeline: list[dict]):
        match_game_id = pipeline[0]["$match"]["game_id"]
        results = []
        for pay in self.docs:
            if pay.get("game_id") != match_game_id:
                continue
            part = next(
                (p for p in self._participants.docs if p["_id"] == pay.get("participant_id")),
                None,
            )
            if part and part.get("status") in ("confirmed", "reserve"):
                enriched = dict(pay)
                enriched["participant"] = dict(part)
                results.append(enriched)
        results.sort(key=lambda d: (d["participant"].get("position", 0), str(d["participant"]["_id"])))

        class _AsyncIter:
            def __init__(self, items):
                self._items = items
                self._i = 0

            def __aiter__(self):
                return self

            async def __anext__(self):
                if self._i >= len(self._items):
                    raise StopAsyncIteration
                item = self._items[self._i]
                self._i += 1
                return item

        return _AsyncIter(results)


def _make_db() -> _FakeDB:
    db = _FakeDB()
    db.payments = _PaymentsCollection(db.participants)
    return db


def _make_tg_user(
    tg_id: int,
    first_name: str = "Player",
    last_name: str | None = None,
    username: str | None = None,
):
    full_name = " ".join(p for p in (first_name, last_name) if p)
    return SimpleNamespace(
        id=tg_id,
        first_name=first_name,
        last_name=last_name,
        username=username,
        full_name=full_name,
    )


def _make_message(
    *,
    text: str,
    tg_user,
    chat_id: int,
    chat_type: str = "private",
    chat_title: str | None = None,
    bot=None,
):
    msg = MagicMock()
    msg.text = text
    msg.from_user = tg_user
    msg.chat = SimpleNamespace(id=chat_id, type=chat_type, title=chat_title)
    msg.bot = bot or MagicMock()
    msg.answer = AsyncMock(
        return_value=SimpleNamespace(message_id=9001, chat=msg.chat, delete=AsyncMock())
    )
    msg.reply = AsyncMock(
        return_value=SimpleNamespace(message_id=9002, chat=msg.chat, delete=AsyncMock())
    )
    msg.delete = AsyncMock()
    return msg


def _make_callback(
    *,
    data: str,
    tg_user,
    chat_id: int = -100500,
    chat_type: str = "supergroup",
    message_id: int = 555,
    bot=None,
):
    cb = MagicMock()
    cb.data = data
    cb.from_user = tg_user
    cb.inline_message_id = None
    cb.bot = bot or MagicMock()
    cb.answer = AsyncMock()
    cb.message = MagicMock()
    cb.message.chat = SimpleNamespace(id=chat_id, type=chat_type)
    cb.message.message_id = message_id
    cb.message.edit_text = AsyncMock()
    cb.message.edit_reply_markup = AsyncMock()
    cb.message.delete = AsyncMock()
    return cb


@pytest.mark.asyncio
async def test_broadcast_club_game_cards_sends_to_bot_started_members_outside_groups():
    db = _make_db()
    user_repo = UserRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    game_repo = GameRepository(db)

    user_a = await user_repo.upsert_from_telegram(
        _make_tg_user(1001, "Alice", username="alice_tg"), mark_bot_started=True
    )
    user_b = await user_repo.upsert_from_telegram(
        _make_tg_user(1002, "Bob"), mark_bot_started=False
    )
    user_c = await user_repo.upsert_from_telegram(
        _make_tg_user(1003, "Charlie"), mark_bot_started=True
    )
    await user_repo.update_profile(user_c["_id"], {"notify_dm_games": False})
    user_d = await user_repo.create_email_user("web@example.com", "hash", "Web Only")

    club = await club_repo.create_club(name="FC Kyiv", created_by=user_a["_id"])
    await mem_repo.create_membership(club["_id"], user_a["_id"], roles=["owner", "player"], status="active", joined_via="creator")
    await mem_repo.create_membership(club["_id"], user_b["_id"], roles=["player"], status="active", joined_via="invite")
    await mem_repo.create_membership(club["_id"], user_c["_id"], roles=["player"], status="active", joined_via="invite")
    await mem_repo.create_membership(club["_id"], user_d["_id"], roles=["player"], status="active", joined_via="invite")

    game = await game_repo.create_game(
        title="Club Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=2),
        created_by=user_a["_id"],
        club_id=club["_id"],
    )

    bot = MagicMock()
    bot.send_message = AsyncMock(return_value=SimpleNamespace(message_id=777))

    result = await broadcast_club_game_cards(bot, db, game)

    assert result["sent"] == 1
    assert bot.send_message.await_count == 1
    call_kwargs = bot.send_message.await_args.kwargs
    assert call_kwargs["chat_id"] == 1001
    assert call_kwargs["reply_markup"] is not None
    assert "Club Match" in call_kwargs["text"]

    fresh_game = await game_repo.get(str(game["_id"]))
    dm_messages = fresh_game.get("dm_messages") or []
    assert len(dm_messages) == 1
    assert dm_messages[0]["user_id"] == user_a["_id"]
    assert dm_messages[0]["telegram_id"] == 1001
    assert dm_messages[0]["message_id"] == 777

    # Idempotency: second broadcast must skip user_a and send 0 duplicate cards
    result2 = await broadcast_club_game_cards(bot, db, fresh_game)
    assert result2["sent"] == 0
    assert bot.send_message.await_count == 1


@pytest.mark.asyncio
async def test_dm_broadcast_and_update_handles_blocked_bot_without_aborting():
    db = _make_db()
    user_repo = UserRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    game_repo = GameRepository(db)

    u1 = await user_repo.upsert_from_telegram(_make_tg_user(2001, "Blocked"), mark_bot_started=True)
    u2 = await user_repo.upsert_from_telegram(_make_tg_user(2002, "Active"), mark_bot_started=True)

    club = await club_repo.create_club(name="FC Lviv", created_by=u1["_id"])
    await mem_repo.create_membership(club["_id"], u1["_id"], roles=["owner"], status="active", joined_via="creator")
    await mem_repo.create_membership(club["_id"], u2["_id"], roles=["player"], status="active", joined_via="invite")

    game = await game_repo.create_game(
        title="Rain Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=u1["_id"],
        club_id=club["_id"],
    )

    bot = MagicMock()

    async def _send_side_effect(*, chat_id, **kwargs):
        if chat_id == 2001:
            raise TelegramForbiddenError(
                method=SendMessage(chat_id=chat_id, text="x"),
                message="Forbidden: bot was blocked by the user",
            )
        return SimpleNamespace(message_id=888)

    bot.send_message = AsyncMock(side_effect=_send_side_effect)

    res = await broadcast_club_game_cards(bot, db, game)
    assert res["sent"] == 1
    assert res["failed"] == 1

    refreshed_u1 = await user_repo.get_by_id(u1["_id"])
    refreshed_u2 = await user_repo.get_by_id(u2["_id"])
    assert refreshed_u1["bot_started"] is False
    assert refreshed_u2["bot_started"] is True

    fresh_game = await game_repo.get(str(game["_id"]))
    assert len(fresh_game["dm_messages"]) == 1
    assert fresh_game["dm_messages"][0]["user_id"] == u2["_id"]

    # Now simulate both u1 and u2 having dm_messages, and u1 blocks bot before update
    await user_repo.set_bot_started(u1["_id"], True)
    await game_repo.add_dm_message(str(game["_id"]), u1["_id"], 2001, 881)
    fresh_game = await game_repo.get(str(game["_id"]))
    assert len(fresh_game["dm_messages"]) == 2

    edited_chats: list[int] = []

    async def _edit_side_effect(*, chat_id, message_id, **kwargs):
        if chat_id == 2001:
            raise TelegramForbiddenError(
                method=EditMessageText(chat_id=chat_id, message_id=message_id, text="x"),
                message="Forbidden: bot was blocked by the user",
            )
        edited_chats.append(chat_id)
        return True

    bot.edit_message_text = AsyncMock(side_effect=_edit_side_effect)

    await update_dm_game_cards(bot, db, fresh_game, "Updated card text", None)

    assert edited_chats == [2002]
    assert (await user_repo.get_by_id(u1["_id"]))["bot_started"] is False
    after_update = await game_repo.get(str(game["_id"]))
    assert [m["user_id"] for m in after_update["dm_messages"]] == [u2["_id"]]


@pytest.mark.asyncio
async def test_dm_broadcast_retries_once_on_retry_after():
    db = _make_db()
    user_repo = UserRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    game_repo = GameRepository(db)

    u1 = await user_repo.upsert_from_telegram(_make_tg_user(3001, "Flood"), mark_bot_started=True)
    club = await club_repo.create_club(name="FC Retry", created_by=u1["_id"])
    await mem_repo.create_membership(club["_id"], u1["_id"], roles=["owner"], status="active", joined_via="creator")

    game = await game_repo.create_game(
        title="Retry Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=u1["_id"],
        club_id=club["_id"],
    )

    attempts = 0

    async def _flaky_send(*, chat_id, **kwargs):
        nonlocal attempts
        attempts += 1
        if attempts == 1:
            raise TelegramRetryAfter(
                method=SendMessage(chat_id=chat_id, text="x"),
                message="Too Many Requests",
                retry_after=0,
            )
        return SimpleNamespace(message_id=999)

    bot = MagicMock()
    bot.send_message = AsyncMock(side_effect=_flaky_send)

    res = await broadcast_club_game_cards(bot, db, game)
    assert attempts == 2
    assert res["sent"] == 1
    assert res["failed"] == 0

    fresh_game = await game_repo.get(str(game["_id"]))
    assert len(fresh_game["dm_messages"]) == 1
    assert fresh_game["dm_messages"][0]["message_id"] == 999


@pytest.mark.asyncio
async def test_bot_start_link_token_binds_telegram_and_sets_bot_started():
    db = _make_db()
    user_repo = UserRepository(db)
    token_repo = AuthTokenRepository(db)

    web_user = await user_repo.create_email_user("player@web.dev", "hashed_pw", "Web Player")
    raw_token = await token_repo.create_token(web_user["_id"], "telegram_link", ttl_seconds=600)

    tg_user = _make_tg_user(4001, "Web", username="web_tg")
    msg1 = _make_message(text=f"/start link_{raw_token}", tg_user=tg_user, chat_id=4001)

    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.start(msg1, state=None)

    linked = await user_repo.get_by_id(web_user["_id"])
    assert linked["telegram_id"] == 4001
    assert linked["telegram_username"] == "web_tg"
    assert linked["bot_started"] is True
    assert "✅" in msg1.answer.await_args.args[0]

    # Token is consumed: reusing same token fails gracefully
    msg_reuse = _make_message(text=f"/start link_{raw_token}", tg_user=tg_user, chat_id=4001)
    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.start(msg_reuse, state=None)
    assert "❌" in msg_reuse.answer.await_args.args[0]

    # Another web user trying to link the same already-occupied telegram_id gets conflict message
    other_web_user = await user_repo.create_email_user("other@web.dev", "hashed_pw", "Other Web")
    token2 = await token_repo.create_token(other_web_user["_id"], "telegram_link", ttl_seconds=600)
    msg_conflict = _make_message(text=f"/start link_{token2}", tg_user=tg_user, chat_id=4001)
    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.start(msg_conflict, state=None)

    conflict_reply = msg_conflict.answer.await_args.args[0]
    assert "❌" in conflict_reply
    assert "другому" in conflict_reply.lower() or "привязан" in conflict_reply.lower()
    assert (await user_repo.get_by_id(other_web_user["_id"]))["telegram_id"] is None


@pytest.mark.asyncio
async def test_bot_new_game_in_linked_chat_inherits_club_id_and_uses_user_id():
    db = _make_db()
    user_repo = UserRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    chat_repo = ChatRepository(db)
    game_repo = GameRepository(db)

    creator_tg = _make_tg_user(5001, "Organizer", username="org_tg")
    member_tg = _make_tg_user(5002, "ClubMember", username="member_tg")

    creator_db = await user_repo.upsert_from_telegram(creator_tg, mark_bot_started=True)
    member_db = await user_repo.upsert_from_telegram(member_tg, mark_bot_started=True)

    club = await club_repo.create_club(name="FC Linked", created_by=creator_db["_id"])
    await mem_repo.create_membership(club["_id"], creator_db["_id"], roles=["owner", "player"], status="active", joined_via="creator")
    await mem_repo.create_membership(club["_id"], member_db["_id"], roles=["player"], status="active", joined_via="invite")

    group_chat_id = -100777888
    await chat_repo.upsert_chat(group_chat_id, "FC Linked Chat", "supergroup", added_by=creator_db["_id"])
    await chat_repo.link_to_club(group_chat_id, club["_id"])

    future_dt = (datetime.now(timezone.utc) + timedelta(days=5)).strftime("%Y-%m-%d 19:00")
    bot = MagicMock()
    sent_dm_targets: list[int] = []

    async def _bot_send(*, chat_id, **kwargs):
        sent_dm_targets.append(chat_id)
        return SimpleNamespace(message_id=3000 + len(sent_dm_targets))

    bot.send_message = AsyncMock(side_effect=_bot_send)

    msg = _make_message(
        text=f"/new_game {future_dt}",
        tg_user=creator_tg,
        chat_id=group_chat_id,
        chat_type="supergroup",
        chat_title="FC Linked Chat",
        bot=bot,
    )

    set_bot(bot)
    try:
        with patch("app.bot.handlers.get_db", return_value=db), patch("app.api.sync.get_db", return_value=db):
            await handlers.new_game(msg)
            await drain_background_tasks(timeout=5.0)
    finally:
        set_bot(None)

    assert len(db.games.docs) == 1
    created_game = db.games.docs[0]
    assert created_game["club_id"] == club["_id"]
    assert created_game["created_by"] == creator_db["_id"]
    assert isinstance(created_game["created_by"], ObjectId)

    # Both bot-started club members received DM cards via trigger_dm_broadcast
    assert set(sent_dm_targets) == {5001, 5002}
    fresh_game = await game_repo.get(str(created_game["_id"]))
    assert {m["user_id"] for m in fresh_game["dm_messages"]} == {creator_db["_id"], member_db["_id"]}


@pytest.mark.asyncio
async def test_bot_join_decline_friend_payment_uses_canonical_user_id():
    db = _make_db()
    user_repo = UserRepository(db)
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)

    org_tg = _make_tg_user(6001, "Org")
    player_tg = _make_tg_user(6002, "Ivan", "Petrov", username="ivan_p")
    org_db = await user_repo.upsert_from_telegram(org_tg, mark_bot_started=True)

    game = await game_repo.create_game(
        title="Sunday Ball",
        start_at=datetime.now(timezone.utc) + timedelta(days=2),
        created_by=org_db["_id"],
        friends_open_after_hours=0,
    )
    game_id = str(game["_id"])
    await game_repo.open_friends(game_id)

    bot = MagicMock()
    bot.send_message = AsyncMock(return_value=SimpleNamespace(message_id=401, chat=SimpleNamespace(id=6002)))
    bot.edit_message_text = AsyncMock()
    bot.delete_message = AsyncMock()

    state = MagicMock()
    state.set_state = AsyncMock()
    state.update_data = AsyncMock()
    state.clear = AsyncMock()

    with patch("app.bot.handlers.get_db", return_value=db), \
         patch("app.services.activity_notifications.get_db", return_value=db), \
         patch("app.bot.handlers.temporary_reply", new_callable=AsyncMock):
        # 1. Join via callback
        cb_join = _make_callback(data=f"game:{game_id}:join", tg_user=player_tg, bot=bot)
        await handlers.game_callback(cb_join, state)

        player_db = await user_repo.get_by_telegram_id(6002)
        assert player_db is not None
        part = await part_repo.get_player(game_id, player_db["_id"])
        assert part is not None
        assert part["user_id"] == player_db["_id"]
        assert part["status"] == "confirmed"

        # 2. Add friend via private text flow
        msg_friend = _make_message(text="Friend Oleg", tg_user=player_tg, chat_id=6002, bot=bot)
        await handlers.process_friend_name(msg_friend, state, {"game_id": game_id})

        friends = await part_repo.list_friends_by_user(game_id, player_db["_id"])
        assert len(friends) == 1
        assert friends[0]["added_by_user_id"] == player_db["_id"]
        assert friends[0]["display_name"] == "Friend Oleg"

        # 3. Decline via callback
        cb_decline = _make_callback(data=f"game:{game_id}:decline", tg_user=player_tg, bot=bot)
        await handlers.game_callback(cb_decline, state)

        declined_part = await part_repo.get_player(game_id, player_db["_id"])
        assert declined_part["status"] == "declined"

        # 4. Re-join and test payment callback via canonical user_id
        cb_rejoin = _make_callback(data=f"game:{game_id}:join", tg_user=player_tg, bot=bot)
        await handlers.game_callback(cb_rejoin, state)

        await game_repo.finish_game(game_id)
        await pay_repo.ensure_for_game(game_id, 100, updated_by_user_id=org_db["_id"])
        await db.games.update_one(
            {"_id": game["_id"]},
            {"$set": {"status": "payment_collection", "price": 100}},
        )

        cb_pay = _make_callback(data=f"pay:{game_id}:card", tg_user=player_tg, bot=bot)
        await handlers.payment_callback(cb_pay)

        payments = await pay_repo.list_by_game(game_id)
        player_payment = next(p for p in payments if p["participant"].get("user_id") == player_db["_id"])
        assert player_payment["status"] == "paid"
        assert player_payment["payment_method"] == "card"
        assert player_payment["updated_by_user_id"] == player_db["_id"]

        # 5. Friend payment callback via canonical user_id
        friend_pid = str(friends[0]["_id"])
        cb_fpay = _make_callback(data=f"pf:{friend_pid}:h", tg_user=player_tg, chat_id=6002, chat_type="private", bot=bot)
        await handlers.friend_payment_callback(cb_fpay)

        payments_after = await pay_repo.list_by_game(game_id)
        friend_payment = next(p for p in payments_after if str(p["participant_id"]) == friend_pid)
        assert friend_payment["status"] == "paid"
        assert friend_payment["payment_method"] == "cash"
        assert friend_payment["updated_by_user_id"] == player_db["_id"]


@pytest.mark.asyncio
async def test_private_notification_opens_main_app_or_direct_web_app(monkeypatch):
    monkeypatch.setenv("WEBAPP_URL", "https://football.test/")
    db = _make_db()
    user = await UserRepository(db).upsert_from_telegram(_make_tg_user(7002, "Ok"), mark_bot_started=True)
    bot = AsyncMock()
    bot.me.return_value = SimpleNamespace(username="test_bot", has_main_web_app=True)
    link = MiniAppLink("Открыть", "community", "/cabinet/community")
    assert await notify_user_dm(bot, db, user["_id"], "События.", link=link)
    msg = bot.send_message.await_args.kwargs
    assert msg["text"] == 'События. <a href="https://t.me/test_bot?startapp=community">Открыть</a>'
    assert msg["reply_markup"] is None and msg["link_preview_options"].is_disabled

    bot.me.return_value.has_main_web_app = None
    assert await notify_user_dm(bot, db, user["_id"], "События.", link=link)
    msg = bot.send_message.await_args.kwargs
    assert msg["text"] == "События."
    button = msg["reply_markup"].inline_keyboard[0][0]
    assert button.text == "Открыть" and button.web_app.url == "https://football.test/cabinet/community"


@pytest.mark.asyncio
async def test_notify_user_dm_checks_bot_started_and_handles_forbidden():
    db = _make_db()
    user_repo = UserRepository(db)

    u_web = await user_repo.create_email_user("onlyweb@test.com", "pw", "Web Only")
    u_not_started = await user_repo.upsert_from_telegram(_make_tg_user(7001, "NoStart"), mark_bot_started=False)
    u_ok = await user_repo.upsert_from_telegram(_make_tg_user(7002, "Ok"), mark_bot_started=True)

    bot = MagicMock()
    bot.send_message = AsyncMock(return_value=SimpleNamespace(message_id=123))

    assert await notify_user_dm(bot, db, u_web["_id"], "Hello") is False
    assert await notify_user_dm(bot, db, u_not_started["_id"], "Hello") is False
    assert bot.send_message.await_count == 0

    assert await notify_user_dm(bot, db, u_ok["_id"], "Approved!") is True
    assert bot.send_message.await_count == 1

    # Forbidden flips bot_started=False
    bot.send_message = AsyncMock(
        side_effect=TelegramForbiddenError(
            method=SendMessage(chat_id=7002, text="x"),
            message="Forbidden: bot was blocked",
        )
    )
    assert await notify_user_dm(bot, db, u_ok["_id"], "Again") is False
    assert (await user_repo.get_by_id(u_ok["_id"]))["bot_started"] is False


def test_render_works_for_web_only_and_telegram_players():
    game = {
        "_id": ObjectId(),
        "title": "Mixed Roster",
        "start_at": datetime.now(timezone.utc) + timedelta(days=1),
        "status": "registration_open",
        "max_players": 15,
    }
    participants = [
        {"_id": ObjectId(), "user_id": ObjectId(), "type": "player", "status": "confirmed", "display_name": "Web Player"},
        {"_id": ObjectId(), "user_id": ObjectId(), "type": "player", "status": "confirmed", "display_name": "TG Player", "telegram_username": "tg_user"},
    ]
    text = format_game_message(game, participants)
    assert "Web Player" in text
    assert "TG Player" in text
    assert "https://t.me/tg_user" in text


@pytest.mark.asyncio
async def test_update_game_message_updates_dm_cards_and_prunes_missing_messages():
    db = _make_db()
    user_repo = UserRepository(db)
    game_repo = GameRepository(db)

    u1 = await user_repo.upsert_from_telegram(_make_tg_user(8001, "MissingMsg"), mark_bot_started=True)
    u2 = await user_repo.upsert_from_telegram(_make_tg_user(8002, "NotModified"), mark_bot_started=True)
    u3 = await user_repo.upsert_from_telegram(_make_tg_user(8003, "Healthy"), mark_bot_started=True)

    game = await game_repo.create_game(
        title="DM Live Sync",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=u1["_id"],
    )
    gid = str(game["_id"])
    await game_repo.add_dm_message(gid, u1["_id"], 8001, 101)
    await game_repo.add_dm_message(gid, u2["_id"], 8002, 102)
    await game_repo.add_dm_message(gid, u3["_id"], 8003, 103)
    fresh = await game_repo.get(gid)

    bot = MagicMock()
    edited: list[tuple[int, int]] = []

    async def _edit(*, chat_id, message_id, **kwargs):
        if chat_id == 8001:
            raise TelegramBadRequest(
                method=EditMessageText(chat_id=chat_id, message_id=message_id, text="x"),
                message="Bad Request: message to edit not found",
            )
        if chat_id == 8002:
            raise TelegramBadRequest(
                method=EditMessageText(chat_id=chat_id, message_id=message_id, text="x"),
                message="Bad Request: message is not modified",
            )
        edited.append((chat_id, message_id))
        return True

    bot.edit_message_text = AsyncMock(side_effect=_edit)

    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.update_game_message(bot, fresh)

    assert edited == [(8003, 103)]
    after = await game_repo.get(gid)
    # u1 pruned (not found), u2 kept (not modified), u3 kept (edited)
    assert {m["user_id"] for m in after["dm_messages"]} == {u2["_id"], u3["_id"]}


@pytest.mark.asyncio
async def test_bot_new_game_in_linked_chat_rejects_unauthorized_member_and_outsider():
    db = _make_db()
    user_repo = UserRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    chat_repo = ChatRepository(db)

    owner_tg = _make_tg_user(9101, "Owner")
    player_tg = _make_tg_user(9102, "RegularPlayer")
    outsider_tg = _make_tg_user(9103, "Outsider")
    manager_tg = _make_tg_user(9104, "Manager")

    owner_db = await user_repo.upsert_from_telegram(owner_tg, mark_bot_started=True)
    player_db = await user_repo.upsert_from_telegram(player_tg, mark_bot_started=True)
    await user_repo.upsert_from_telegram(outsider_tg, mark_bot_started=True)
    manager_db = await user_repo.upsert_from_telegram(manager_tg, mark_bot_started=True)

    club = await club_repo.create_club(name="FC Guarded", created_by=owner_db["_id"])
    await mem_repo.create_membership(club["_id"], owner_db["_id"], roles=["owner", "player"], status="active", joined_via="creator")
    await mem_repo.create_membership(club["_id"], player_db["_id"], roles=["player"], status="active", joined_via="invite")
    await mem_repo.create_membership(club["_id"], manager_db["_id"], roles=["manager", "player"], status="active", joined_via="invite")

    group_chat_id = -100910001
    await chat_repo.upsert_chat(group_chat_id, "FC Guarded Chat", "supergroup", added_by=owner_db["_id"])
    await chat_repo.link_to_club(group_chat_id, club["_id"])

    future_dt = (datetime.now(timezone.utc) + timedelta(days=3)).strftime("%Y-%m-%d 19:00")
    bot = MagicMock()
    bot.send_message = AsyncMock(return_value=SimpleNamespace(message_id=4444))

    set_bot(bot)
    try:
        with patch("app.bot.handlers.get_db", return_value=db), patch("app.api.sync.get_db", return_value=db):
            # Regular player (non-manager) is rejected
            msg_player = _make_message(
                text=f"/new_game {future_dt}",
                tg_user=player_tg,
                chat_id=group_chat_id,
                chat_type="supergroup",
                chat_title="FC Guarded Chat",
                bot=bot,
            )
            await handlers.new_game(msg_player)
            await drain_background_tasks(timeout=5.0)
            assert len(db.games.docs) == 0
            assert bot.send_message.await_count == 0
            assert "❌" in msg_player.reply.await_args.args[0]

            # Outsider (not a club member) is rejected
            msg_outsider = _make_message(
                text=f"/new_game {future_dt}",
                tg_user=outsider_tg,
                chat_id=group_chat_id,
                chat_type="supergroup",
                chat_title="FC Guarded Chat",
                bot=bot,
            )
            await handlers.new_game(msg_outsider)
            await drain_background_tasks(timeout=5.0)
            assert len(db.games.docs) == 0
            assert bot.send_message.await_count == 0
            assert "❌" in msg_outsider.reply.await_args.args[0]

            # Club manager is allowed
            msg_manager = _make_message(
                text=f"/new_game {future_dt}",
                tg_user=manager_tg,
                chat_id=group_chat_id,
                chat_type="supergroup",
                chat_title="FC Guarded Chat",
                bot=bot,
            )
            await handlers.new_game(msg_manager)
            await drain_background_tasks(timeout=5.0)
            assert len(db.games.docs) == 1
            assert db.games.docs[0]["club_id"] == club["_id"]
            assert db.games.docs[0]["created_by"] == manager_db["_id"]
    finally:
        set_bot(None)


@pytest.mark.asyncio
async def test_concurrent_dm_broadcasts_serialized_no_duplicate_cards():
    db = _make_db()
    user_repo = UserRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    game_repo = GameRepository(db)

    u1 = await user_repo.upsert_from_telegram(_make_tg_user(9201, "RaceMember"), mark_bot_started=True)
    club = await club_repo.create_club(name="FC Concurrent", created_by=u1["_id"])
    await mem_repo.create_membership(club["_id"], u1["_id"], roles=["owner", "player"], status="active", joined_via="creator")

    game = await game_repo.create_game(
        title="Concurrent Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=u1["_id"],
        club_id=club["_id"],
    )

    bot = MagicMock()

    async def _slow_send(*, chat_id, **kwargs):
        await asyncio.sleep(0.02)
        return SimpleNamespace(message_id=5555)

    bot.send_message = AsyncMock(side_effect=_slow_send)

    res1, res2 = await asyncio.gather(
        broadcast_club_game_cards(bot, db, game),
        broadcast_club_game_cards(bot, db, game),
    )

    assert res1["sent"] + res2["sent"] == 1
    assert bot.send_message.await_count == 1
    fresh = await game_repo.get(str(game["_id"]))
    assert len(fresh["dm_messages"]) == 1
    assert fresh["dm_messages"][0]["user_id"] == u1["_id"]


@pytest.mark.asyncio
async def test_bot_start_and_link_token_in_group_chat_do_not_set_bot_started_or_consume_token():
    db = _make_db()
    user_repo = UserRepository(db)
    token_repo = AuthTokenRepository(db)

    # 1. Plain /start in a group chat must NOT mark bot_started=True
    group_user_tg = _make_tg_user(9301, "GroupUser")
    msg_group_start = _make_message(
        text="/start",
        tg_user=group_user_tg,
        chat_id=-100930001,
        chat_type="supergroup",
        chat_title="Group Chat",
    )
    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.start(msg_group_start, state=None)

    group_user_doc = await user_repo.get_by_telegram_id(9301)
    assert group_user_doc is not None
    assert group_user_doc["bot_started"] is False

    # 2. /start link_<token> in a group chat must NOT consume token or link account
    web_user = await user_repo.create_email_user("group-link@web.dev", "pw", "Web Link")
    raw_token = await token_repo.create_token(web_user["_id"], "telegram_link", ttl_seconds=600)

    linker_tg = _make_tg_user(9302, "Linker", username="linker_tg")
    msg_group_link = _make_message(
        text=f"/start link_{raw_token}",
        tg_user=linker_tg,
        chat_id=-100930001,
        chat_type="supergroup",
        chat_title="Group Chat",
    )
    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.start(msg_group_link, state=None)

    assert msg_group_link.reply.await_count == 1
    assert "личные" in msg_group_link.reply.await_args.args[0].lower()
    assert (await user_repo.get_by_id(web_user["_id"]))["telegram_id"] is None
    assert await user_repo.get_by_telegram_id(9302) is None

    # 3. Token is still unconsumed and works when sent in private chat
    msg_private_link = _make_message(
        text=f"/start link_{raw_token}",
        tg_user=linker_tg,
        chat_id=9302,
        chat_type="private",
    )
    with patch("app.bot.handlers.get_db", return_value=db):
        await handlers.start(msg_private_link, state=None)

    linked = await user_repo.get_by_id(web_user["_id"])
    assert linked["telegram_id"] == 9302
    assert linked["bot_started"] is True
    assert "✅" in msg_private_link.answer.await_args.args[0]


@pytest.mark.asyncio
async def test_club_dm_notifications_escape_html_in_club_name():
    db = _make_db()
    user_repo = UserRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)

    owner = await user_repo.upsert_from_telegram(_make_tg_user(9401, "ClubOwner"), mark_bot_started=True)
    applicant_approve = await user_repo.upsert_from_telegram(_make_tg_user(9402, "ApproveMe"), mark_bot_started=True)
    applicant_reject = await user_repo.upsert_from_telegram(_make_tg_user(9403, "RejectMe"), mark_bot_started=True)

    club = await club_repo.create_club(name="FC A & B <1>", created_by=owner["_id"])
    await mem_repo.create_membership(club["_id"], owner["_id"], roles=["owner", "player"], status="active", joined_via="creator")
    req_approve = await mem_repo.create_membership(club["_id"], applicant_approve["_id"], roles=[], status="pending", joined_via="request")
    req_reject = await mem_repo.create_membership(club["_id"], applicant_reject["_id"], roles=[], status="pending", joined_via="request")

    app = FastAPI()
    app.include_router(clubs_router, prefix="/clubs")

    owner_token = create_access_token(
        user_id=str(owner["_id"]),
        is_super_admin=False,
        secret=get_settings().jwt_secret,
    )
    headers = {"Authorization": f"Bearer {owner_token}"}

    sent_notifications: list[tuple[ObjectId, str]] = []

    def _capture_dm(user_id, text):
        sent_notifications.append((user_id, text))

    with patch("app.api.dependencies.get_db", return_value=db), \
         patch("app.api.routers.clubs.get_db", return_value=db), \
         patch("app.api.routers.clubs.trigger_dm_notification", side_effect=_capture_dm):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r1 = await client.post(f"/clubs/{club['_id']}/requests/{req_approve['_id']}/approve", headers=headers)
            assert r1.status_code == 200

            r2 = await client.post(f"/clubs/{club['_id']}/requests/{req_reject['_id']}/reject", headers=headers)
            assert r2.status_code == 200

            r3 = await client.patch(
                f"/clubs/{club['_id']}/members/{applicant_approve['_id']}",
                json={"roles": ["manager", "player"]},
                headers=headers,
            )
            assert r3.status_code == 200

    assert len(sent_notifications) == 3
    for _, text in sent_notifications:
        assert "FC A &amp; B &lt;1&gt;" in text
        assert "<1>" not in text
        assert "A & B" not in text
