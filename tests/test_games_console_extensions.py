from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

from app.config.settings import get_settings
from app.main import app
from tests.test_games_api_v2 import (
    _assert_no_sensitive_fields,
    auth_headers_for,
    make_fake_db,
    make_test_settings,
    seed_club,
    seed_membership,
    seed_user,
)


@pytest.fixture
def api_env():
    fake_db = make_fake_db()
    test_settings = make_test_settings()
    sync_calls: list[str] = []

    app.dependency_overrides[get_settings] = lambda: test_settings
    with (
        patch("app.db.mongo.get_db", return_value=fake_db),
        patch("app.api.dependencies.get_db", return_value=fake_db),
        patch("app.api.routers.games.get_db", return_value=fake_db),
        patch("app.api.routers.admin.get_db", return_value=fake_db),
        patch("app.api.routers.games.trigger_sync", side_effect=lambda gid: sync_calls.append(gid)),
        patch("app.api.routers.admin.trigger_sync", side_effect=lambda gid: sync_calls.append(gid)),
        patch("app.api.routers.games.trigger_all_paid_check"),
        patch("app.api.routers.admin.trigger_all_paid_check"),
        patch("app.api.routers.games.get_bot", return_value=None),
        patch("app.api.routers.admin.get_bot", return_value=None),
        patch("app.api.sync.trigger_dm_broadcast", create=True),
    ):
        client = TestClient(app)
        yield SimpleNamespace(
            client=client,
            db=fake_db,
            settings=test_settings,
            sync_calls=sync_calls,
        )

    app.dependency_overrides.clear()


def _future_iso(days: int = 3) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def _seed_game(
    db,
    *,
    title: str,
    created_by: ObjectId,
    start_at: datetime,
    status: str = "registration_open",
    club_id: ObjectId | None = None,
    is_public: bool = False,
    max_players: int = 10,
    friends_allowed: bool = False,
    city: str | None = None,
) -> dict:
    now = datetime.now(timezone.utc)
    doc = {
        "_id": ObjectId(),
        "club_id": club_id,
        "chat_id": None,
        "message_id": None,
        "messages": [],
        "inline_messages": [],
        "dm_messages": [],
        "title": title,
        "start_at": start_at,
        "location": None,
        "city": city,
        "teams_count": 2,
        "players_per_team": 5,
        "max_players": max_players,
        "hourly_rate": 600,
        "price": 0,
        "total_cost": None,
        "duration_minutes": 90,
        "friends_open_after_hours": 6,
        "last_position": 0,
        "status": status,
        "friends_allowed": friends_allowed,
        "friends_allowed_after": now,
        "friends_auto_open_suppressed": False,
        "invite_token": f"tok-{ObjectId()}",
        "created_by": created_by,
        "co_organizers": [],
        "is_public": is_public,
        "cancel_reason": "Rain" if status == "cancelled" else None,
        "closed_at": now if status == "closed" else None,
        "created_at": now,
        "updated_at": now,
    }
    db.games.docs.append(doc)
    return doc


