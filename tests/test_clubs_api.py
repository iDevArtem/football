from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.api.auth import create_access_token
from app.config.settings import Settings, get_settings
from app.main import app
from app.repositories.chats import ChatRepository
from app.repositories.club_invites import ClubInviteRepository
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.users import UserRepository

JWT_SECRET = "test-jwt-secret-key-at-least-32-chars-long"
BOT_TOKEN = "123456789:ABCdefGHIjklMNOpqrSTUvwxYZ"


class InMemoryCollection:
    """Async MongoDB collection double supporting filters, $expr/$lt, $inc, $addToSet, $pull, sort/skip/limit."""

    def __init__(self, unique_fields: tuple[str | tuple[str, ...], ...] = ()):
        self.docs: list[dict] = []
        self.unique_fields = unique_fields

    @staticmethod
    def _resolve_expr_operand(doc: dict, operand):
        if isinstance(operand, str) and operand.startswith("$"):
            return doc.get(operand[1:])
        return operand

    def _matches(self, doc: dict, flt: dict) -> bool:
        for key, val in flt.items():
            if key == "$and":
                if not all(self._matches(doc, sub) for sub in val):
                    return False
                continue
            if key == "$or":
                if not any(self._matches(doc, sub) for sub in val):
                    return False
                continue
            if key == "$expr":
                if "$lt" in val:
                    left_op, right_op = val["$lt"]
                    left = self._resolve_expr_operand(doc, left_op)
                    right = self._resolve_expr_operand(doc, right_op)
                    if left is None or right is None or not (left < right):
                        return False
                    continue
                raise NotImplementedError(f"Unsupported $expr: {val}")

            doc_val = doc.get(key)
            if isinstance(val, dict):
                if "$exists" in val:
                    exists = key in doc
                    if exists != bool(val["$exists"]):
                        return False
                if "$in" in val:
                    if isinstance(doc_val, list):
                        if not any(item in val["$in"] for item in doc_val):
                            return False
                    elif doc_val not in val["$in"]:
                        return False
                if "$gt" in val:
                    if doc_val is None or not (doc_val > val["$gt"]):
                        return False
                if "$ne" in val:
                    if doc_val == val["$ne"]:
                        return False
                if "$regex" in val:
                    import re

                    flags = re.IGNORECASE if "i" in val.get("$options", "") else 0
                    if not isinstance(doc_val, str) or re.search(val["$regex"], doc_val, flags) is None:
                        return False
            else:
                if isinstance(doc_val, list):
                    if val not in doc_val and doc_val != val:
                        return False
                elif doc_val != val:
                    return False
        return True

    def _check_unique(self, candidate: dict, exclude_id: ObjectId | None = None) -> None:
        for spec in self.unique_fields:
            fields = (spec,) if isinstance(spec, str) else spec
            vals = tuple(candidate.get(f) for f in fields)
            if any(v is None for v in vals):
                continue
            for existing in self.docs:
                if exclude_id is not None and existing.get("_id") == exclude_id:
                    continue
                if tuple(existing.get(f) for f in fields) == vals:
                    raise DuplicateKeyError(f"Duplicate key on {fields}: {vals!r}")

    def _apply_update(self, target: dict, update: dict, is_insert: bool = False) -> None:
        if is_insert:
            for k, v in update.get("$setOnInsert", {}).items():
                target[k] = list(v) if isinstance(v, list) else v
        for k, v in update.get("$set", {}).items():
            target[k] = list(v) if isinstance(v, list) else v
        for k in update.get("$unset", {}):
            target.pop(k, None)
        for k, inc in update.get("$inc", {}).items():
            target[k] = (target.get(k) or 0) + inc
        for k, item in update.get("$addToSet", {}).items():
            arr = target.setdefault(k, [])
            if item not in arr:
                arr.append(item)
        for k, item in update.get("$pull", {}).items():
            arr = target.get(k)
            if isinstance(arr, list):
                target[k] = [x for x in arr if x != item]

    async def insert_one(self, doc: dict):
        stored = {k: (list(v) if isinstance(v, list) else v) for k, v in doc.items()}
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._check_unique(stored)
        self.docs.append(stored)
        doc["_id"] = stored["_id"]
        return SimpleNamespace(inserted_id=stored["_id"])

    async def find_one(self, flt: dict):
        for doc in self.docs:
            if self._matches(doc, flt):
                return dict(doc)
        return None

    async def count_documents(self, flt: dict) -> int:
        return sum(1 for doc in self.docs if self._matches(doc, flt))

    def find(self, flt: dict):
        matched = [dict(doc) for doc in self.docs if self._matches(doc, flt)]

        class _Cursor:
            def __init__(self, items):
                self._items = items
                self._idx = 0

            def sort(self, field, direction=1):
                reverse = direction == -1
                self._items.sort(
                    key=lambda d: (d.get(field) is None, d.get(field)),
                    reverse=reverse,
                )
                return self

            def skip(self, count: int):
                self._items = self._items[count:]
                return self

            def limit(self, count: int):
                self._items = self._items[:count]
                return self

            def __aiter__(self):
                return self

            async def __anext__(self):
                if self._idx >= len(self._items):
                    raise StopAsyncIteration
                item = self._items[self._idx]
                self._idx += 1
                return item

        return _Cursor(matched)

    async def update_one(self, flt: dict, update: dict, upsert: bool = False):
        target = None
        for doc in self.docs:
            if self._matches(doc, flt):
                target = doc
                break
        if target is None:
            if not upsert:
                return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=None)
            new_doc = {"_id": ObjectId()}
            for k, v in flt.items():
                if not isinstance(k, str) or k.startswith("$") or isinstance(v, dict):
                    continue
                new_doc[k] = v
            self._apply_update(new_doc, update, is_insert=True)
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=new_doc["_id"])

        candidate = dict(target)
        self._apply_update(candidate, update)
        self._check_unique(candidate, exclude_id=target["_id"])
        self._apply_update(target, update)
        return SimpleNamespace(matched_count=1, modified_count=1, upserted_id=None)

    async def find_one_and_update(
        self,
        flt: dict,
        update: dict,
        upsert: bool = False,
        return_document=ReturnDocument.BEFORE,
    ):
        target = None
        for doc in self.docs:
            if self._matches(doc, flt):
                target = doc
                break
        if target is None:
            return None
        before = dict(target)
        candidate = dict(target)
        self._apply_update(candidate, update)
        self._check_unique(candidate, exclude_id=target["_id"])
        self._apply_update(target, update)
        return dict(target) if return_document == ReturnDocument.AFTER else before


