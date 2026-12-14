from datetime import datetime, timedelta, timezone
from types import SimpleNamespace

import pytest
from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.repositories.chats import ChatAlreadyLinkedError, ChatRepository
from app.repositories.club_invites import ClubInviteRepository, InviteExpiredOrExhaustedError
from app.repositories.club_memberships import ClubMembershipRepository, LastOwnerError
from app.repositories.clubs import ClubRepository
from app.services.club_permissions import (
    VALID_CLUB_ROLES,
    can_assign_roles,
    can_create_invite_with_roles,
    can_link_club_chats,
    can_manage_club_games,
    can_manage_club_settings,
    can_manage_requests,
    can_remove_member,
    has_club_role,
)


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
                    raise DuplicateKeyError(f"E11000 duplicate key error on {fields}: {vals!r}")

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

            def skip(self, n: int):
                self._items = self._items[n:]
                return self

            def limit(self, n: int):
                self._items = self._items[:n]
                return self

            def __aiter__(self):
                self._idx = 0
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
                if not k.startswith("$") and not isinstance(v, dict):
                    new_doc[k] = v
            self._apply_update(new_doc, update, is_insert=True)
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=new_doc["_id"])

        candidate = {k: (list(v) if isinstance(v, list) else v) for k, v in target.items()}
        self._apply_update(candidate, update, is_insert=False)
        self._check_unique(candidate, exclude_id=target["_id"])
        self._apply_update(target, update, is_insert=False)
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
            if not upsert:
                return None
            new_doc = {"_id": ObjectId()}
            for k, v in flt.items():
                if not k.startswith("$") and not isinstance(v, dict):
                    new_doc[k] = v
            self._apply_update(new_doc, update, is_insert=True)
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return dict(new_doc) if return_document == ReturnDocument.AFTER else None

        before = dict(target)
        candidate = {k: (list(v) if isinstance(v, list) else v) for k, v in target.items()}
        self._apply_update(candidate, update, is_insert=False)
        self._check_unique(candidate, exclude_id=target["_id"])
        self._apply_update(target, update, is_insert=False)
        return dict(target) if return_document == ReturnDocument.AFTER else before


def _make_fake_db():
    return SimpleNamespace(
        clubs=InMemoryCollection(unique_fields=("slug",)),
        club_memberships=InMemoryCollection(unique_fields=(("club_id", "user_id"),)),
        club_invites=InMemoryCollection(unique_fields=("token",)),
        chats=InMemoryCollection(unique_fields=("chat_id",)),
    )


