from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.repositories.chats import ChatRepository
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.services.chat_access import (
    _verify_membership_and_prune,
    list_accessible_chats,
    verify_user_can_publish_to_chat,
)
from app.services.game_access import can_access_game, is_user_in_participants
from app.services.permissions import (
    can_manage_game,
    can_manage_organizers,
    get_game_manager_ids,
    is_co_organizer,
    is_game_owner,
    is_super_admin,
)


def _deep_copy(obj):
    if isinstance(obj, dict):
        return {k: _deep_copy(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_deep_copy(v) for v in obj]
    return obj


def _get_field_values(doc: dict, dotted_key: str):
    """Return list of candidate values resolved along a dotted path (supporting lists of dicts)."""
    parts = dotted_key.split(".")
    current = [doc]
    for part in parts:
        nxt = []
        for item in current:
            if isinstance(item, dict) and part in item:
                val = item[part]
                if isinstance(val, list):
                    nxt.extend(val)
                else:
                    nxt.append(val)
            elif isinstance(item, list):
                for sub in item:
                    if isinstance(sub, dict) and part in sub:
                        val = sub[part]
                        if isinstance(val, list):
                            nxt.extend(val)
                        else:
                            nxt.append(val)
        current = nxt
    return current


class InMemoryCollection:
    """Async MongoDB collection double supporting filters, dotted paths, $push/$pull/$addToSet, bulk_write."""

    def __init__(self, unique_fields: tuple[str | tuple[str, ...], ...] = ()):
        self.docs: list[dict] = []
        self.unique_fields = unique_fields

    def _match_value(self, doc_val, cond, exists: bool) -> bool:
        if isinstance(cond, dict):
            for op, expected in cond.items():
                if op == "$exists":
                    if exists != bool(expected):
                        return False
                elif op == "$eq":
                    if isinstance(doc_val, list):
                        if expected not in doc_val and doc_val != expected:
                            return False
                    elif doc_val != expected:
                        return False
                elif op == "$ne":
                    if isinstance(doc_val, list):
                        if expected in doc_val:
                            return False
                    elif doc_val == expected:
                        return False
                elif op == "$in":
                    if isinstance(doc_val, list):
                        if not any(item in expected for item in doc_val):
                            return False
                    elif doc_val not in expected:
                        return False
                elif op == "$nin":
                    if isinstance(doc_val, list):
                        if any(item in expected for item in doc_val):
                            return False
                    elif doc_val in expected:
                        return False
                elif op == "$lte":
                    if doc_val is None or not (doc_val <= expected):
                        return False
                elif op == "$gt":
                    if doc_val is None or not (doc_val > expected):
                        return False
                else:
                    raise NotImplementedError(f"Unsupported operator: {op}")
            return True

        if isinstance(doc_val, list):
            return cond in doc_val or doc_val == cond
        return doc_val == cond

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

            if "." in key:
                vals = _get_field_values(doc, key)
                if not self._match_value(vals, val, bool(vals)):
                    return False
            else:
                exists = key in doc
                doc_val = doc.get(key)
                if not self._match_value(doc_val, val, exists):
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
                    raise DuplicateKeyError(f"E11000 duplicate key on {fields}: {vals!r}")

    def _apply_update(self, target: dict, update: dict, is_insert: bool = False) -> None:
        if is_insert:
            for k, v in update.get("$setOnInsert", {}).items():
                target[k] = _deep_copy(v)
        for k, v in update.get("$set", {}).items():
            target[k] = _deep_copy(v)
        for k in update.get("$unset", {}):
            target.pop(k, None)
        for k, inc in update.get("$inc", {}).items():
            target[k] = (target.get(k) or 0) + inc
        for k, item in update.get("$addToSet", {}).items():
            arr = target.setdefault(k, [])
            if item not in arr:
                arr.append(_deep_copy(item))
        for k, item in update.get("$push", {}).items():
            arr = target.setdefault(k, [])
            arr.append(_deep_copy(item))
        for k, item in update.get("$pull", {}).items():
            arr = target.get(k)
            if isinstance(arr, list):
                if isinstance(item, dict):
                    target[k] = [
                        x
                        for x in arr
                        if not (isinstance(x, dict) and self._matches(x, item))
                    ]
                else:
                    target[k] = [x for x in arr if x != item]

    @staticmethod
    def _sort_items(items: list[dict], sort_spec) -> list[dict]:
        if isinstance(sort_spec, list):
            result = list(items)
            for field, direction in reversed(sort_spec):
                reverse = direction == -1
                result.sort(
                    key=lambda d: (d.get(field) is None, d.get(field)),
                    reverse=reverse,
                )
            return result
        field, direction = sort_spec
        reverse = direction == -1
        return sorted(
            items,
            key=lambda d: (d.get(field) is None, d.get(field)),
            reverse=reverse,
        )

    async def insert_one(self, doc: dict):
        stored = _deep_copy(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._check_unique(stored)
        self.docs.append(stored)
        doc["_id"] = stored["_id"]
        return SimpleNamespace(inserted_id=stored["_id"])

    async def find_one(self, flt: dict, sort=None, projection=None):
        matched = [doc for doc in self.docs if self._matches(doc, flt)]
        if not matched:
            return None
        if sort is not None:
            matched = self._sort_items(matched, sort)
        return _deep_copy(matched[0])

    async def count_documents(self, flt: dict) -> int:
        return sum(1 for doc in self.docs if self._matches(doc, flt))

    def find(self, flt: dict, projection=None):
        matched = [_deep_copy(doc) for doc in self.docs if self._matches(doc, flt)]

        class _Cursor:
            def __init__(self, items):
                self._items = items
                self._idx = 0

            def sort(self, field, direction=1):
                if isinstance(field, list):
                    self._items = InMemoryCollection._sort_items(self._items, field)
                else:
                    self._items = InMemoryCollection._sort_items(
                        self._items, (field, direction)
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
        for doc in self.docs:
            if self._matches(doc, flt):
                before = _deep_copy(doc)
                self._apply_update(doc, update, is_insert=False)
                self._check_unique(doc, exclude_id=doc.get("_id"))
                modified = 1 if doc != before else 0
                return SimpleNamespace(matched_count=1, modified_count=modified, upserted_id=None)

        if upsert:
            new_doc = {k: _deep_copy(v) for k, v in flt.items() if not k.startswith("$") and not isinstance(v, dict)}
            if "_id" not in new_doc:
                new_doc["_id"] = ObjectId()
            self._apply_update(new_doc, update, is_insert=True)
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=new_doc["_id"])

        return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=None)

    async def find_one_and_update(
        self, flt: dict, update: dict, upsert: bool = False, return_document=ReturnDocument.BEFORE
    ):
        for doc in self.docs:
            if self._matches(doc, flt):
                before = _deep_copy(doc)
                self._apply_update(doc, update, is_insert=False)
                self._check_unique(doc, exclude_id=doc.get("_id"))
                return _deep_copy(doc) if return_document == ReturnDocument.AFTER else before

        if upsert:
            new_doc = {k: _deep_copy(v) for k, v in flt.items() if not k.startswith("$") and not isinstance(v, dict)}
            if "_id" not in new_doc:
                new_doc["_id"] = ObjectId()
            self._apply_update(new_doc, update, is_insert=True)
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return _deep_copy(new_doc) if return_document == ReturnDocument.AFTER else None

        return None

    async def bulk_write(self, operations, ordered: bool = False):
        for op in operations:
            await self.update_one(op._filter, op._doc)


class FakeDB:
    def __init__(self):
        self.users = InMemoryCollection()
        self.clubs = InMemoryCollection(unique_fields=("slug",))
        self.club_memberships = InMemoryCollection(unique_fields=(("club_id", "user_id"),))
        self.chats = InMemoryCollection(unique_fields=("chat_id",))
        self.games = InMemoryCollection()
        self.participants = InMemoryCollection(unique_fields=(("game_id", "user_id"),))
        self.payments = InMemoryCollection(unique_fields=(("game_id", "participant_id"),))


def _make_user(
    display_name: str = "Player",
    *,
    telegram_id: int | None = None,
    telegram_username: str | None = None,
    is_super_admin: bool = False,
    is_active: bool = True,
) -> dict:
    uid = ObjectId()
    return {
        "_id": uid,
        "id": str(uid),
        "display_name": display_name,
        "first_name": display_name.split()[0],
        "last_name": None,
        "telegram_id": telegram_id,
        "telegram_username": telegram_username,
        "is_super_admin": is_super_admin,
        "is_active": is_active,
    }


@pytest.mark.asyncio
async def test_web_only_and_telegram_users_share_game_roster_and_reserve_promotion():
    db = FakeDB()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    organizer = _make_user("Organizer", telegram_id=1001)
    web_user = _make_user("Web Player", telegram_id=None)
    tg_user = _make_user("TG Player", telegram_id=2002, telegram_username="tgplayer")
    outsider = _make_user("Outsider", telegram_id=None)

    start_at = datetime.now(timezone.utc) + timedelta(days=2)
    game = await game_repo.create_game(
        title="Evening 5v5",
        start_at=start_at,
        created_by=organizer["_id"],
        max_players=1,
    )
    game_id = str(game["_id"])

    assert game["created_by"] == organizer["_id"]
    assert game["co_organizers"] == []
    assert game["dm_messages"] == []

    p_web = await part_repo.join_player(game, web_user)
    assert p_web["user_id"] == web_user["_id"]
    assert p_web["display_name"] == "Web Player"
    assert p_web["status"] == "confirmed"

    p_tg = await part_repo.join_player(game, tg_user)
    assert p_tg["user_id"] == tg_user["_id"]
    assert p_tg["display_name"] == "TG Player"
    assert p_tg["status"] == "reserve"

    fetched_web = await part_repo.get_player(game_id, web_user["_id"])
    assert fetched_web is not None
    assert fetched_web["user_id"] == web_user["_id"]

    declined = await part_repo.decline_player(game, web_user["_id"])
    assert declined is not None
    assert declined["status"] == "declined"

    # Second decline is a no-op returning None
    assert await part_repo.decline_player(game, web_user["_id"]) is None

    # Telegram user promoted from reserve to confirmed
    promoted_tg = await part_repo.get_player(game_id, tg_user["_id"])
    assert promoted_tg is not None
    assert promoted_tg["status"] == "confirmed"

    # Web-only user adds a friend
    friend = await part_repo.add_friend(game, web_user, "Guest Bob")
    assert friend is not None
    assert friend["type"] == "friend"
    assert friend["user_id"] is None
    assert friend["added_by_user_id"] == web_user["_id"]
    assert friend["display_name"] == "Guest Bob"
    assert friend["status"] == "reserve"

    assert await part_repo.count_friends_by_user(game_id, web_user["_id"]) == 1
    friends = await part_repo.list_friends_by_user(game_id, web_user["_id"])
    assert len(friends) == 1 and friends[0]["_id"] == friend["_id"]

    # Outsider cannot remove web_user's friend
    assert (
        await part_repo.remove_friend(
            game, str(friend["_id"]), outsider["_id"], is_manager=False
        )
        is False
    )
    # Owner of friend can remove it
    assert (
        await part_repo.remove_friend(
            game, str(friend["_id"]), web_user["_id"], is_manager=False
        )
        is True
    )
    assert await part_repo.count_friends_by_user(game_id, web_user["_id"]) == 0

    # Manager can remove someone else's friend
    friend2 = await part_repo.add_friend(game, web_user, "Guest Charlie")
    assert (
        await part_repo.remove_friend(
            game, str(friend2["_id"]), organizer["_id"], is_manager=True
        )
        is True
    )


@pytest.mark.asyncio
async def test_club_manager_can_manage_club_game_and_member_can_view_private_club_game():
    db = FakeDB()
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    game_repo = GameRepository(db)

    owner = _make_user("Club Owner")
    manager = _make_user("Club Manager")
    player = _make_user("Club Player")
    pending_user = _make_user("Pending User")
    outsider = _make_user("Outsider")
    super_admin = _make_user("Super Admin", is_super_admin=True)

    club = await club_repo.create_club(name="FC Kyiv", created_by=owner["_id"])
    owner_mem = await mem_repo.create_membership(
        club["_id"], owner["_id"], ["owner"], "active", "creator"
    )
    manager_mem = await mem_repo.create_membership(
        club["_id"], manager["_id"], ["manager"], "active", "invite"
    )
    player_mem = await mem_repo.create_membership(
        club["_id"], player["_id"], ["player"], "active", "invite"
    )
    pending_mem = await mem_repo.create_membership(
        club["_id"], pending_user["_id"], ["player"], "pending", "request"
    )

    game = await game_repo.create_game(
        title="Private Club Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=owner["_id"],
        club_id=club["_id"],
        is_public=False,
    )

    # Active club player can view private club game, cannot manage
    assert await can_access_game(db, game, player) == (True, False)
    assert can_manage_game(player, game, club_membership=player_mem) is False
    assert can_manage_organizers(player, game, club_membership=player_mem) is False

    # Active club manager can view and manage club game
    assert await can_access_game(db, game, manager) == (True, False)
    assert can_manage_game(manager, game, club_membership=manager_mem) is True
    assert can_manage_organizers(manager, game, club_membership=manager_mem) is True

    # Club owner can manage
    assert can_manage_game(owner, game, club_membership=owner_mem) is True
    assert can_manage_organizers(owner, game, club_membership=owner_mem) is True

    # Super admin can manage and view
    assert is_super_admin(super_admin) is True
    assert await can_access_game(db, game, super_admin) == (True, False)
    assert can_manage_game(super_admin, game) is True

    # Pending member and outsider cannot view or manage
    assert await can_access_game(db, game, pending_user) == (False, False)
    assert can_manage_game(pending_user, game, club_membership=pending_mem) is False
    assert await can_access_game(db, game, outsider) == (False, False)
    assert can_manage_game(outsider, game) is False

    # Unauthenticated user cannot view private game
    assert await can_access_game(db, game, None) == (False, False)

    # Valid invite token grants access to outsider
    assert await can_access_game(db, game, outsider, invite_token=game["invite_token"]) == (True, False)

    # Archived club revokes club-membership-based access
    await club_repo.archive_club(club["_id"])
    assert await can_access_game(db, game, player) == (False, False)
    assert await can_access_game(db, game, manager) == (False, False)
    # Game owner still has access via ownership
    assert await can_access_game(db, game, owner) == (True, False)

    # Non-club game does not accept a club membership for management
    standalone_game = await game_repo.create_game(
        title="Standalone Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=3),
        created_by=owner["_id"],
        club_id=None,
        is_public=False,
    )
    assert can_manage_game(manager, standalone_game, club_membership=manager_mem) is False

    # Membership from another club cannot manage this club's game
    other_club = await club_repo.create_club(name="FC Lviv", created_by=outsider["_id"])
    other_club_game = await game_repo.create_game(
        title="Other Club Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=4),
        created_by=outsider["_id"],
        club_id=other_club["_id"],
        is_public=False,
    )
    assert can_manage_game(manager, other_club_game, club_membership=manager_mem) is False
    assert can_manage_organizers(manager, other_club_game, club_membership=manager_mem) is False


@pytest.mark.asyncio
async def test_dm_messages_add_and_remove_on_game():
    db = FakeDB()
    game_repo = GameRepository(db)
    organizer = _make_user("Organizer")
    recipient = _make_user("Recipient", telegram_id=777001)

    game = await game_repo.create_game(
        title="DM Test Game",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=organizer["_id"],
    )
    game_id = str(game["_id"])
    assert game["dm_messages"] == []

    await game_repo.add_dm_message(
        game_id,
        recipient["_id"],
        telegram_id=777001,
        message_id=9001,
        venue_message_id=9002,
    )
    loaded = await game_repo.get(game_id)
    assert len(loaded["dm_messages"]) == 1
    dm_entry = loaded["dm_messages"][0]
    assert dm_entry["user_id"] == recipient["_id"]
    assert dm_entry["telegram_id"] == 777001
    assert dm_entry["message_id"] == 9001
    assert dm_entry["venue_message_id"] == 9002

    # Updating DM message for same user replaces rather than duplicating
    await game_repo.add_dm_message(game_id, recipient["_id"], telegram_id=777001, message_id=9050)
    loaded = await game_repo.get(game_id)
    assert len(loaded["dm_messages"]) == 1
    assert loaded["dm_messages"][0]["message_id"] == 9050

    # Removing DM message is idempotent
    await game_repo.remove_dm_message(game_id, recipient["_id"])
    loaded = await game_repo.get(game_id)
    assert loaded["dm_messages"] == []

    await game_repo.remove_dm_message(game_id, recipient["_id"])
    loaded = await game_repo.get(game_id)
    assert loaded["dm_messages"] == []


@pytest.mark.asyncio
async def test_game_repo_club_and_user_queries_and_organizers():
    db = FakeDB()
    game_repo = GameRepository(db)

    owner = _make_user("Owner")
    co_org = _make_user("CoOrg")
    club_member = _make_user("ClubMember")
    club_id = ObjectId()
    other_club_id = ObjectId()

    now = datetime.now(timezone.utc)
    g1 = await game_repo.create_game(
        title="Club Game 1",
        start_at=now + timedelta(days=1),
        created_by=owner["_id"],
        club_id=club_id,
    )
    g2 = await game_repo.create_game(
        title="Club Game 2 Cancelled",
        start_at=now + timedelta(days=2),
        created_by=owner["_id"],
        club_id=club_id,
    )
    await game_repo.cancel_game(str(g2["_id"]), "Rain")

    g3 = await game_repo.create_game(
        title="Other Club Game",
        start_at=now + timedelta(days=3),
        created_by=owner["_id"],
        club_id=other_club_id,
    )

    all_club_games = await game_repo.list_by_club(club_id)
    assert {g["_id"] for g in all_club_games} == {g1["_id"], g2["_id"]}

    open_club_games = await game_repo.list_by_club(club_id, statuses=["registration_open"])
    assert [g["_id"] for g in open_club_games] == [g1["_id"]]

    # Co-organizer & permissions
    assert await game_repo.add_co_organizer(str(g1["_id"]), co_org["_id"]) is True
    g1_loaded = await game_repo.get(str(g1["_id"]))
    assert is_game_owner(owner["_id"], g1_loaded) is True
    assert is_co_organizer(co_org["_id"], g1_loaded) is True
    assert get_game_manager_ids(g1_loaded) == [owner["_id"], co_org["_id"]]
    assert can_manage_game(co_org, g1_loaded) is True
    assert can_manage_organizers(co_org, g1_loaded) is False

    # list_for_user includes club games and co-organized games
    member_games = await game_repo.list_for_user(club_member["_id"], club_ids=[club_id])
    assert [g["_id"] for g in member_games] == [g1["_id"]]

    co_org_games = await game_repo.list_for_user(co_org["_id"], club_ids=[])
    assert [g["_id"] for g in co_org_games] == [g1["_id"]]

    # Transfer ownership swaps owner and demotes old owner to co-organizer
    transferred = await game_repo.transfer_ownership(str(g1["_id"]), co_org["_id"])
    assert transferred is not None
    assert transferred["created_by"] == co_org["_id"]
    assert owner["_id"] in transferred["co_organizers"]

    assert await game_repo.remove_co_organizer(str(g1["_id"]), owner["_id"]) is True
    g1_after = await game_repo.get(str(g1["_id"]))
    assert owner["_id"] not in g1_after["co_organizers"]


@pytest.mark.asyncio
async def test_payment_repo_canonical_user_id_and_audit():
    db = FakeDB()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)

    admin = _make_user("Admin")
    web_player = _make_user("Web Player", telegram_id=None)
    outsider = _make_user("Outsider", telegram_id=None)

    game = await game_repo.create_game(
        title="Paid Match",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=admin["_id"],
        price=150,
    )
    game_id = str(game["_id"])

    p_web = await part_repo.join_player(game, web_player)
    friend = await part_repo.add_friend(game, web_player, "Friend One")

    await pay_repo.ensure_for_game(game_id, amount=150, updated_by_user_id=admin["_id"])

    # Web-only player toggles their own payment
    res = await pay_repo.toggle_payment_by_user(game_id, web_player["_id"], "card")
    assert res == {"ok": True, "action": "paid", "status": "paid", "payment_method": "card"}

    pay_doc = await db.payments.find_one({"game_id": game["_id"], "participant_id": p_web["_id"]})
    assert pay_doc["updated_by_user_id"] == web_player["_id"]

    # Outsider cannot pay for web_player's friend
    res_forbidden = await pay_repo.toggle_payment_method(
        game_id,
        str(friend["_id"]),
        "cash",
        actor_user_id=outsider["_id"],
        is_admin=False,
    )
    assert res_forbidden == {"ok": False, "reason": "forbidden"}

    # Web player can pay for their own friend
    res_friend = await pay_repo.toggle_payment_method(
        game_id,
        str(friend["_id"]),
        "cash",
        actor_user_id=web_player["_id"],
        is_admin=False,
    )
    assert res_friend == {"ok": True, "action": "paid", "status": "paid", "payment_method": "cash"}

    # Admin marks participant as not_played with audit updated_by_user_id
    ok = await pay_repo.mark_by_participant_id(
        game_id,
        str(friend["_id"]),
        "not_played",
        actor_user_id=admin["_id"],
        is_admin=True,
    )
    assert ok is True
    friend_pay = await db.payments.find_one({"game_id": game["_id"], "participant_id": friend["_id"]})
    assert friend_pay["status"] == "not_played"
    assert friend_pay["updated_by_user_id"] == admin["_id"]