def make_fake_db():
    return SimpleNamespace(
        users=InMemoryCollection(unique_fields=("username", "email", "google_id", "telegram_id")),
        clubs=InMemoryCollection(unique_fields=("slug",)),
        club_memberships=InMemoryCollection(unique_fields=(("club_id", "user_id"),)),
        club_invites=InMemoryCollection(unique_fields=("token",)),
        chats=InMemoryCollection(unique_fields=("chat_id",)),
    )


def make_test_settings() -> Settings:
    return Settings(
        bot_token=BOT_TOKEN,
        bot_username="mini_football_robot",
        webapp_url="https://football.idev.wtf",
        jwt_secret=JWT_SECRET,
        admin_telegram_ids="999",
        allow_insecure_defaults=True,
    )


@pytest.fixture
def clubs_api_env():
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


def _auth_header(user_doc: dict) -> dict[str, str]:
    token = create_access_token(
        user_doc["_id"],
        bool(user_doc.get("is_super_admin", False)),
        JWT_SECRET,
    )
    return {"Authorization": f"Bearer {token}"}


async def _create_user(
    user_repo: UserRepository,
    *,
    email: str,
    display_name: str,
    email_verified: bool = True,
    telegram_id: int | None = None,
    telegram_username: str | None = None,
) -> dict:
    user = await user_repo.create_email_user(
        email=email,
        password_hash="hashed",
        display_name=display_name,
    )
    if email_verified:
        user = await user_repo.mark_email_verified(user["_id"])
    if telegram_id is not None:
        user = await user_repo.link_telegram(user["_id"], telegram_id, telegram_username)
    return user