def test_games_history_returns_only_closed_and_cancelled_for_viewer(api_env):
    client = api_env.client
    db = api_env.db

    viewer = seed_user(db, display_name="Viewer Player", email="viewer@example.com")
    other = seed_user(db, display_name="Other Organizer", email="other@example.com")

    club = seed_club(db, name="History FC", slug="history-fc", created_by=other["_id"], city="Dnipro")
    seed_membership(db, club["_id"], other["_id"], ["owner"], status="active")
    seed_membership(db, club["_id"], viewer["_id"], ["player"], status="active")

    now = datetime.now(timezone.utc)

    # Excluded: active game owned by viewer
    _seed_game(
        db,
        title="Viewer Active Game",
        created_by=viewer["_id"],
        start_at=now + timedelta(days=2),
        status="registration_open",
    )
    # Excluded: other user's private closed game (viewer not participant/club)
    _seed_game(
        db,
        title="Other Private Closed",
        created_by=other["_id"],
        start_at=now - timedelta(days=1),
        status="closed",
        is_public=False,
    )
    # Excluded: other user's public closed game (viewer not involved)
    _seed_game(
        db,
        title="Other Public Closed",
        created_by=other["_id"],
        start_at=now - timedelta(days=1, hours=2),
        status="closed",
        is_public=True,
    )

    # Included: viewer's own closed game (oldest)
    g_own_closed = _seed_game(
        db,
        title="Viewer Own Closed",
        created_by=viewer["_id"],
        start_at=now - timedelta(days=5),
        status="closed",
        city="Kyiv",
    )
    # Included: viewer's club cancelled game (middle)
    g_club_cancelled = _seed_game(
        db,
        title="Club Cancelled",
        created_by=other["_id"],
        club_id=club["_id"],
        start_at=now - timedelta(days=3),
        status="cancelled",
    )
    # Included: other user's closed game where viewer participated (newest)
    g_part_closed = _seed_game(
        db,
        title="Participated Closed",
        created_by=other["_id"],
        start_at=now - timedelta(days=1),
        status="closed",
        city="Lviv",
    )
    db.participants.docs.append(
        {
            "_id": ObjectId(),
            "game_id": g_part_closed["_id"],
            "user_id": viewer["_id"],
            "type": "player",
            "status": "confirmed",
            "position": 1,
            "display_name": "Viewer Player",
        }
    )

    # Anonymous request -> 401
    anon_res = client.get("/games/history")
    assert anon_res.status_code == 401

    # Authenticated viewer receives only their closed & cancelled games sorted by start_at desc
    res = client.get("/games/history", headers=auth_headers_for(viewer))
    assert res.status_code == 200, res.text
    items = res.json()
    _assert_no_sensitive_fields(items)

    assert [item["id"] for item in items] == [
        str(g_part_closed["_id"]),
        str(g_club_cancelled["_id"]),
        str(g_own_closed["_id"]),
    ]
    assert [item["status"] for item in items] == ["closed", "cancelled", "closed"]
    assert items[0]["city"] == "Lviv"
    assert items[1]["city"] == "Dnipro"
    assert items[2]["city"] == "Kyiv"


def test_game_city_inherited_from_club_and_personal_profile(api_env):
    client = api_env.client
    db = api_env.db

    owner = seed_user(db, display_name="Kyiv Organizer", email="kyiv@example.com")
    # seed_user sets city="Kyiv" by default
    no_city_user = seed_user(db, display_name="No City User", email="nocity@example.com")
    no_city_user["city"] = None

    club = seed_club(
        db,
        name="Odesa United",
        slug="odesa-united",
        created_by=owner["_id"],
        city="Odesa",
    )
    seed_membership(db, club["_id"], owner["_id"], ["owner", "player"], status="active")

    # 1. Club game inherits club.city (even if request passes a different city)
    club_res = client.post(
        "/games",
        json={
            "title": "Club Match",
            "start_at": _future_iso(2),
            "club_id": str(club["_id"]),
            "is_public": True,
            "city": "IgnoredCity",
        },
        headers=auth_headers_for(owner),
    )
    assert club_res.status_code == 201, club_res.text
    club_game = club_res.json()
    assert club_game["city"] == "Odesa"

    # 2. Personal game without explicit city inherits user.city
    personal_inherited_res = client.post(
        "/games",
        json={
            "title": "Personal Inherited City",
            "start_at": _future_iso(3),
            "is_public": True,
        },
        headers=auth_headers_for(owner),
    )
    assert personal_inherited_res.status_code == 201, personal_inherited_res.text
    personal_inherited = personal_inherited_res.json()
    assert personal_inherited["city"] == "Kyiv"

    # 3. Personal game with explicit city uses trimmed explicit city
    personal_explicit_res = client.post(
        "/games",
        json={
            "title": "Personal Explicit City",
            "start_at": _future_iso(4),
            "is_public": True,
            "city": "  Lviv  ",
        },
        headers=auth_headers_for(owner),
    )
    assert personal_explicit_res.status_code == 201, personal_explicit_res.text
    personal_explicit = personal_explicit_res.json()
    assert personal_explicit["city"] == "Lviv"

    # 4. Personal game by user without city and no explicit city has city=None
    no_city_res = client.post(
        "/games",
        json={
            "title": "No City Match",
            "start_at": _future_iso(5),
        },
        headers=auth_headers_for(no_city_user),
    )
    assert no_city_res.status_code == 201, no_city_res.text
    assert no_city_res.json()["city"] is None

    # Verify city across /games, /games/public, /games/my, and /games/{game_id}
    expected_cities = {
        club_game["id"]: "Odesa",
        personal_inherited["id"]: "Kyiv",
        personal_explicit["id"]: "Lviv",
    }
    for list_path in ("/games", "/games/public", "/games/my"):
        list_res = client.get(list_path, headers=auth_headers_for(owner))
        assert list_res.status_code == 200, list_res.text
        by_id = {g["id"]: g for g in list_res.json()}
        for gid, expected_city in expected_cities.items():
            assert by_id[gid]["city"] == expected_city

    for gid, expected_city in expected_cities.items():
        detail_res = client.get(f"/games/{gid}", headers=auth_headers_for(owner))
        assert detail_res.status_code == 200, detail_res.text
        assert detail_res.json()["city"] == expected_city

    # PATCH /admin/games/{id} updates city on personal game
    patch_res = client.patch(
        f"/admin/games/{personal_inherited['id']}",
        json={"city": "  Kharkiv  "},
        headers=auth_headers_for(owner),
    )
    assert patch_res.status_code == 200, patch_res.text
    detail_after_patch = client.get(
        f"/games/{personal_inherited['id']}",
        headers=auth_headers_for(owner),
    )
    assert detail_after_patch.status_code == 200
    assert detail_after_patch.json()["city"] == "Kharkiv"

    # PATCH omitting city preserves existing city; PATCH with empty string clears city
    omit_patch = client.patch(
        f"/admin/games/{personal_inherited['id']}",
        json={"title": "Renamed Personal Match"},
        headers=auth_headers_for(owner),
    )
    assert omit_patch.status_code == 200
    assert client.get(f"/games/{personal_inherited['id']}", headers=auth_headers_for(owner)).json()["city"] == "Kharkiv"

    clear_patch = client.patch(
        f"/admin/games/{personal_inherited['id']}",
        json={"city": "   "},
        headers=auth_headers_for(owner),
    )
    assert clear_patch.status_code == 200
    assert client.get(f"/games/{personal_inherited['id']}", headers=auth_headers_for(owner)).json()["city"] is None


