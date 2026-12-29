import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from fastapi.testclient import TestClient

from app.config.settings import Settings
from app.db.mongo import create_indexes
from app.main import app


def test_settings_parses_cors_origins_and_smtp_defaults():
    s = Settings(
        cors_origins="https://football.idev.wtf, https://staging.idev.wtf/",
        google_client_id="gid-123",
        smtp_host="smtp.example.com",
    )
    assert s.parsed_cors_origins == ["https://football.idev.wtf", "https://staging.idev.wtf"]
    assert s.google_client_id == "gid-123"
    assert s.smtp_port == 587
    assert s.smtp_use_tls is True
    assert s.smtp_user == ""
    assert s.smtp_password == ""
    assert s.smtp_from == ""

    s_empty = Settings(cors_origins=" , invalid-origin , https://a.example.com/path , ")
    assert s_empty.parsed_cors_origins == ["https://a.example.com"]


@pytest.mark.asyncio
async def test_create_indexes_creates_canonical_partial_and_ttl_indexes():
    calls = []

    class FakeCol:
        def __init__(self, name):
            self.name = name

        async def create_index(self, keys, **kwargs):
            calls.append((self.name, keys, kwargs))

    db = MagicMock()
    for name in (
        "users",
        "clubs",
        "club_memberships",
        "club_invites",
        "auth_tokens",
        "chats",
        "games",
        "participants",
        "payments",
        "media",
        "field_messages",
        "club_series",
        "club_seasons",
        "football_deliveries", "finance_spaces",
        "football_training",
        "venues",
        "club_teams",
        "contacts",
        "reports",
    ):
        setattr(db, name, FakeCol(name))

    await create_indexes(db)

    assert ("football_deliveries", "erase_at", {"expireAfterSeconds": 0}) in calls
    assert ("finance_spaces", [("product", 1), ("area", 1), ("owner", 1)], {"unique": True}) in calls
    assert ("football_training", "rents", {"unique": True, "partialFilterExpression": {"rents.0": {"$exists": True}}}) in calls
    # users
    assert ("users", "email", {"unique": True, "partialFilterExpression": {"email": {"$type": "string"}}}) in calls
    assert ("users", "google_id", {"unique": True, "partialFilterExpression": {"google_id": {"$type": "string"}}}) in calls
    assert ("users", "telegram_id", {"unique": True, "partialFilterExpression": {"telegram_id": {"$type": "number"}}}) in calls
    # clubs
    assert ("clubs", "slug", {"unique": True}) in calls
    assert ("clubs", [("visibility", 1), ("is_active", 1), ("created_at", -1)], {}) in calls
    assert ("clubs", "created_by", {}) in calls
    # club_memberships
    assert ("club_memberships", [("club_id", 1), ("user_id", 1)], {"unique": True}) in calls
    assert ("club_memberships", [("user_id", 1), ("status", 1)], {}) in calls
    assert ("club_memberships", [("club_id", 1), ("status", 1)], {}) in calls
    # club_invites
    assert ("club_invites", "token", {"unique": True}) in calls
    assert ("club_invites", [("club_id", 1), ("is_active", 1)], {}) in calls
    # auth_tokens
    assert ("auth_tokens", "token_hash", {"unique": True}) in calls
    assert ("auth_tokens", "expires_at", {"expireAfterSeconds": 0}) in calls
    assert ("auth_tokens", [("user_id", 1), ("type", 1)], {}) in calls
    # chats
    assert ("chats", "chat_id", {"unique": True}) in calls
    assert ("chats", "club_id", {}) in calls
    assert ("chats", "member_user_ids", {}) in calls
    assert ("chats", "added_by", {}) in calls
    # games
    assert ("games", [("is_public", 1), ("status", 1), ("start_at", 1), ("_id", 1)], {}) in calls
    assert ("games", [("club_id", 1), ("status", 1), ("start_at", 1)], {}) in calls
    assert ("games", [("created_by", 1), ("status", 1)], {}) in calls
    assert ("games", [("co_organizers", 1), ("status", 1)], {}) in calls
    # participants
    assert (
        "participants",
        [("game_id", 1), ("user_id", 1)],
        {"unique": True, "partialFilterExpression": {"type": "player", "user_id": {"$type": "objectId"}}},
    ) in calls
    assert ("participants", [("game_id", 1), ("position", 1)], {}) in calls
    assert ("participants", [("game_id", 1), ("added_by_user_id", 1), ("type", 1)], {}) in calls
    assert ("participants", [("user_id", 1), ("type", 1), ("status", 1)], {}) in calls
    # payments
    assert ("payments", [("game_id", 1), ("participant_id", 1)], {"unique": True}) in calls
    assert ("field_messages", [("city", 1), ("at", -1), ("_id", -1)], {}) in calls
    assert not any(name == "calls" for name, _, _ in calls)
    assert ("users", "looking_for_game.key", {"unique": True, "sparse": True}) in calls
    assert ("games", [("recruitment.city_key", 1), ("recruitment.at", -1), ("start_at", 1)],
            {"partialFilterExpression": {"recruitment.at": {"$exists": True}}}) in calls
    assert ("reports", "erase_at", {"expireAfterSeconds": 0}) in calls
    assert ("games", "source_key", {"unique":True, "partialFilterExpression":{"source_key":{"$type":"string"}}}) in calls
    # media
    assert ("media", [("owner_user_id", 1), ("created_at", -1)], {}) in calls


def test_health_at_root_and_no_api_prefix():
    routes = {route.path for route in app.routes}
    assert "/health" in routes
    assert "/api/health" not in routes
    assert not any(p.startswith("/api/") for p in routes)
    assert "/{full_path:path}" not in routes

    mock_db = MagicMock()
    mock_db.command = AsyncMock(return_value={"ok": 1})
    with patch("app.db.mongo.get_db", return_value=mock_db):
        client = TestClient(app)
        res = client.get("/health")
        assert res.status_code == 200
        assert res.json()["status"] == "ok"