@pytest.mark.asyncio
async def test_create_club_requires_verified_user_and_grants_owner_player(clubs_api_env):
    client, fake_db, _ = clubs_api_env
    user_repo = UserRepository(fake_db)

    unverified = await _create_user(
        user_repo,
        email="unverified@example.com",
        display_name="Неподтвержденный",
        email_verified=False,
    )
    verified = await _create_user(
        user_repo,
        email="verified@example.com",
        display_name="Основатель Клуба",
        email_verified=True,
    )

    # Unauthenticated -> 401
    unauth_resp = client.post("/clubs", json={"name": "FC Podil"})
    assert unauth_resp.status_code == 401

    # Unverified email user -> 403 EMAIL_NOT_VERIFIED
    unverified_resp = client.post(
        "/clubs",
        json={"name": "FC Podil"},
        headers=_auth_header(unverified),
    )
    assert unverified_resp.status_code == 403
    assert unverified_resp.json()["detail"] == "EMAIL_NOT_VERIFIED"

    # Login-only user (no email, no Telegram/Google) -> 403 CONTACT_VERIFICATION_REQUIRED
    login_only = await user_repo.create_login_user("login_only_club", "hashed")
    login_only_resp = client.post(
        "/clubs",
        json={"name": "FC Login Only"},
        headers=_auth_header(login_only),
    )
    assert login_only_resp.status_code == 403
    assert login_only_resp.json()["detail"] == "CONTACT_VERIFICATION_REQUIRED"

    # Verified user -> 201 with generated slug and roles=["owner", "player"]
    resp = client.post(
        "/clubs",
        json={
            "name": "ФК Поділ",
            "city": "Киев",
            "description": "Вечерний мини-футбол 5х5",
            "visibility": "public",
        },
        headers=_auth_header(verified),
    )
    assert resp.status_code == 201
    data = resp.json()
    assert data["name"] == "ФК Поділ"
    assert data["slug"] == "fk-podil"
    assert data["city"] == "Киев"
    assert data["visibility"] == "public"
    assert data["my_roles"] == ["owner", "player"]
    assert data["my_status"] == "active"

    # Membership persisted in DB
    mem = await ClubMembershipRepository(fake_db).get(data["id"], verified["_id"])
    assert mem is not None
    assert mem["status"] == "active"
    assert mem["roles"] == ["owner", "player"]
    assert mem["joined_via"] == "creator"

    # Static /clubs/my must not be shadowed by /{club_id_or_slug}
    my_resp = client.get("/clubs/my", headers=_auth_header(verified))
    assert my_resp.status_code == 200
    my_clubs = my_resp.json()
    assert len(my_clubs) == 1
    assert my_clubs[0]["id"] == data["id"]
    assert my_clubs[0]["roles"] == ["owner", "player"]


