import pytest
from unittest.mock import AsyncMock, MagicMock

from app.config.settings import get_settings
from app.db.mongo import create_indexes
from app.services.permissions import (
    can_manage_game,
    can_manage_organizers,
    get_game_manager_ids,
    is_co_organizer,
    is_game_owner,
    is_super_admin,
)


def test_settings_multi_organizer_defaults():
    s = get_settings()
    assert s.max_active_games_per_user == 5
    assert s.max_co_organizers_per_game == 5


def test_permissions_matrix(monkeypatch):
    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900, 901")
    get_settings.cache_clear()
    game = {"created_by": 100, "co_organizers": [200, 201]}

    assert is_super_admin(900) is True
    assert is_super_admin(100) is False
    assert is_super_admin(100, user_role="admin") is True

    assert is_game_owner(100, game) is True
    assert is_game_owner(200, game) is False

    assert is_co_organizer(200, game) is True
    assert is_co_organizer(100, game) is False

    assert can_manage_game(100, game) is True
    assert can_manage_game(200, game) is True
    assert can_manage_game(900, game) is True
    assert can_manage_game(300, game) is False
    assert can_manage_game(300, game, user_role="admin") is True

    assert can_manage_organizers(100, game) is True
    assert can_manage_organizers(200, game) is False
    assert can_manage_organizers(900, game) is True
    assert can_manage_organizers(300, game) is False


def test_get_game_manager_ids_deduplicates_and_handles_legacy():
    assert get_game_manager_ids({"created_by": 100, "co_organizers": [200, 100, 201, 200]}) == [100, 200, 201]
    assert get_game_manager_ids({"created_by": 100}) == [100]
    assert get_game_manager_ids(None) == []


@pytest.mark.asyncio
async def test_create_indexes_includes_multi_organizer_indexes():
    db = MagicMock()
    for coll in ("users", "chats", "games", "participants", "payments"):
        getattr(db, coll).create_index = AsyncMock()

    await create_indexes(db)

    game_calls = [call.args[0] for call in db.games.create_index.await_args_list]
    assert [("created_by", 1), ("status", 1)] in game_calls
    assert [("co_organizers", 1), ("status", 1)] in game_calls
    assert [("is_public", 1), ("status", 1), ("start_at", -1)] in game_calls
    assert "inline_messages.inline_message_id" in game_calls

    chat_calls = [call.args[0] for call in db.chats.create_index.await_args_list]
    assert "member_ids" in chat_calls


class _AsyncCursor:
    def __init__(self, items):
        self.items = items
        self.sort_args = None
        self.limit_args = None

    def sort(self, *args):
        self.sort_args = args
        return self

    def limit(self, value):
        self.limit_args = value
        return self

    def __aiter__(self):
        self._iter = iter(self.items)
        return self

    async def __anext__(self):
        try:
            return next(self._iter)
        except StopIteration:
            raise StopAsyncIteration


@pytest.mark.asyncio
async def test_game_repo_create_sets_multi_organizer_fields():
    from datetime import datetime, timezone
    from bson import ObjectId
    from app.repositories.games import GameRepository

    db = MagicMock()
    db.games.insert_one = AsyncMock(return_value=MagicMock(inserted_id=ObjectId("64a8b79f2e3d4c5b6a7b8c9d")))
    repo = GameRepository(db)

    game_default = await repo.create_game(
        title="Evening Match",
        start_at=datetime(2026, 12, 10, 19, 0, tzinfo=timezone.utc),
        created_by=100,
    )
    assert game_default["co_organizers"] == []
    assert game_default["is_public"] is False
    assert game_default["inline_messages"] == []

    game_public = await repo.create_game(
        title="Open Match",
        start_at=datetime(2026, 12, 11, 19, 0, tzinfo=timezone.utc),
        created_by=100,
        is_public=True,
    )
    assert game_public["co_organizers"] == []
    assert game_public["is_public"] is True
    assert game_public["inline_messages"] == []


@pytest.mark.asyncio
async def test_game_repo_inline_message_dedup_and_remove():
    from bson import ObjectId
    from app.repositories.games import GameRepository

    oid = ObjectId("64a8b79f2e3d4c5b6a7b8c9d")
    db = MagicMock()
    db.games.update_one = AsyncMock()
    repo = GameRepository(db)

    await repo.add_inline_message(str(oid), "inl_msg_1", shared_by=100)
    call_filter, call_update = db.games.update_one.await_args.args
    assert call_filter == {"_id": oid, "inline_messages.inline_message_id": {"$ne": "inl_msg_1"}}
    assert call_update["$push"]["inline_messages"]["inline_message_id"] == "inl_msg_1"
    assert call_update["$push"]["inline_messages"]["shared_by"] == 100

    db.games.update_one.reset_mock()
    await repo.remove_inline_message(str(oid), "inl_msg_1")
    call_filter, call_update = db.games.update_one.await_args.args
    assert call_filter == {"_id": oid}
    assert call_update["$pull"] == {"inline_messages": {"inline_message_id": "inl_msg_1"}}