def test_club_role_permission_matrix():
    assert VALID_CLUB_ROLES == ("owner", "manager", "coach", "player")

    owner_m = {"user_id": ObjectId(), "roles": ["owner", "player"], "status": "active"}
    manager_m = {"user_id": ObjectId(), "roles": ["manager", "player"], "status": "active"}
    coach_m = {"user_id": ObjectId(), "roles": ["coach"], "status": "active"}
    player_m = {"user_id": ObjectId(), "roles": ["player"], "status": "active"}
    pending_owner_m = {"user_id": ObjectId(), "roles": ["owner"], "status": "pending"}

    assert has_club_role(owner_m, ("owner",)) is True
    assert has_club_role(pending_owner_m, ("owner",)) is False
    assert has_club_role(None, ("player",)) is False

    # Owner can do all
    assert can_manage_club_games(owner_m) is True
    assert can_manage_requests(owner_m) is True
    assert can_manage_club_settings(owner_m) is True
    assert can_link_club_chats(owner_m) is True
    assert can_create_invite_with_roles(owner_m, ["player"]) is True
    assert can_create_invite_with_roles(owner_m, ["coach"]) is True
    assert can_create_invite_with_roles(owner_m, ["manager"]) is True
    assert can_create_invite_with_roles(owner_m, ["owner"]) is True
    assert can_assign_roles(owner_m, ["manager", "player"], ["player"]) is True
    assert can_assign_roles(owner_m, ["owner", "player"], ["player"]) is True
    assert can_assign_roles(owner_m, ["player"], ["manager", "player"]) is True
    assert can_remove_member(owner_m, manager_m) is True
    assert can_remove_member(owner_m, player_m) is True

    # Manager: games, requests, chats, player/coach invites & roles, remove player/coach; NOT settings, manager/owner roles or invites, remove manager/owner
    assert can_manage_club_games(manager_m) is True
    assert can_manage_requests(manager_m) is True
    assert can_link_club_chats(manager_m) is True
    assert can_manage_club_settings(manager_m) is False

    assert can_create_invite_with_roles(manager_m, ["player"]) is True
    assert can_create_invite_with_roles(manager_m, ["coach"]) is True
    assert can_create_invite_with_roles(manager_m, ["player", "coach"]) is True
    assert can_create_invite_with_roles(manager_m, ["manager"]) is False
    assert can_create_invite_with_roles(manager_m, ["owner"]) is False
    assert can_create_invite_with_roles(manager_m, ["player", "manager"]) is False
    assert can_create_invite_with_roles(manager_m, []) is False

    assert can_assign_roles(manager_m, ["coach", "player"], ["player"]) is True
    assert can_assign_roles(manager_m, ["player"], None) is True
    assert can_assign_roles(manager_m, ["manager", "player"], ["player"]) is False
    assert can_assign_roles(manager_m, ["owner", "player"], ["player"]) is False
    assert can_assign_roles(manager_m, ["player"], ["manager", "player"]) is False
    assert can_assign_roles(manager_m, ["player"], ["owner", "player"]) is False

    assert can_remove_member(manager_m, player_m) is True
    assert can_remove_member(manager_m, coach_m) is True
    assert can_remove_member(manager_m, {"user_id": ObjectId(), "roles": ["manager"], "status": "active"}) is False
    assert can_remove_member(manager_m, owner_m) is False

    # Coach & player cannot manage
    for m in (coach_m, player_m, pending_owner_m, None):
        assert can_manage_club_games(m) is False
        assert can_manage_requests(m) is False
        assert can_manage_club_settings(m) is False
        assert can_link_club_chats(m) is False
        assert can_create_invite_with_roles(m, ["player"]) is False
        assert can_assign_roles(m, ["player"], None) is False
        assert can_remove_member(m, {"user_id": ObjectId(), "roles": ["player"], "status": "active"}) is False

    # Super admin bypasses club role checks (while still rejecting invalid/empty roles)
    assert can_manage_club_settings(None, is_super_admin=True) is True
    assert can_assign_roles(None, ["owner"], ["player"], is_super_admin=True) is True
    assert can_create_invite_with_roles(None, ["manager"], is_super_admin=True) is True
    assert can_create_invite_with_roles(None, ["invalid"], is_super_admin=True) is False


@pytest.mark.asyncio
async def test_last_owner_guard_blocks_demotion_and_removal():
    db = _make_fake_db()
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)

    owner1_id = ObjectId()
    owner2_id = ObjectId()
    pending_owner_id = ObjectId()

    club = await club_repo.create_club(name="FC Podil", created_by=owner1_id)
    m1 = await mem_repo.create_membership(
        club_id=club["_id"],
        user_id=owner1_id,
        roles=["owner", "player"],
        status="active",
        joined_via="creator",
    )

    # Pending owner must NOT count toward active owners
    await mem_repo.create_membership(
        club_id=club["_id"],
        user_id=pending_owner_id,
        roles=["owner"],
        status="pending",
        joined_via="request",
    )

    with pytest.raises(LastOwnerError):
        await mem_repo.update_roles(club["_id"], owner1_id, ["player"])

    with pytest.raises(LastOwnerError):
        await mem_repo.remove_member(club["_id"], owner1_id)

    with pytest.raises(LastOwnerError):
        await mem_repo.set_status(m1["_id"], "left")

    with pytest.raises(LastOwnerError):
        await mem_repo.set_status(m1["_id"], "active", roles=["player"])

    # Adding a second active owner allows demoting/removing the first
    await mem_repo.create_membership(
        club_id=club["_id"],
        user_id=owner2_id,
        roles=["owner"],
        status="active",
        joined_via="manual",
    )

    updated = await mem_repo.update_roles(club["_id"], owner1_id, ["manager", "player"])
    assert updated["roles"] == ["manager", "player"]

    # Now owner2 is the sole active owner and cannot be removed
    with pytest.raises(LastOwnerError):
        await mem_repo.remove_member(club["_id"], owner2_id)

    # While owner1 (no longer an owner) can be removed
    removed = await mem_repo.remove_member(club["_id"], owner1_id)
    assert removed["status"] == "left"