def test_registration_toggle_close_and_reopen_full_friends_and_open(api_env):
    client = api_env.client
    db = api_env.db

    manager = seed_user(db, display_name="Game Manager", email="mgr@example.com")
    outsider = seed_user(db, display_name="Regular Player", email="outsider@example.com")

    now = datetime.now(timezone.utc)
    game = _seed_game(
        db,
        title="Toggle Test Match",
        created_by=manager["_id"],
        start_at=now + timedelta(days=2),
        status="registration_open",
        max_players=2,
        friends_allowed=False,
    )
    gid = str(game["_id"])

    # Non-manager -> 403; unauthenticated -> 401; invalid/missing game -> 400/404
    assert client.post(f"/admin/games/{gid}/registration/toggle", json={"closed": True}).status_code == 401
    assert (
        client.post(
            "/admin/games/not-an-oid/registration/toggle",
            json={"closed": True},
            headers=auth_headers_for(manager),
        ).status_code
        == 400
    )
    assert (
        client.post(
            f"/admin/games/{ObjectId()}/registration/toggle",
            json={"closed": True},
            headers=auth_headers_for(manager),
        ).status_code
        == 404
    )
    assert (
        client.post(
            f"/admin/games/{gid}/registration/toggle",
            json={"closed": True},
            headers=auth_headers_for(outsider),
        ).status_code
        == 403
    )

    # 1. Close from registration_open -> registration_closed
    close_res = client.post(
        f"/admin/games/{gid}/registration/toggle",
        json={"closed": True},
        headers=auth_headers_for(manager),
    )
    assert close_res.status_code == 200, close_res.text
    assert close_res.json() == {"status": "registration_closed"}
    assert gid in api_env.sync_calls

    # Closing again while registration_closed -> 400
    assert (
        client.post(
            f"/admin/games/{gid}/registration/toggle",
            json={"closed": True},
            headers=auth_headers_for(manager),
        ).status_code
        == 400
    )

    # 2. Reopen when not full and friends_allowed=False -> registration_open
    reopen_open_res = client.post(
        f"/admin/games/{gid}/registration/toggle",
        json={"closed": False},
        headers=auth_headers_for(manager),
    )
    assert reopen_open_res.status_code == 200, reopen_open_res.text
    assert reopen_open_res.json() == {"status": "registration_open"}

    # Reopening again while registration_open -> 400
    assert (
        client.post(
            f"/admin/games/{gid}/registration/toggle",
            json={"closed": False},
            headers=auth_headers_for(manager),
        ).status_code
        == 400
    )

    # 3. Close from friends_allowed and reopen with friends_allowed=True & slots remaining -> friends_allowed
    db.games.docs[0]["friends_allowed"] = True
    db.games.docs[0]["status"] = "friends_allowed"
    close_from_friends = client.post(
        f"/admin/games/{gid}/registration/toggle",
        json={"closed": True},
        headers=auth_headers_for(manager),
    )
    assert close_from_friends.status_code == 200
    assert close_from_friends.json() == {"status": "registration_closed"}

    reopen_friends_res = client.post(
        f"/admin/games/{gid}/registration/toggle",
        json={"closed": False},
        headers=auth_headers_for(manager),
    )
    assert reopen_friends_res.status_code == 200, reopen_friends_res.text
    assert reopen_friends_res.json() == {"status": "friends_allowed"}

    # 4. Close from full and reopen when confirmed_count >= max_players -> full
    for idx in range(2):
        db.participants.docs.append(
            {
                "_id": ObjectId(),
                "game_id": game["_id"],
                "user_id": ObjectId(),
                "type": "player",
                "status": "confirmed",
                "position": idx + 1,
                "display_name": f"Confirmed {idx + 1}",
            }
        )
    db.games.docs[0]["status"] = "full"
    close_from_full = client.post(
        f"/admin/games/{gid}/registration/toggle",
        json={"closed": True},
        headers=auth_headers_for(manager),
    )
    assert close_from_full.status_code == 200
    assert close_from_full.json() == {"status": "registration_closed"}

    reopen_full_res = client.post(
        f"/admin/games/{gid}/registration/toggle",
        json={"closed": False},
        headers=auth_headers_for(manager),
    )
    assert reopen_full_res.status_code == 200, reopen_full_res.text
    assert reopen_full_res.json() == {"status": "full"}

    # 5. Rejected with 400 in post-registration/terminal statuses
    for blocked_status in ("game_started", "finished", "payment_collection", "closed", "cancelled"):
        db.games.docs[0]["status"] = blocked_status
        for closed_flag in (True, False):
            bad_res = client.post(
                f"/admin/games/{gid}/registration/toggle",
                json={"closed": closed_flag},
                headers=auth_headers_for(manager),
            )
            assert bad_res.status_code == 400, f"Expected 400 for status={blocked_status}, closed={closed_flag}"