@pytest.mark.asyncio
async def test_game_repo_transfer_ownership_keeps_old_owner_as_co_organizer():
    from bson import ObjectId
    from app.repositories.games import GameRepository

    oid = ObjectId("64a8b79f2e3d4c5b6a7b8c9d")
    initial_doc = {"_id": oid, "created_by": 100, "co_organizers": [200, 300]}
    updated_doc = {"_id": oid, "created_by": 200, "co_organizers": [300, 100]}

    db = MagicMock()
    db.games.find_one = AsyncMock(side_effect=[initial_doc, updated_doc])
    db.games.update_one = AsyncMock()
    repo = GameRepository(db)

    res = await repo.transfer_ownership(str(oid), 200)
    assert res == updated_doc
    call_filter, call_update = db.games.update_one.await_args.args
    assert call_filter == {"_id": oid, "created_by": 100}
    assert call_update["$set"]["co_organizers"] == [300, 100]


@pytest.mark.asyncio
async def test_game_repo_get_manageable_for_chat_by_user_filters_by_manager():
    from app.repositories.games import ACTIVE_STATUSES, GameRepository

    db = MagicMock()
    db.games.find_one = AsyncMock(return_value={"title": "Match"})
    repo = GameRepository(db)

    await repo.get_manageable_for_chat_by_user(-1001, 100, is_super_admin=False)
    call_filter = db.games.find_one.await_args.args[0]
    assert call_filter == {
        "messages.chat_id": -1001,
        "status": {"$in": ACTIVE_STATUSES},
        "$or": [{"created_by": 100}, {"co_organizers": 100}],
    }
    assert db.games.find_one.await_args.kwargs["sort"] == [("created_at", -1)]

    db.games.find_one.reset_mock()
    await repo.get_manageable_for_chat_by_user(-1001, 100, is_super_admin=True)
    call_filter = db.games.find_one.await_args.args[0]
    assert call_filter == {
        "messages.chat_id": -1001,
        "status": {"$in": ACTIVE_STATUSES},
    }
    assert "$or" not in call_filter

    db.games.find_one.reset_mock()
    await repo.get_latest_manageable_by_user(100, is_super_admin=False)
    assert db.games.find_one.await_args.args[0] == {
        "status": {"$in": ACTIVE_STATUSES},
        "$or": [{"created_by": 100}, {"co_organizers": 100}],
    }

    db.games.find_one.reset_mock()
    await repo.get_latest_manageable_by_user(100, is_super_admin=True)
    assert db.games.find_one.await_args.args[0] == {"status": {"$in": ACTIVE_STATUSES}}