@pytest.mark.asyncio
async def test_invite_atomic_consumption_respects_max_uses_and_expiry():
    db = _make_fake_db()
    invite_repo = ClubInviteRepository(db)
    club_id = ObjectId()
    creator_id = ObjectId()

    # Single-use invite
    single_invite = await invite_repo.create_invite(
        club_id=club_id,
        created_by=creator_id,
        default_roles=["player"],
        max_uses=1,
        expires_at=datetime.now(timezone.utc) + timedelta(hours=1),
    )
    consumed = await invite_repo.consume_invite(single_invite["token"])
    assert consumed["uses_count"] == 1

    with pytest.raises(InviteExpiredOrExhaustedError):
        await invite_repo.consume_invite(single_invite["token"])

    # Expired invite
    expired_invite = await invite_repo.create_invite(
        club_id=club_id,
        created_by=creator_id,
        default_roles=["coach"],
        max_uses=10,
        expires_at=datetime.now(timezone.utc) - timedelta(seconds=10),
    )
    with pytest.raises(InviteExpiredOrExhaustedError):
        await invite_repo.consume_invite(expired_invite["token"])

    # Revoked invite
    revoked_invite = await invite_repo.create_invite(
        club_id=club_id,
        created_by=creator_id,
        default_roles=["player"],
        max_uses=None,
        expires_at=None,
    )
    assert len(await invite_repo.list_active(club_id)) == 3
    assert await invite_repo.revoke(club_id, revoked_invite["_id"]) is True
    assert await invite_repo.revoke(club_id, revoked_invite["_id"]) is False
    assert len(await invite_repo.list_active(club_id)) == 2
    with pytest.raises(InviteExpiredOrExhaustedError):
        await invite_repo.consume_invite(revoked_invite["token"])

    # Concurrent consumption on max_uses=1 allows exactly 1 winner
    race_invite = await invite_repo.create_invite(
        club_id=club_id,
        created_by=creator_id,
        default_roles=["player"],
        max_uses=1,
    )
    import asyncio
    results = await asyncio.gather(
        invite_repo.consume_invite(race_invite["token"]),
        invite_repo.consume_invite(race_invite["token"]),
        return_exceptions=True,
    )
    successes = [r for r in results if isinstance(r, dict)]
    failures = [r for r in results if isinstance(r, InviteExpiredOrExhaustedError)]
    assert len(successes) == 1
    assert len(failures) == 1


@pytest.mark.asyncio
async def test_chat_linking_one_chat_max_one_club_and_one_club_many_chats():
    db = _make_fake_db()
    chat_repo = ChatRepository(db)
    club_a = ObjectId()
    club_b = ObjectId()
    user_oid = ObjectId()

    await chat_repo.upsert_chat(-1001, "Podil Chat 1", "supergroup", added_by=user_oid)
    await chat_repo.upsert_chat(-1002, "Podil Chat 2", "supergroup", added_by=user_oid)

    chat1 = await chat_repo.get_by_chat_id(-1001)
    assert chat1 is not None
    assert chat1["added_by"] == user_oid
    assert chat1["member_user_ids"] == [user_oid]

    linked1 = await chat_repo.link_to_club(-1001, club_a)
    linked2 = await chat_repo.link_to_club(-1002, club_a)
    assert linked1["club_id"] == club_a
    assert linked2["club_id"] == club_a

    # Idempotent re-link to same club succeeds
    relinked = await chat_repo.link_to_club(-1001, club_a)
    assert relinked["club_id"] == club_a

    club_a_chats = await chat_repo.list_by_club(club_a)
    assert [c["chat_id"] for c in club_a_chats] == [-1001, -1002]

    # Linking already-linked chat to another club fails
    with pytest.raises(ChatAlreadyLinkedError):
        await chat_repo.link_to_club(-1001, club_b)

    # Unlinking from Club A allows linking to Club B
    assert await chat_repo.unlink_from_club(-1001, club_a) is True
    assert [c["chat_id"] for c in await chat_repo.list_by_club(club_a)] == [-1002]

    linked_b = await chat_repo.link_to_club(-1001, club_b)
    assert linked_b["club_id"] == club_b


