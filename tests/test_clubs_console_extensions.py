from unittest.mock import patch

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

from app.config.settings import get_settings
from app.main import app
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.users import UserRepository
from tests.test_clubs_api import (
    _auth_header,
    _create_user,
    make_fake_db,
    make_test_settings,
)

FORBIDDEN_MEMBER_FIELDS = (
    "email",
    "telegram_id",
    "telegram_username",
    "password_hash",
    "google_id",
)


@pytest.fixture
def clubs_env():
    fake_db = make_fake_db()
    test_settings = make_test_settings()
    app.dependency_overrides[get_settings] = lambda: test_settings
    with (
        patch("app.db.mongo.get_db", return_value=fake_db),
        patch("app.api.dependencies.get_db", return_value=fake_db),
    ):
        client = TestClient(app)
        yield client, fake_db, test_settings
    app.dependency_overrides.clear()


@pytest.mark.asyncio
async def test_withdraw_pending_join_request_succeeds_and_rejects_active_or_banned(clubs_env):
    client, fake_db, _ = clubs_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    owner = await _create_user(user_repo, email="owner_w@example.com", display_name="Owner")
    pending_user = await _create_user(user_repo, email="pending_w@example.com", display_name="Pending")
    active_user = await _create_user(user_repo, email="active_w@example.com", display_name="Active")
    banned_user = await _create_user(user_repo, email="banned_w@example.com", display_name="Banned")
    rejected_user = await _create_user(user_repo, email="rejected_w@example.com", display_name="Rejected")
    outsider = await _create_user(user_repo, email="outsider_w@example.com", display_name="Outsider")

    club = await club_repo.create_club(
        name="Withdraw FC",
        created_by=owner["_id"],
        visibility="public",
    )
    archived_club = await club_repo.create_club(
        name="Archived Withdraw FC",
        created_by=owner["_id"],
        visibility="public",
    )
    await club_repo.archive_club(archived_club["_id"])

    await mem_repo.create_membership(club["_id"], owner["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], pending_user["_id"], [], "pending", "request")
    await mem_repo.create_membership(club["_id"], active_user["_id"], ["player"], "active", "request")
    await mem_repo.create_membership(club["_id"], banned_user["_id"], ["player"], "banned", "request")
    await mem_repo.create_membership(club["_id"], rejected_user["_id"], [], "rejected", "request")

    # Unauthenticated -> 401
    assert client.delete(f"/clubs/{club['_id']}/join-request").status_code == 401

    # Invalid club_id -> 400; archived/missing club -> 404
    assert (
        client.delete("/clubs/not-an-object-id/join-request", headers=_auth_header(pending_user)).status_code
        == 400
    )
    assert (
        client.delete(f"/clubs/{archived_club['_id']}/join-request", headers=_auth_header(pending_user)).status_code
        == 404
    )
    assert (
        client.delete(f"/clubs/{ObjectId()}/join-request", headers=_auth_header(pending_user)).status_code
        == 404
    )

    # Pending user withdraws request -> 200 and DB membership transitions to left with [] roles
    withdraw_resp = client.delete(
        f"/clubs/{club['_id']}/join-request",
        headers=_auth_header(pending_user),
    )
    assert withdraw_resp.status_code == 200
    assert withdraw_resp.json() == {"status": "withdrawn", "club_id": str(club["_id"])}

    updated_pending = await mem_repo.get(club["_id"], pending_user["_id"])
    assert updated_pending is not None
    assert updated_pending["status"] == "left"
    assert updated_pending["roles"] == []

    # Withdrawing again when status is already "left" -> 404
    second_resp = client.delete(
        f"/clubs/{club['_id']}/join-request",
        headers=_auth_header(pending_user),
    )
    assert second_resp.status_code == 404
    assert (await mem_repo.get(club["_id"], pending_user["_id"]))["status"] == "left"

    # After withdrawal, user can submit a fresh join request
    reapply_resp = client.post(
        f"/clubs/{club['_id']}/join-request",
        headers=_auth_header(pending_user),
    )
    assert reapply_resp.status_code == 201
    assert reapply_resp.json()["status"] == "pending"

    # Active, banned, rejected, and non-member users get 404 without altering membership
    for target_user, expected_status, expected_roles in (
        (active_user, "active", ["player"]),
        (banned_user, "banned", ["player"]),
        (rejected_user, "rejected", []),
    ):
        resp = client.delete(
            f"/clubs/{club['_id']}/join-request",
            headers=_auth_header(target_user),
        )
        assert resp.status_code == 404
        mem = await mem_repo.get(club["_id"], target_user["_id"])
        assert mem is not None
        assert mem["status"] == expected_status
        assert mem["roles"] == expected_roles

    outsider_resp = client.delete(
        f"/clubs/{club['_id']}/join-request",
        headers=_auth_header(outsider),
    )
    assert outsider_resp.status_code == 404
    assert await mem_repo.get(club["_id"], outsider["_id"]) is None


@pytest.mark.asyncio
async def test_list_banned_members_requires_manager_or_owner(clubs_env):
    client, fake_db, _ = clubs_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    owner = await _create_user(user_repo, email="owner_b@example.com", display_name="Owner")
    manager = await _create_user(user_repo, email="manager_b@example.com", display_name="Manager")
    coach = await _create_user(user_repo, email="coach_b@example.com", display_name="Coach")
    player = await _create_user(user_repo, email="player_b@example.com", display_name="Player")
    banned1 = await _create_user(
        user_repo,
        email="banned1_b@example.com",
        display_name="Banned One",
        telegram_id=777001,
        telegram_username="secret_banned_one",
    )
    banned2 = await _create_user(user_repo, email="banned2_b@example.com", display_name="Banned Two")
    pending_user = await _create_user(user_repo, email="pending_b@example.com", display_name="Pending")
    left_user = await _create_user(user_repo, email="left_b@example.com", display_name="Left")
    outsider = await _create_user(user_repo, email="outsider_b@example.com", display_name="Outsider")
    super_admin = await _create_user(user_repo, email="sa_b@example.com", display_name="Super Admin")
    await fake_db.users.update_one({"_id": super_admin["_id"]}, {"$set": {"is_super_admin": True}})
    super_admin["is_super_admin"] = True

    club = await club_repo.create_club(name="Banned List FC", created_by=owner["_id"])
    await mem_repo.create_membership(club["_id"], owner["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], manager["_id"], ["manager", "player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], coach["_id"], ["coach", "player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], player["_id"], ["player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], banned1["_id"], ["player"], "banned", "request")
    await mem_repo.create_membership(club["_id"], banned2["_id"], ["player"], "banned", "invite")
    await mem_repo.create_membership(club["_id"], pending_user["_id"], [], "pending", "request")
    await mem_repo.create_membership(club["_id"], left_user["_id"], [], "left", "request")

    # Non-managers cannot view banned members -> 403
    for unauthorized in (player, coach, outsider, pending_user, banned1):
        resp = client.get(
            f"/clubs/{club['_id']}/members?status=banned",
            headers=_auth_header(unauthorized),
        )
        assert resp.status_code == 403

    # Manager, owner, and super_admin get 200 with ONLY banned members and no sensitive fields
    expected_banned_ids = {str(banned1["_id"]), str(banned2["_id"])}
    for authorized in (manager, owner, super_admin):
        resp = client.get(
            f"/clubs/{club['_id']}/members?status=banned",
            headers=_auth_header(authorized),
        )
        assert resp.status_code == 200
        items = resp.json()
        assert {item["user_id"] for item in items} == expected_banned_ids
        assert all(item["status"] == "banned" for item in items)
        for item in items:
            for key in FORBIDDEN_MEMBER_FIELDS:
                assert key not in item

    # Regular player continues to receive active members for ?status=active and default
    expected_active_ids = {
        str(owner["_id"]),
        str(manager["_id"]),
        str(coach["_id"]),
        str(player["_id"]),
    }
    for query in ("", "?status=active"):
        active_resp = client.get(
            f"/clubs/{club['_id']}/members{query}",
            headers=_auth_header(player),
        )
        assert active_resp.status_code == 200
        active_items = active_resp.json()
        assert {item["user_id"] for item in active_items} == expected_active_ids
        assert all(item["status"] == "active" for item in active_items)

    # Invalid status filter -> 422
    invalid_resp = client.get(
        f"/clubs/{club['_id']}/members?status=pending",
        headers=_auth_header(owner),
    )
    assert invalid_resp.status_code == 422


@pytest.mark.asyncio
async def test_unban_member_transitions_banned_to_left_and_enforces_permissions(clubs_env):
    client, fake_db, _ = clubs_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    owner = await _create_user(user_repo, email="owner_u@example.com", display_name="Owner")
    manager = await _create_user(user_repo, email="manager_u@example.com", display_name="Manager")
    coach = await _create_user(user_repo, email="coach_u@example.com", display_name="Coach")
    player = await _create_user(user_repo, email="player_u@example.com", display_name="Player")
    banned1 = await _create_user(user_repo, email="banned1_u@example.com", display_name="Banned One")
    banned2 = await _create_user(user_repo, email="banned2_u@example.com", display_name="Banned Two")
    banned3 = await _create_user(user_repo, email="banned3_u@example.com", display_name="Banned Three")
    pending_user = await _create_user(user_repo, email="pending_u@example.com", display_name="Pending")
    left_user = await _create_user(user_repo, email="left_u@example.com", display_name="Left")
    outsider = await _create_user(user_repo, email="outsider_u@example.com", display_name="Outsider")
    super_admin = await _create_user(user_repo, email="sa_u@example.com", display_name="Super Admin")
    await fake_db.users.update_one({"_id": super_admin["_id"]}, {"$set": {"is_super_admin": True}})
    super_admin["is_super_admin"] = True

    club = await club_repo.create_club(
        name="Unban FC",
        created_by=owner["_id"],
        visibility="public",
    )
    await mem_repo.create_membership(club["_id"], owner["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], manager["_id"], ["manager", "player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], coach["_id"], ["coach", "player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], player["_id"], ["player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], banned1["_id"], ["player"], "banned", "request")
    await mem_repo.create_membership(club["_id"], banned2["_id"], ["player"], "banned", "request")
    await mem_repo.create_membership(club["_id"], banned3["_id"], ["player"], "banned", "request")
    await mem_repo.create_membership(club["_id"], pending_user["_id"], [], "pending", "request")
    await mem_repo.create_membership(club["_id"], left_user["_id"], [], "left", "request")

    # Unauthenticated -> 401
    assert client.post(f"/clubs/{club['_id']}/members/{banned1['_id']}/unban").status_code == 401

    # Regular player, coach, outsider, pending, and banned users get 403 (even for non-banned targets)
    for unauthorized in (player, coach, outsider, pending_user, banned1):
        resp_banned = client.post(
            f"/clubs/{club['_id']}/members/{banned1['_id']}/unban",
            headers=_auth_header(unauthorized),
        )
        assert resp_banned.status_code == 403
        resp_other = client.post(
            f"/clubs/{club['_id']}/members/{player['_id']}/unban",
            headers=_auth_header(unauthorized),
        )
        assert resp_other.status_code == 403

    assert (await mem_repo.get(club["_id"], banned1["_id"]))["status"] == "banned"

    # Manager unbans banned1 -> 200 {"status": "left", ...} and clears roles
    unban_mgr_resp = client.post(
        f"/clubs/{club['_id']}/members/{banned1['_id']}/unban",
        headers=_auth_header(manager),
    )
    assert unban_mgr_resp.status_code == 200
    assert unban_mgr_resp.json() == {
        "status": "left",
        "user_id": str(banned1["_id"]),
        "club_id": str(club["_id"]),
    }

    mem_after = await mem_repo.get(club["_id"], banned1["_id"])
    assert mem_after is not None
    assert mem_after["status"] == "left"
    assert mem_after["roles"] == []

    # Unbanned user no longer appears in ?status=banned
    banned_list = client.get(
        f"/clubs/{club['_id']}/members?status=banned",
        headers=_auth_header(manager),
    )
    assert banned_list.status_code == 200
    assert {item["user_id"] for item in banned_list.json()} == {
        str(banned2["_id"]),
        str(banned3["_id"]),
    }

    # Previously banned user can now submit a new join request
    rejoin_resp = client.post(
        f"/clubs/{club['_id']}/join-request",
        headers=_auth_header(banned1),
    )
    assert rejoin_resp.status_code == 201
    assert rejoin_resp.json()["status"] == "pending"

    # Owner and super_admin can also unban banned members
    unban_owner_resp = client.post(
        f"/clubs/{club['_id']}/members/{banned2['_id']}/unban",
        headers=_auth_header(owner),
    )
    assert unban_owner_resp.status_code == 200
    assert unban_owner_resp.json()["status"] == "left"

    unban_sa_resp = client.post(
        f"/clubs/{club['_id']}/members/{banned3['_id']}/unban",
        headers=_auth_header(super_admin),
    )
    assert unban_sa_resp.status_code == 200
    assert unban_sa_resp.json()["status"] == "left"

    # Unbanning already-unbanned / non-banned / non-member users -> 404
    for non_banned_uid in (banned2["_id"], player["_id"], pending_user["_id"], left_user["_id"], outsider["_id"]):
        resp = client.post(
            f"/clubs/{club['_id']}/members/{non_banned_uid}/unban",
            headers=_auth_header(owner),
        )
        assert resp.status_code == 404

    assert (await mem_repo.get(club["_id"], player["_id"]))["status"] == "active"
    assert (await mem_repo.get(club["_id"], pending_user["_id"]))["status"] == "pending"

    # Invalid user_id -> 400
    assert (
        client.post(
            f"/clubs/{club['_id']}/members/not-valid-oid/unban",
            headers=_auth_header(owner),
        ).status_code
        == 400
    )