@pytest.mark.asyncio
async def test_game_repo_co_organizers_public_and_listing_queries():
    from bson import ObjectId
    from app.repositories.games import ACTIVE_STATUSES, GameRepository

    oid = ObjectId("64a8b79f2e3d4c5b6a7b8c9d")
    db = MagicMock()
    db.games.find_one = AsyncMock(return_value={"_id": oid, "created_by": 100, "co_organizers": []})
    db.games.update_one = AsyncMock(return_value=MagicMock(matched_count=1))
    db.games.count_documents = AsyncMock(return_value=3)

    repo = GameRepository(db)

    assert await repo.add_co_organizer(str(oid), 100) is False
    db.games.update_one.assert_not_awaited()

    assert await repo.add_co_organizer(str(oid), 200) is True
    call_filter, call_update = db.games.update_one.await_args.args
    assert call_filter == {"_id": oid, "created_by": {"$ne": 200}}
    assert call_update["$addToSet"] == {"co_organizers": 200}

    db.games.update_one.reset_mock()
    assert await repo.remove_co_organizer(str(oid), 200) is True
    call_filter, call_update = db.games.update_one.await_args.args
    assert call_filter == {"_id": oid}
    assert call_update["$pull"] == {"co_organizers": 200}

    db.games.update_one.reset_mock()
    assert await repo.set_public(str(oid), True) is True
    call_filter, call_update = db.games.update_one.await_args.args
    assert call_filter == {"_id": oid}
    assert call_update["$set"]["is_public"] is True

    assert await repo.count_active_by_owner(100) == 3
    assert db.games.count_documents.await_args.args[0] == {
        "created_by": 100,
        "status": {"$in": ACTIVE_STATUSES},
    }

    pub_cursor = _AsyncCursor([{"_id": oid, "is_public": True}])
    db.games.find = MagicMock(return_value=pub_cursor)
    pub_games = await repo.list_active_public()
    assert len(pub_games) == 1
    assert db.games.find.call_args.args[0] == {"status": {"$in": ACTIVE_STATUSES}, "is_public": True}
    assert pub_cursor.sort_args == ("start_at", -1)

    mgr_cursor = _AsyncCursor([{"_id": oid}])
    db.games.find = MagicMock(return_value=mgr_cursor)
    mgr_games = await repo.list_active_by_manager(100, limit=10)
    assert len(mgr_games) == 1
    assert db.games.find.call_args.args[0] == {
        "status": {"$in": ACTIVE_STATUSES},
        "$or": [{"created_by": 100}, {"co_organizers": 100}],
    }
    assert mgr_cursor.sort_args == ("start_at", 1)
    assert mgr_cursor.limit_args == 10

    usr_cursor_empty = _AsyncCursor([])
    db.games.find = MagicMock(return_value=usr_cursor_empty)
    await repo.list_active_by_user(100, [])
    assert db.games.find.call_args.args[0] == {
        "status": {"$in": ACTIVE_STATUSES},
        "$or": [{"created_by": 100}, {"co_organizers": 100}],
    }
    assert usr_cursor_empty.sort_args == ("start_at", -1)

    usr_cursor_with_ids = _AsyncCursor([{"_id": oid}])
    db.games.find = MagicMock(return_value=usr_cursor_with_ids)
    await repo.list_active_by_user(100, [oid])
    assert db.games.find.call_args.args[0] == {
        "status": {"$in": ACTIVE_STATUSES},
        "$or": [{"created_by": 100}, {"co_organizers": 100}, {"_id": {"$in": [oid]}}],
    }
    assert usr_cursor_with_ids.sort_args == ("start_at", -1)


@pytest.mark.asyncio
async def test_user_repo_personal_payment_and_location():
    from app.repositories.users import UserRepository

    db = MagicMock()
    db.users.find_one = AsyncMock(return_value=None)
    db.users.update_one = AsyncMock()
    repo = UserRepository(db)

    assert await repo.get_default_payment_details(100) == {"card_number": "", "recipient": ""}
    assert await repo.get_default_location(100) is None

    await repo.set_default_payment_details(100, " 4441 0000 1111 2222 ", " Ivan I. ")
    call_filter, call_update = db.users.update_one.await_args.args
    assert call_filter == {"telegram_id": 100}
    assert call_update["$set"]["default_payment_details"] == {
        "card_number": "4441 0000 1111 2222",
        "recipient": "Ivan I.",
    }
    assert db.users.update_one.await_args.kwargs["upsert"] is True

    db.users.update_one.reset_mock()
    await repo.set_default_location(
        100,
        title=" Arena ",
        address=" Main St 1 ",
        latitude=50.45,
        longitude=30.52,
    )
    call_filter, call_update = db.users.update_one.await_args.args
    assert call_filter == {"telegram_id": 100}
    assert call_update["$set"]["default_location"] == {
        "title": "Arena",
        "address": "Main St 1",
        "latitude": 50.45,
        "longitude": 30.52,
    }
    assert db.users.update_one.await_args.kwargs["upsert"] is True

    db.users.find_one = AsyncMock(
        return_value={
            "telegram_id": 100,
            "default_payment_details": {"card_number": "4441 0000 1111 2222", "recipient": "Ivan I."},
            "default_location": {
                "title": "Arena",
                "address": "Main St 1",
                "latitude": 50.45,
                "longitude": 30.52,
            },
        }
    )
    assert await repo.get_default_payment_details(100) == {
        "card_number": "4441 0000 1111 2222",
        "recipient": "Ivan I.",
    }
    assert await repo.get_default_location(100) == {
        "title": "Arena",
        "address": "Main St 1",
        "latitude": 50.45,
        "longitude": 30.52,
    }