@pytest.mark.asyncio
async def test_shared_club_ids_only_counts_active_memberships():
    db = _make_fake_db()
    mem_repo = ClubMembershipRepository(db)

    user_a = ObjectId()
    user_b = ObjectId()
    user_c = ObjectId()
    club1 = ObjectId()
    club2 = ObjectId()
    club3 = ObjectId()

    # Club 1: both active -> counts
    await mem_repo.create_membership(club1, user_a, ["player"], "active", "invite")
    await mem_repo.create_membership(club1, user_b, ["player"], "active", "invite")

    # Club 2: A active, B pending -> does NOT count
    await mem_repo.create_membership(club2, user_a, ["player"], "active", "invite")
    await mem_repo.create_membership(club2, user_b, ["player"], "pending", "request")

    # Club 3: A left, B active -> does NOT count
    await mem_repo.create_membership(club3, user_a, ["player"], "left", "invite")
    await mem_repo.create_membership(club3, user_b, ["player"], "active", "invite")
    await mem_repo.create_membership(club3, user_c, ["player"], "active", "invite")

    assert await mem_repo.get_shared_club_ids(user_a, user_b) == [club1]
    assert await mem_repo.get_shared_club_ids(user_a, user_c) == []
    assert await mem_repo.list_users_sharing_club_with(user_a, [user_b, user_c]) == {user_b}


@pytest.mark.asyncio
async def test_club_repository_slug_crud_and_public_listing():
    db = _make_fake_db()
    repo = ClubRepository(db)
    owner_id = ObjectId()

    assert ClubRepository.generate_slug("ФК Поділ Київ!") == "fk-podil-kyiv"
    assert ClubRepository.generate_slug("FC Podil") == "fc-podil"

    c1 = await repo.create_club(name="FC Podil", created_by=owner_id, city="Kyiv", visibility="public")
    c2 = await repo.create_club(name="FC Podil", created_by=owner_id, city="Lviv", visibility="public")
    c3 = await repo.create_club(name="Secret Club", created_by=owner_id, city="Kyiv", visibility="private")

    assert c1["slug"] == "fc-podil"
    assert c2["slug"].startswith("fc-podil-")
    assert c2["slug"] != c1["slug"]

    assert (await repo.get_by_id_or_slug(str(c1["_id"])))["_id"] == c1["_id"]
    assert (await repo.get_by_id_or_slug(c1["slug"]))["_id"] == c1["_id"]

    public_all = await repo.list_public()
    assert {c["_id"] for c in public_all} == {c1["_id"], c2["_id"]}
    assert c3["_id"] not in {c["_id"] for c in public_all}

    kyiv_only = await repo.list_public(q="podil", city="kyiv")
    assert [c["_id"] for c in kyiv_only] == [c1["_id"]]

    updated = await repo.update_club(c1["_id"], {"city": "Odesa", "default_hourly_rate": 700})
    assert updated["city"] == "Odesa"
    assert updated["default_hourly_rate"] == 700

    await repo.archive_club(c1["_id"])
    assert (await repo.get_by_id(c1["_id"]))["is_active"] is False
    assert [c["_id"] for c in await repo.list_public()] == [c2["_id"]]