@pytest.mark.asyncio
async def test_public_vs_private_club_visibility_and_join_request_flow(clubs_api_env):
    client, fake_db, _ = clubs_api_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    owner = await _create_user(
        user_repo,
        email="owner@example.com",
        display_name="Owner",
    )
    manager = await _create_user(
        user_repo,
        email="manager@example.com",
        display_name="Manager",
    )
    applicant = await _create_user(
        user_repo,
        email="applicant@example.com",
        display_name="Аппликант",
        telegram_id=555001,
        telegram_username="secret_applicant_tg",
    )
    await user_repo.update_profile(
        applicant["_id"],
        {"player_profile": {"primary_position": "MID", "secondary_positions": ["FWD"], "preferred_foot": "left"}},
    )
    outsider = await _create_user(
        user_repo,
        email="outsider@example.com",
        display_name="Outsider",
    )

    pub_club = await club_repo.create_club(
        name="Public FC",
        created_by=owner["_id"],
        city="Kyiv",
        visibility="public",
    )
    priv_club = await club_repo.create_club(
        name="Private FC",
        created_by=owner["_id"],
        city="Lviv",
        visibility="private",
    )
    for c in (pub_club, priv_club):
        await mem_repo.create_membership(c["_id"], owner["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(pub_club["_id"], manager["_id"], ["manager", "player"], "active", "invite")

    # GET /clubs returns only public clubs
    list_resp = client.get("/clubs")
    assert list_resp.status_code == 200
    listed_ids = [c["id"] for c in list_resp.json()]
    assert listed_ids == [str(pub_club["_id"])]

    # GET /clubs/{private_slug} returns 404 to outsiders, 200 to members
    assert client.get(f"/clubs/{priv_club['slug']}").status_code == 404
    assert client.get(f"/clubs/{priv_club['slug']}", headers=_auth_header(outsider)).status_code == 404
    priv_owner_resp = client.get(f"/clubs/{priv_club['slug']}", headers=_auth_header(owner))
    assert priv_owner_resp.status_code == 200
    assert priv_owner_resp.json()["id"] == str(priv_club["_id"])

    # Outsider cannot view public club's settings or members list
    pub_outsider_resp = client.get(f"/clubs/{pub_club['slug']}", headers=_auth_header(outsider))
    assert pub_outsider_resp.status_code == 200
    assert "default_hourly_rate" not in pub_outsider_resp.json()
    assert client.get(f"/clubs/{pub_club['_id']}/members", headers=_auth_header(outsider)).status_code == 403

    # Private club rejects join-request
    priv_req_resp = client.post(
        f"/clubs/{priv_club['_id']}/join-request",
        headers=_auth_header(applicant),
    )
    assert priv_req_resp.status_code == 403

    # Applicant submits join-request to public club -> pending
    join_resp = client.post(
        f"/clubs/{pub_club['_id']}/join-request",
        headers=_auth_header(applicant),
    )
    assert join_resp.status_code == 201
    req_data = join_resp.json()
    assert req_data["status"] == "pending"
    membership_id = req_data["id"]

    # Non-manager cannot view requests
    assert client.get(f"/clubs/{pub_club['_id']}/requests", headers=_auth_header(outsider)).status_code == 403

    # Manager lists pending requests -> no private contact fields leaked
    reqs_resp = client.get(f"/clubs/{pub_club['_id']}/requests", headers=_auth_header(manager))
    assert reqs_resp.status_code == 200
    reqs_list = reqs_resp.json()
    assert len(reqs_list) == 1
    item = reqs_list[0]
    assert item["id"] == membership_id
    assert item["user_id"] == str(applicant["_id"])
    assert item["display_name"] == "Аппликант"
    assert item["player_profile"]["primary_position"] == "MID"
    for forbidden_key in ("email", "telegram_id", "telegram_username", "password_hash", "google_id"):
        assert forbidden_key not in item

    # Manager approves -> active with ["player"], triggers DM notification hook
    with patch("app.api.routers.clubs.trigger_dm_notification") as mock_dm:
        approve_resp = client.post(
            f"/clubs/{pub_club['_id']}/requests/{membership_id}/approve",
            headers=_auth_header(manager),
        )
    assert approve_resp.status_code == 200
    approved = approve_resp.json()
    assert approved["status"] == "active"
    assert approved["roles"] == ["player"]
    assert mock_dm.call_count == 1
    assert str(mock_dm.call_args.args[0]) == str(applicant["_id"])

    # Now applicant can list members, and member list omits sensitive fields
    members_resp = client.get(f"/clubs/{pub_club['_id']}/members", headers=_auth_header(applicant))
    assert members_resp.status_code == 200
    members = members_resp.json()
    assert len(members) == 3
    for m in members:
        for forbidden_key in ("email", "telegram_id", "telegram_username", "password_hash", "google_id"):
            assert forbidden_key not in m


@pytest.mark.asyncio
async def test_invite_preview_accept_and_idempotency(clubs_api_env):
    client, fake_db, _ = clubs_api_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    owner = await _create_user(
        user_repo,
        email="owner_inv@example.com",
        display_name="Owner",
    )
    coach_user = await _create_user(
        user_repo,
        email="coach_inv@example.com",
        display_name="Coach Candidate",
    )
    late_user = await _create_user(
        user_repo,
        email="late_inv@example.com",
        display_name="Late User",
    )

    club = await club_repo.create_club(
        name="Invite FC",
        created_by=owner["_id"],
        city="Odesa",
        visibility="private",
    )
    await mem_repo.create_membership(club["_id"], owner["_id"], ["owner", "player"], "active", "creator")

    # Owner creates invite with default_roles=["coach"], max_uses=1
    create_inv = client.post(
        f"/clubs/{club['_id']}/invites",
        json={"default_roles": ["coach"], "max_uses": 1},
        headers=_auth_header(owner),
    )
    assert create_inv.status_code == 201
    token = create_inv.json()["token"]

    # GET /clubs/invites/{token} works WITHOUT auth and exposes club name/roles only
    preview_resp = client.get(f"/clubs/invites/{token}")
    assert preview_resp.status_code == 200
    preview = preview_resp.json()
    assert preview["club_name"] == "Invite FC"
    assert preview["default_roles"] == ["coach"]
    assert preview["club_city"] == "Odesa"
    assert "members" not in preview
    assert "default_hourly_rate" not in preview

    # POST /clubs/invites/{token}/accept enrolls user with default_roles=["coach"]
    accept_resp = client.post(
        f"/clubs/invites/{token}/accept",
        headers=_auth_header(coach_user),
    )
    assert accept_resp.status_code == 200
    assert accept_resp.json()["membership"]["roles"] == ["coach"]
    assert accept_resp.json()["membership"]["status"] == "active"

    inv_after_first = await ClubInviteRepository(fake_db).get_by_token(token)
    assert inv_after_first["uses_count"] == 1

    # Already-active member calling accept again returns 200 idempotently without incrementing uses_count
    idempotent_resp = client.post(
        f"/clubs/invites/{token}/accept",
        headers=_auth_header(coach_user),
    )
    assert idempotent_resp.status_code == 200
    assert idempotent_resp.json()["membership"]["roles"] == ["coach"]
    inv_after_second = await ClubInviteRepository(fake_db).get_by_token(token)
    assert inv_after_second["uses_count"] == 1

    # New user calling accept on exhausted invite -> 410 Gone
    exhausted_resp = client.post(
        f"/clubs/invites/{token}/accept",
        headers=_auth_header(late_user),
    )
    assert exhausted_resp.status_code == 410


@pytest.mark.asyncio
async def test_member_role_updates_and_last_owner_protection(clubs_api_env):
    client, fake_db, _ = clubs_api_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    owner = await _create_user(
        user_repo,
        email="owner_r@example.com",
        display_name="Owner",
    )
    manager = await _create_user(
        user_repo,
        email="manager_r@example.com",
        display_name="Manager",
    )
    player = await _create_user(
        user_repo,
        email="player_r@example.com",
        display_name="Player",
    )

    club = await club_repo.create_club(name="Roles FC", created_by=owner["_id"])
    await mem_repo.create_membership(club["_id"], owner["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], manager["_id"], ["manager", "player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], player["_id"], ["player"], "active", "invite")

    # Manager can assign ["coach", "player"]
    with patch("app.api.routers.clubs.trigger_dm_notification") as mock_dm:
        ok_resp = client.patch(
            f"/clubs/{club['_id']}/members/{player['_id']}",
            json={"roles": ["coach", "player"]},
            headers=_auth_header(manager),
        )
    assert ok_resp.status_code == 200
    assert ok_resp.json()["roles"] == ["coach", "player"]
    assert mock_dm.call_count == 1

    # Manager gets 403 when trying to assign ["manager"]
    forbidden_resp = client.patch(
        f"/clubs/{club['_id']}/members/{player['_id']}",
        json={"roles": ["manager"]},
        headers=_auth_header(manager),
    )
    assert forbidden_resp.status_code == 403

    # Sole owner demoting self -> 400
    demote_resp = client.patch(
        f"/clubs/{club['_id']}/members/{owner['_id']}",
        json={"roles": ["player"]},
        headers=_auth_header(owner),
    )
    assert demote_resp.status_code == 400

    # Sole owner leaving club -> 400
    leave_resp = client.delete(
        f"/clubs/{club['_id']}/members/{owner['_id']}",
        headers=_auth_header(owner),
    )
    assert leave_resp.status_code == 400


@pytest.mark.asyncio
async def test_club_chat_linking_and_conflict(clubs_api_env):
    client, fake_db, _ = clubs_api_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)
    chat_repo = ChatRepository(fake_db)

    owner = await _create_user(
        user_repo,
        email="owner_c@example.com",
        display_name="Owner",
    )
    club_a = await club_repo.create_club(name="Club A", created_by=owner["_id"])
    club_b = await club_repo.create_club(name="Club B", created_by=owner["_id"])
    await mem_repo.create_membership(club_a["_id"], owner["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club_b["_id"], owner["_id"], ["owner", "player"], "active", "creator")

    await chat_repo.upsert_chat(-100111, "Podil Chat 1", "supergroup", added_by=owner["_id"])
    await chat_repo.upsert_chat(-100222, "Podil Chat 2", "supergroup", added_by=owner["_id"])

    # Available chats before linking
    chats_before = client.get(f"/clubs/{club_a['_id']}/chats", headers=_auth_header(owner))
    assert chats_before.status_code == 200
    assert chats_before.json()["linked_chats"] == []
    assert len(chats_before.json()["available_chats"]) == 2

    # Owner links 2 Telegram chats to Club A
    link1 = client.post(
        f"/clubs/{club_a['_id']}/chats",
        json={"chat_id": -100111},
        headers=_auth_header(owner),
    )
    link2 = client.post(
        f"/clubs/{club_a['_id']}/chats",
        json={"chat_id": -100222},
        headers=_auth_header(owner),
    )
    assert link1.status_code == 200
    assert link2.status_code == 200

    chats_after = client.get(f"/clubs/{club_a['_id']}/chats", headers=_auth_header(owner))
    assert chats_after.status_code == 200
    assert [c["chat_id"] for c in chats_after.json()["linked_chats"]] == [-100111, -100222]
    assert chats_after.json()["available_chats"] == []

    # Linking chat already bound to Club A to Club B -> 409 Conflict
    conflict_resp = client.post(
        f"/clubs/{club_b['_id']}/chats",
        json={"chat_id": -100111},
        headers=_auth_header(owner),
    )
    assert conflict_resp.status_code == 409

    # Unlinking from Club A succeeds and allows linking to Club B
    unlink_resp = client.delete(
        f"/clubs/{club_a['_id']}/chats/-100111",
        headers=_auth_header(owner),
    )
    assert unlink_resp.status_code == 200

    relink_resp = client.post(
        f"/clubs/{club_b['_id']}/chats",
        json={"chat_id": -100111},
        headers=_auth_header(owner),
    )
    assert relink_resp.status_code == 200
    assert relink_resp.json()["club_id"] == str(club_b["_id"])


@pytest.mark.asyncio
async def test_club_settings_archive_invites_and_reject_flow(clubs_api_env):
    client, fake_db, _ = clubs_api_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    owner = await _create_user(
        user_repo,
        email="owner_s@example.com",
        display_name="Owner",
    )
    manager = await _create_user(
        user_repo,
        email="manager_s@example.com",
        display_name="Manager",
    )
    banned_user = await _create_user(
        user_repo,
        email="banned_s@example.com",
        display_name="Banned",
    )
    pending_user = await _create_user(
        user_repo,
        email="pending_s@example.com",
        display_name="Pending",
    )

    club = await club_repo.create_club(name="Settings FC", created_by=owner["_id"])
    other_club = await club_repo.create_club(name="Other FC", slug="other-fc", created_by=owner["_id"])
    await mem_repo.create_membership(club["_id"], owner["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], manager["_id"], ["manager", "player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], banned_user["_id"], ["player"], "banned", "request")
    pending_mem = await mem_repo.create_membership(club["_id"], pending_user["_id"], [], "pending", "request")

    # Manager cannot edit club settings or archive club -> 403
    assert (
        client.patch(
            f"/clubs/{club['_id']}",
            json={"city": "Dnipro"},
            headers=_auth_header(manager),
        ).status_code
        == 403
    )
    assert client.delete(f"/clubs/{club['_id']}", headers=_auth_header(manager)).status_code == 403

    # Owner updates club settings -> 200; slug collision -> 409
    patch_resp = client.patch(
        f"/clubs/{club['_id']}",
        json={"city": "Dnipro", "default_hourly_rate": 800},
        headers=_auth_header(owner),
    )
    assert patch_resp.status_code == 200
    assert patch_resp.json()["city"] == "Dnipro"
    assert patch_resp.json()["default_hourly_rate"] == 800

    slug_conflict = client.patch(
        f"/clubs/{club['_id']}",
        json={"slug": "other-fc"},
        headers=_auth_header(owner),
    )
    assert slug_conflict.status_code == 409

    # Manager cannot create invite with manager role -> 403; can create player invite -> 201
    assert (
        client.post(
            f"/clubs/{club['_id']}/invites",
            json={"default_roles": ["manager"]},
            headers=_auth_header(manager),
        ).status_code
        == 403
    )
    inv_resp = client.post(
        f"/clubs/{club['_id']}/invites",
        json={"default_roles": ["coach", "player"]},
        headers=_auth_header(manager),
    )
    assert inv_resp.status_code == 201
    inv_id = inv_resp.json()["id"]
    inv_token = inv_resp.json()["token"]

    # List active invites
    list_inv = client.get(f"/clubs/{club['_id']}/invites", headers=_auth_header(manager))
    assert list_inv.status_code == 200
    assert len(list_inv.json()) == 1

    # Banned user cannot accept invite -> 403 without consuming invite
    banned_resp = client.post(
        f"/clubs/invites/{inv_token}/accept",
        headers=_auth_header(banned_user),
    )
    assert banned_resp.status_code == 403
    assert (await ClubInviteRepository(fake_db).get_by_token(inv_token))["uses_count"] == 0

    # Pending user accepting invite upgrades to active with invite's default_roles
    upgrade_resp = client.post(
        f"/clubs/invites/{inv_token}/accept",
        headers=_auth_header(pending_user),
    )
    assert upgrade_resp.status_code == 200
    assert upgrade_resp.json()["membership"]["status"] == "active"
    assert upgrade_resp.json()["membership"]["roles"] == ["coach", "player"]

    # Revoke invite -> 410 on preview
    del_inv = client.delete(
        f"/clubs/{club['_id']}/invites/{inv_id}",
        headers=_auth_header(manager),
    )
    assert del_inv.status_code == 200
    assert client.get(f"/clubs/invites/{inv_token}").status_code == 410

    # Reject a new pending request triggers DM hook
    applicant2 = await _create_user(
        user_repo,
        email="app2@example.com",
        display_name="App2",
    )
    req2 = client.post(f"/clubs/{club['_id']}/join-request", headers=_auth_header(applicant2))
    assert req2.status_code == 201
    with patch("app.api.routers.clubs.trigger_dm_notification") as mock_dm:
        rej_resp = client.post(
            f"/clubs/{club['_id']}/requests/{req2.json()['id']}/reject",
            headers=_auth_header(manager),
        )
    assert rej_resp.status_code == 200
    assert rej_resp.json()["status"] == "rejected"
    assert mock_dm.call_count == 1

    # Archive club -> 404 afterwards
    del_club = client.delete(f"/clubs/{club['_id']}", headers=_auth_header(owner))
    assert del_club.status_code == 200
    assert client.get(f"/clubs/{club['_id']}", headers=_auth_header(owner)).status_code == 404
    assert all(c["id"] != str(club["_id"]) for c in client.get("/clubs").json())