@pytest.mark.asyncio
async def test_chat_repo_member_tracking_and_candidates():
    from app.repositories.chats import ChatRepository

    db = MagicMock()
    db.chats.update_one = AsyncMock()
    repo = ChatRepository(db)

    await repo.upsert_chat(-1001, "Main Group", "supergroup", added_by=100)
    call_filter, call_update = db.chats.update_one.await_args.args
    assert call_filter == {"chat_id": -1001}
    assert call_update["$setOnInsert"]["added_by"] == 100
    assert call_update["$addToSet"] == {"member_ids": 100}
    assert db.chats.update_one.await_args.kwargs["upsert"] is True

    db.chats.update_one.reset_mock()
    await repo.add_member(-1001, 200)
    call_filter, call_update = db.chats.update_one.await_args.args
    assert call_filter == {"chat_id": -1001}
    assert call_update["$addToSet"] == {"member_ids": 200}

    db.chats.update_one.reset_mock()
    await repo.remove_member(-1001, 200)
    assert db.chats.update_one.await_count == 2
    pull_filter, pull_update = db.chats.update_one.await_args_list[0].args
    assert pull_filter == {"chat_id": -1001}
    assert pull_update["$pull"] == {"member_ids": 200}
    unset_filter, unset_update = db.chats.update_one.await_args_list[1].args
    assert unset_filter == {"chat_id": -1001, "added_by": 200}
    assert unset_update["$unset"] == {"added_by": ""}

    cand_cursor = _AsyncCursor([{"chat_id": -1001, "title": "Main Group"}])
    db.chats.find = MagicMock(return_value=cand_cursor)
    chats = await repo.list_candidate_chats_for_user(100)
    assert len(chats) == 1
    assert db.chats.find.call_args.args[0] == {
        "is_active": True,
        "$or": [{"added_by": 100}, {"member_ids": 100}],
    }
    assert cand_cursor.sort_args == ("title", 1)


@pytest.mark.asyncio
async def test_list_accessible_chats_super_admin_returns_all_active(monkeypatch):
    from app.services.chat_access import list_accessible_chats

    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900")
    get_settings.cache_clear()

    active_chats = [
        {"chat_id": -1001, "title": "Alpha", "is_active": True},
        {"chat_id": -1002, "title": "Beta", "is_active": True},
    ]
    db = MagicMock()
    db.chats.find = MagicMock(side_effect=[_AsyncCursor(active_chats), _AsyncCursor(active_chats)])

    bot = MagicMock()
    bot.get_chat_member = AsyncMock()

    res_admin = await list_accessible_chats(bot, db, 900)
    assert res_admin == active_chats
    bot.get_chat_member.assert_not_awaited()
    assert db.chats.find.call_args_list[0].args[0] == {"is_active": True}

    res_role = await list_accessible_chats(None, db, 100, user_role="admin")
    assert res_role == active_chats

    # Non-admin with bot=None fails closed
    res_no_bot = await list_accessible_chats(None, db, 100)
    assert res_no_bot == []


@pytest.mark.asyncio
async def test_list_accessible_chats_filters_left_and_prunes_member(monkeypatch):
    from unittest.mock import patch
    from aiogram.exceptions import TelegramForbiddenError
    from app.repositories.chats import ChatRepository
    from app.services.chat_access import list_accessible_chats

    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900")
    get_settings.cache_clear()

    candidates = [
        {"chat_id": -1001, "title": "Chat 1", "is_active": True},
        {"chat_id": -1002, "title": "Chat 2", "is_active": True},
        {"chat_id": -1003, "title": "Chat 3", "is_active": True},
    ]
    db = MagicMock()
    db.chats.find = MagicMock(return_value=_AsyncCursor(candidates))
    db.chats.update_one = AsyncMock()

    async def fake_get_chat_member(chat_id, user_id):
        if chat_id == -1001:
            return MagicMock(status="member")
        if chat_id == -1002:
            return MagicMock(status="left")
        raise TelegramForbiddenError(method=MagicMock(), message="Forbidden: bot was kicked")

    bot = MagicMock()
    bot.get_chat_member = AsyncMock(side_effect=fake_get_chat_member)

    with (
        patch.object(ChatRepository, "remove_member", new_callable=AsyncMock) as mock_remove,
        patch.object(ChatRepository, "set_active_status", new_callable=AsyncMock) as mock_set_active,
    ):
        result = await list_accessible_chats(bot, db, 100)

    assert result == [{"chat_id": -1001, "title": "Chat 1", "is_active": True}]
    mock_remove.assert_awaited_once_with(-1002, 100)
    mock_set_active.assert_awaited_once_with(-1003, False)