def test_get_game_detail_preserves_not_played_in_finished_status(api_env):
    client = api_env.client
    db = api_env.db

    manager = seed_user(db, display_name="Game Manager", email="mgr-fin@example.com")
    played_user = seed_user(db, display_name="Played User", email="played-fin@example.com")
    absent_user = seed_user(db, display_name="Absent User", email="absent-fin@example.com")

    now = datetime.now(timezone.utc)
    game = _seed_game(
        db,
        title="Finished Match",
        created_by=manager["_id"],
        start_at=now - timedelta(hours=2),
        status="finished",
        max_players=10,
    )
    gid = str(game["_id"])

    played_part = {
        "_id": ObjectId(),
        "game_id": game["_id"],
        "user_id": played_user["_id"],
        "type": "player",
        "status": "confirmed",
        "position": 1,
        "display_name": "Played User",
    }
    absent_part = {
        "_id": ObjectId(),
        "game_id": game["_id"],
        "user_id": absent_user["_id"],
        "type": "player",
        "status": "confirmed",
        "position": 2,
        "display_name": "Absent User",
    }
    db.participants.docs.extend([played_part, absent_part])

    mark_res = client.patch(
        f"/admin/games/{gid}/participants/{absent_part['_id']}",
        json={"payment_status": "not_played"},
        headers=auth_headers_for(manager),
    )
    assert mark_res.status_code == 200, mark_res.text

    detail_res = client.get(f"/games/{gid}", headers=auth_headers_for(manager))
    assert detail_res.status_code == 200, detail_res.text
    by_id = {p["id"]: p for p in detail_res.json()["participants"]}

    assert by_id[str(absent_part["_id"])]["payment_status"] == "not_played"
    assert by_id[str(played_part["_id"])]["payment_status"] == "unpaid"