@pytest.mark.asyncio
async def test_chat_access_translates_telegram_id_and_prunes_canonical_user_id():
    db = FakeDB()
    chat_repo = ChatRepository(db)
    game_repo = GameRepository(db)

    tg_user = _make_user("TG Member", telegram_id=333001)
    web_user = _make_user("Web Only", telegram_id=None)

    await chat_repo.upsert_chat(-100111, "Active Group", "supergroup", added_by=tg_user["_id"])
    await chat_repo.upsert_chat(-100222, "Left Group", "supergroup", added_by=tg_user["_id"])

    bot = AsyncMock()

    async def _fake_get_chat_member(chat_id: int, tg_id: int):
        assert tg_id == 333001
        if chat_id == -100111:
            return SimpleNamespace(status="member")
        return SimpleNamespace(status="left")

    bot.get_chat_member.side_effect = _fake_get_chat_member

    accessible = await list_accessible_chats(bot, db, tg_user)
    assert [c["chat_id"] for c in accessible] == [-100111]

    # Verify tg_user["_id"] was pruned from -100222's member_user_ids and added_by
    left_chat = await chat_repo.get_by_chat_id(-100222)
    assert tg_user["_id"] not in (left_chat.get("member_user_ids") or [])
    assert left_chat.get("added_by") is None

    # Web-only user (telegram_id=None) cannot use Telegram chats
    assert await list_accessible_chats(bot, db, web_user) == []
    assert await verify_user_can_publish_to_chat(bot, db, web_user, -100111) is False
    assert await _verify_membership_and_prune(bot, chat_repo, -100111, web_user) is False

    # Private game linked to Telegram chat grants access to cached member_user_ids
    owner = _make_user("Game Owner", telegram_id=999001)
    game = await game_repo.create_game(
        title="Chat Private Game",
        start_at=datetime.now(timezone.utc) + timedelta(days=1),
        created_by=owner["_id"],
        is_public=False,
    )
    await game_repo.add_linked_message(str(game["_id"]), -100111, 42, "Active Group")
    game_loaded = await game_repo.get(str(game["_id"]))

    assert await can_access_game(db, game_loaded, tg_user) == (True, False)
    assert await can_access_game(db, game_loaded, web_user) == (False, False)

    # Uncached Telegram user verified via live bot.get_chat_member gets access and is cached by user["_id"]
    uncached_tg_user = _make_user("Uncached TG", telegram_id=444001)
    live_bot = AsyncMock()
    live_bot.get_chat_member.return_value = SimpleNamespace(status="member")
    assert await can_access_game(db, game_loaded, uncached_tg_user, bot=live_bot) == (True, False)
    live_bot.get_chat_member.assert_awaited_once_with(-100111, 444001)
    cached_chat = await chat_repo.get_by_chat_id(-100111)
    assert uncached_tg_user["_id"] in (cached_chat.get("member_user_ids") or [])

    # Participant check helper uses canonical user_id / added_by_user_id
    participants = [
        {"user_id": web_user["_id"], "status": "confirmed", "type": "player"},
        {"user_id": None, "added_by_user_id": tg_user["_id"], "status": "reserve", "type": "friend"},
    ]
    assert is_user_in_participants(web_user["_id"], participants) is True
    assert is_user_in_participants(tg_user["_id"], participants) is True
    assert is_user_in_participants(owner["_id"], participants) is False