@pytest.mark.asyncio
async def test_list_accessible_chats_allows_restricted_member_when_is_member_true(monkeypatch):
    from unittest.mock import patch
    from app.repositories.chats import ChatRepository
    from app.services.chat_access import list_accessible_chats

    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900")
    get_settings.cache_clear()

    candidates = [
        {"chat_id": -1001, "title": "Restricted In", "is_active": True},
        {"chat_id": -1002, "title": "Restricted Out", "is_active": True},
    ]
    db = MagicMock()
    db.chats.find = MagicMock(return_value=_AsyncCursor(candidates))

    async def fake_get_chat_member(chat_id, user_id):
        if chat_id == -1001:
            return MagicMock(status="restricted", is_member=True)
        return MagicMock(status="restricted", is_member=False)

    bot = MagicMock()
    bot.get_chat_member = AsyncMock(side_effect=fake_get_chat_member)

    with patch.object(ChatRepository, "remove_member", new_callable=AsyncMock) as mock_remove:
        result = await list_accessible_chats(bot, db, 100)

    assert result == [{"chat_id": -1001, "title": "Restricted In", "is_active": True}]
    mock_remove.assert_awaited_once_with(-1002, 100)


@pytest.mark.asyncio
async def test_list_accessible_chats_handles_bad_request_pruning(monkeypatch):
    from unittest.mock import patch
    from aiogram.exceptions import TelegramBadRequest
    from app.repositories.chats import ChatRepository
    from app.services.chat_access import list_accessible_chats

    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900")
    get_settings.cache_clear()

    candidates = [
        {"chat_id": -1001, "title": "Not Found"},
        {"chat_id": -1002, "title": "Bot Not Member"},
        {"chat_id": -1003, "title": "Invalid Participant"},
        {"chat_id": -1004, "title": "User Not Found"},
    ]
    db = MagicMock()
    db.chats.find = MagicMock(return_value=_AsyncCursor(candidates))

    errors = {
        -1001: TelegramBadRequest(method=MagicMock(), message="Bad Request: chat not found"),
        -1002: TelegramBadRequest(method=MagicMock(), message="Bad Request: bot is not a member of the supergroup chat"),
        -1003: TelegramBadRequest(method=MagicMock(), message="Bad Request: PARTICIPANT_ID_INVALID"),
        -1004: TelegramBadRequest(method=MagicMock(), message="Bad Request: user not found"),
    }

    async def fake_get_chat_member(chat_id, user_id):
        raise errors[chat_id]

    bot = MagicMock()
    bot.get_chat_member = AsyncMock(side_effect=fake_get_chat_member)

    with (
        patch.object(ChatRepository, "remove_member", new_callable=AsyncMock) as mock_remove,
        patch.object(ChatRepository, "set_active_status", new_callable=AsyncMock) as mock_set_active,
    ):
        result = await list_accessible_chats(bot, db, 100)

    assert result == []
    assert [c.args for c in mock_set_active.await_args_list] == [(-1001, False), (-1002, False)]
    assert [c.args for c in mock_remove.await_args_list] == [(-1003, 100), (-1004, 100)]


@pytest.mark.asyncio
async def test_verify_user_can_publish_to_chat_rejects_kicked_user(monkeypatch):
    from unittest.mock import patch
    from app.repositories.chats import ChatRepository
    from app.services.chat_access import verify_user_can_publish_to_chat

    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "900")
    get_settings.cache_clear()

    db = MagicMock()
    db.chats.find_one = AsyncMock(return_value={"chat_id": -1001, "is_active": True})

    bot = MagicMock()
    bot.get_chat_member = AsyncMock(return_value=MagicMock(status="kicked"))

    with patch.object(ChatRepository, "remove_member", new_callable=AsyncMock) as mock_remove:
        allowed = await verify_user_can_publish_to_chat(bot, db, 100, -1001)

    assert allowed is False
    mock_remove.assert_awaited_once_with(-1001, 100)
    db.chats.find_one.assert_awaited_once_with({"chat_id": -1001, "is_active": True})

    # Active chat + valid member/administrator -> True
    bot.get_chat_member = AsyncMock(return_value=MagicMock(status="administrator"))
    assert await verify_user_can_publish_to_chat(bot, db, 100, -1001) is True

    # Non-admin with bot=None -> False
    assert await verify_user_can_publish_to_chat(None, db, 100, -1001) is False

    # Super-admin on active chat (even with bot=None) -> True
    assert await verify_user_can_publish_to_chat(None, db, 900, -1001) is True

    # Inactive / missing chat -> False (even for super-admin)
    db.chats.find_one = AsyncMock(return_value=None)
    bot.get_chat_member.reset_mock()
    assert await verify_user_can_publish_to_chat(bot, db, 100, -1001) is False
    assert await verify_user_can_publish_to_chat(bot, db, 900, -1001) is False
    bot.get_chat_member.assert_not_awaited()
