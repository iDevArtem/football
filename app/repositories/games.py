import asyncio
from contextlib import asynccontextmanager
from weakref import WeakValueDictionary
from datetime import datetime, timezone, timedelta
import secrets
from bson import ObjectId

from app.repositories.live import publication_guard, terminate_game
from app.repositories.participants import ParticipantRepository, roster_lock
from app.config.limits import limits
from app.services.game_registration import CONFIRMED_STATUSES, GATHERING, REGISTRATION_OPEN, minimum_players
from app.config.settings import get_settings
from app.utils.dates import to_utc
from app.utils.location import validate_coordinates


EDITABLE_REGISTRATION_STATUSES = [*CONFIRMED_STATUSES, *GATHERING]
ACTIVE_STATUSES = [
    *EDITABLE_REGISTRATION_STATUSES,
    "game_started",
    "finished",
    "payment_collection",
]

HISTORY_STATUSES = ["closed", "cancelled"]


INITIAL_STATUSES = ["registration_open", "gathering"]


def current_game_conditions(now: datetime) -> list[dict]:
    """Current and upcoming games shared by the schedule and the city field."""
    return [{"status": "game_started"},
            {"status": {"$in": EDITABLE_REGISTRATION_STATUSES}, "start_at": {"$gt": now}}]


def _friends_due(now: datetime) -> dict:
    return {
        "status": {"$in": INITIAL_STATUSES},
        "friends_allowed": False,
        "friends_auto_open_suppressed": {"$ne": True},
        "friends_allowed_after": {"$lte": now},
        "start_at": {"$gt": now},
    }


def start_change(game: dict, start_at: datetime) -> dict:
    start = to_utc(start_at, get_settings().default_timezone)
    if game.get("start_at") == start:
        return {}
    return {"start_at": start, "previous_start_at": game.get("start_at"),
            "rescheduled_at": datetime.now(timezone.utc)}


def _sanitize_location(location: dict | None) -> dict | None:
    if location is None:
        return None
    if not isinstance(location, dict):
        raise ValueError("Invalid location object")
    lat = location.get("latitude")
    lng = location.get("longitude")
    place = {
        "title": str(location.get("title") or "").strip()[:limits.max_location_title_length],
        "address": str(location.get("address") or "").strip()[:limits.max_address_length],
    }
    if location.get("setting") in ("Зал", "Улица"):
        place["setting"] = location["setting"]
    hint = str(location.get("hint") or "").strip()[:60]
    if hint:
        place["hint"] = hint
    if lat is not None or lng is not None:
        coords = validate_coordinates(lat, lng)
        if coords is None:
            raise ValueError("Invalid location coordinates")
        place.update(latitude=coords[0], longitude=coords[1])
    return place


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _to_object_ids(values: list[ObjectId | str] | set[ObjectId | str] | tuple[ObjectId | str, ...] | None) -> list[ObjectId]:
    if not values:
        return []
    result: list[ObjectId] = []
    seen: set[ObjectId] = set()
    for val in values:
        oid = _to_object_id(val)
        if oid is not None and oid not in seen:
            seen.add(oid)
            result.append(oid)
    return result


# One writer serves both HTTP and Telegram. Keep a lock alive while any request holds or awaits it.
_owner_locks: WeakValueDictionary[ObjectId, asyncio.Lock] = WeakValueDictionary()


class ActiveGameLimit(ValueError):
    pass


@asynccontextmanager
async def active_game_slot(repo, owner_id: ObjectId, limit: int | None, *, source_key: str | None = None):
    """Serialize the count and write for one owner, including incoming transfers."""
    async with _owner_locks.setdefault(owner_id, asyncio.Lock()):
        if source_key:
            existing = await repo.db.games.find_one({"source_key": source_key})
            if existing:
                yield existing
                return
        if limit is not None and await repo.count_active_by_owner(owner_id) >= limit:
            raise ActiveGameLimit(f"Достигнут лимит активных игр ({limit})")
        yield None


class GameRepository:
    def __init__(self, db):
        self.db = db

    # Ordinary cards need the summary and final attendance, never the event log.
    _projection = {"live." + key: 0 for key in
                   ("roster", "events", "receipts", "corrections", "matches", "goals", "current_match", "teams", "clocks", "result")}

    def _one(self, query, **options):
        return self.db.games.find_one(query, projection=self._projection, **options)

    def _list(self, query):
        return self.db.games.find(query, projection=self._projection)

    async def create_game(
        self,
        *,
        title: str,
        start_at: datetime,
        created_by: ObjectId | str,
        club_id: ObjectId | str | None = None,
        teams_count: int = 3,
        players_per_team: int = 5,
        price: int = 0,
        fixed_fee: bool = False,
        price_pending: bool = False,
        organizer_join_pending: bool = False,
        reserve_limit: int | None = None,
        duration_minutes: int = 90,
        friends_open_after_hours: int = 6,
        hourly_rate: int = 600,
        max_players: int | None = None,
        chat_id: int | None = None,
        location: dict | None = None,
        city: str | None = None,
        is_public: bool = False,
        source_key: str | None = None,
        team_id: ObjectId | None = None,
        creation_signature: str | None = None,
        kind: str = "match",
        status: str = "registration_open",
        program: str = "",
        coach: str = "",
        payment_timing: str = "after",
        target_players: int | None = None,
        team_format: bool | None = None,
        flexible_capacity: bool = False,
    ) -> dict:
        if status not in INITIAL_STATUSES:
            raise ValueError("Недопустимый начальный этап игры")
        created_by_oid = _to_object_id(created_by)
        if created_by_oid is None:
            raise ValueError("Invalid created_by user_id")
        club_oid = _to_object_id(club_id) if club_id is not None else None
        if club_id is not None and club_oid is None:
            raise ValueError("Invalid club_id")

        calculated_max = max_players if max_players is not None else (teams_count * players_per_team)
        now = datetime.now(timezone.utc)
        tz_name = get_settings().default_timezone
        normalized_start = to_utc(start_at, tz_name)
        friends_after = now + timedelta(hours=friends_open_after_hours)
        safe_location = _sanitize_location(location)
        doc = {
            "club_id": club_oid,
            "chat_id": chat_id,
            "message_id": None,
            "messages": [],
            "inline_messages": [],
            "dm_messages": [],
            "title": title,
            "kind": kind,
            "program": program,
            "coach": coach,
            "payment_timing": payment_timing,
            "target_players": target_players,
            "team_format": kind == "match" if team_format is None else team_format,
            "flexible_capacity": flexible_capacity,
            "start_at": normalized_start,
            "location": safe_location,
            "city": city.strip() if isinstance(city, str) and city.strip() else None,
            "teams_count": teams_count,
            "players_per_team": players_per_team,
            "max_players": calculated_max,
            "hourly_rate": hourly_rate,
            "price": price,
            **({"fixed_fee": True} if fixed_fee else {}),
            **({"price_pending": True} if price_pending else {}),
            **({"organizer_join_pending": True} if organizer_join_pending else {}),
            **({"reserve_limit": reserve_limit} if reserve_limit is not None else {}),
            "total_cost": None,
            "duration_minutes": duration_minutes,
            "friends_open_after_hours": friends_open_after_hours,
            "last_position": 0,
            "status": status,
            "friends_allowed": False,
            "friends_allowed_after": friends_after,
            "friends_auto_open_suppressed": False,
            "invite_token": secrets.token_urlsafe(16),
            "created_by": created_by_oid,
            "co_organizers": [],
            "is_public": bool(is_public),
            "cancel_reason": None,
            "closed_at": None,
            "created_at": now,
            "updated_at": now,
        }
        if source_key:
            doc["source_key"] = source_key
        if creation_signature:
            doc["creation_signature"] = creation_signature
        if team_id:
            doc["team_id"] = team_id
        result = await self.db.games.insert_one(doc)
        doc["_id"] = result.inserted_id
        return doc

    async def set_invite_token(self, game_id: str, invite_token: str) -> None:
        if not ObjectId.is_valid(game_id):
            return
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"invite_token": invite_token, "updated_at": datetime.now(timezone.utc)}},
        )

    async def add_linked_message(
        self,
        game_id: str,
        chat_id: int,
        message_id: int,
        chat_title: str,
        venue_message_id: int | None = None,
        *,
        photo: bool = False,
    ) -> None:
        now = datetime.now(timezone.utc)
        msg_entry = {
            "chat_id": chat_id,
            "message_id": message_id,
            "chat_title": chat_title,
            "added_at": now,
        }
        if venue_message_id is not None:
            msg_entry["venue_message_id"] = venue_message_id
        if photo:
            msg_entry["photo"] = True

        await self.db.games.update_one(
            {"_id": ObjectId(game_id), "messages.chat_id": {"$ne": chat_id}, **publication_guard(msg_entry)},
            {
                "$push": {
                    "messages": msg_entry
                },
                "$set": {"updated_at": now},
            },
        )

    async def update_location(self, game_id: str, location: dict | None) -> None:
        safe_location = _sanitize_location(location)
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"location": safe_location, "updated_at": datetime.now(timezone.utc)}},
        )

    async def remove_linked_message(self, game_id: str, chat_id: int, message_id: int | None = None) -> None:
        pull_filter = {"chat_id": chat_id}
        if message_id is not None:
            pull_filter["message_id"] = message_id
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {
                "$pull": {"messages": pull_filter},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )

    async def add_inline_message(self, game_id: str, inline_message_id: str, shared_by: ObjectId | str) -> None:
        game_oid = _to_object_id(game_id)
        shared_by_oid = _to_object_id(shared_by)
        if game_oid is None:
            return
        if shared_by is not None and shared_by_oid is None:
            raise ValueError("Invalid shared_by user_id")
        now = datetime.now(timezone.utc)
        await self.db.games.update_one(
            {
                "_id": game_oid,
                "inline_messages.inline_message_id": {"$ne": inline_message_id},
                **publication_guard({"inline_message_id": inline_message_id, "shared_by": shared_by_oid, "added_at": now}),
            },
            {
                "$push": {
                    "inline_messages": {
                        "inline_message_id": inline_message_id,
                        "shared_by": shared_by_oid,
                        "added_at": now,
                    }
                },
                "$set": {"updated_at": now},
            },
        )

    async def remove_inline_message(self, game_id: str, inline_message_id: str) -> None:
        game_oid = _to_object_id(game_id)
        if game_oid is None:
            return
        await self.db.games.update_one(
            {"_id": game_oid},
            {
                "$pull": {"inline_messages": {"inline_message_id": inline_message_id}},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )

    async def add_dm_message(
        self,
        game_id: str,
        user_id: ObjectId | str,
        telegram_id: int,
        message_id: int,
        venue_message_id: int | None = None,
    ) -> None:
        game_oid = _to_object_id(game_id)
        user_oid = _to_object_id(user_id)
        if game_oid is None or user_oid is None:
            return
        now = datetime.now(timezone.utc)
        entry: dict = {
            "user_id": user_oid,
            "telegram_id": int(telegram_id),
            "message_id": int(message_id),
            "added_at": now,
        }
        if venue_message_id is not None:
            entry["venue_message_id"] = int(venue_message_id)
        await self.db.games.update_one(
            {"_id": game_oid},
            {"$pull": {"dm_messages": {"user_id": user_oid}}},
        )
        await self.db.games.update_one(
            {"_id": game_oid, **publication_guard(entry)},
            {
                "$push": {"dm_messages": entry},
                "$set": {"updated_at": now},
            },
        )

    async def remove_dm_message(self, game_id: str, user_id: ObjectId | str) -> None:
        game_oid = _to_object_id(game_id)
        user_oid = _to_object_id(user_id)
        if game_oid is None or user_oid is None:
            return
        await self.db.games.update_one(
            {"_id": game_oid},
            {
                "$pull": {"dm_messages": {"user_id": user_oid}},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )

    async def set_message_id(self, game_id: str, message_id: int) -> None:
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"message_id": message_id, "updated_at": datetime.now(timezone.utc)}},
        )

    async def set_activity_message_id(self, game_id: str, chat_id: int, message_id: int) -> None:
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {f"activity_messages.{chat_id}": message_id}},
        )

    async def clear_activity_message_id(self, game_id: str, chat_id: int | None = None) -> None:
        unset_fields = {"activity_messages": ""} if chat_id is None else {f"activity_messages.{chat_id}": ""}
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$unset": unset_fields},
        )

    async def get(self, game_id: str) -> dict | None:
        if not ObjectId.is_valid(game_id):
            return None
        return await self._one({"_id": ObjectId(game_id)})

    async def get_active_for_chat(self, chat_id: int) -> dict | None:
        return await self._one(
            {
                "$or": [{"messages.chat_id": chat_id}, {"chat_id": chat_id}],
                "status": {"$in": ACTIVE_STATUSES},
            },
            sort=[("created_at", -1)],
        )

    async def get_manageable_for_chat(self, chat_id: int) -> dict | None:
        return await self._one(
            {
                "$or": [{"messages.chat_id": chat_id}, {"chat_id": chat_id}],
                "status": {"$in": ACTIVE_STATUSES},
            },
            sort=[("created_at", -1)],
        )

    async def get_latest_manageable(self) -> dict | None:
        return await self._one(
            {"status": {"$in": ACTIVE_STATUSES}},
            sort=[("created_at", -1)],
        )

    async def get_manageable_for_chat_by_user(
        self,
        chat_id: int,
        user_id: ObjectId | str,
        *,
        is_super_admin: bool = False,
        club_ids: list[ObjectId | str] | set[ObjectId | str] | None = None,
    ) -> dict | None:
        user_oid = _to_object_id(user_id)
        if not is_super_admin and user_oid is None:
            return None
        club_oids = _to_object_ids(club_ids)
        or_clauses: list[dict] = []
        if not is_super_admin:
            or_clauses = [{"created_by": user_oid}, {"co_organizers": user_oid}]
            if club_oids:
                or_clauses.append({"club_id": {"$in": club_oids}})

        query: dict = {
            "messages.chat_id": chat_id,
            "status": {"$in": ACTIVE_STATUSES},
        }
        if or_clauses:
            query["$or"] = or_clauses
        game = await self._one(query, sort=[("created_at", -1)])
        if game:
            return game
        # Fallback for legacy games that only stored top-level chat_id
        legacy_query: dict = {
            "chat_id": chat_id,
            "status": {"$in": ACTIVE_STATUSES},
        }
        if or_clauses:
            legacy_query["$or"] = or_clauses
        return await self._one(legacy_query, sort=[("created_at", -1)])

    async def get_latest_manageable_by_user(
        self,
        user_id: ObjectId | str,
        *,
        is_super_admin: bool = False,
        club_ids: list[ObjectId | str] | set[ObjectId | str] | None = None,
    ) -> dict | None:
        user_oid = _to_object_id(user_id)
        if not is_super_admin and user_oid is None:
            return None
        query: dict = {"status": {"$in": ACTIVE_STATUSES}}
        if not is_super_admin:
            or_clauses: list[dict] = [{"created_by": user_oid}, {"co_organizers": user_oid}]
            club_oids = _to_object_ids(club_ids)
            if club_oids:
                or_clauses.append({"club_id": {"$in": club_oids}})
            query["$or"] = or_clauses
        return await self._one(query, sort=[("created_at", -1)])

    async def set_public(self, game_id: str, is_public: bool) -> bool:
        game_oid = _to_object_id(game_id)
        if game_oid is None:
            return False
        res = await self.db.games.update_one(
            {"_id": game_oid},
            {"$set": {"is_public": bool(is_public), "updated_at": datetime.now(timezone.utc)}},
        )
        return bool(res.matched_count > 0)

    async def add_co_organizer(
        self,
        game_id: str,
        user_id: ObjectId | str,
        *,
        max_co_organizers: int | None = None,
    ) -> bool:
        game_oid = _to_object_id(game_id)
        user_oid = _to_object_id(user_id)
        if game_oid is None or user_oid is None:
            return False
        game = await self.get(game_id)
        if not game or _to_object_id(game.get("created_by")) == user_oid:
            return False
        existing_co = _to_object_ids(game.get("co_organizers"))
        if user_oid in existing_co:
            return True
        if max_co_organizers is not None and len(existing_co) >= max_co_organizers:
            return False
        update_filter: dict = {
            "_id": game_oid,
            "created_by": {"$ne": user_oid},
        }
        if max_co_organizers is not None:
            # Another request may take the last slot between get() and this write.
            update_filter[f"co_organizers.{max_co_organizers - 1}"] = {"$exists": False}
        res = await self.db.games.update_one(
            update_filter,
            {
                "$addToSet": {"co_organizers": user_oid},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )
        return bool(res.matched_count > 0)

    async def remove_co_organizer(self, game_id: str, user_id: ObjectId | str) -> bool:
        game_oid = _to_object_id(game_id)
        user_oid = _to_object_id(user_id)
        if game_oid is None or user_oid is None:
            return False
        res = await self.db.games.update_one(
            {"_id": game_oid},
            {
                "$pull": {"co_organizers": user_oid},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )
        return bool(res.matched_count > 0)

    async def transfer_ownership(
        self,
        game_id: str,
        new_owner_id: ObjectId | str,
        *,
        max_co_organizers: int | None = None,
    ) -> dict | None:
        game_oid = _to_object_id(game_id)
        new_owner_oid = _to_object_id(new_owner_id)
        if game_oid is None or new_owner_oid is None:
            return None
        game = await self.get(game_id)
        if not game:
            return None
        old_owner = game.get("created_by")
        old_owner_oid = _to_object_id(old_owner)
        co_organizers: list[ObjectId] = []
        for uid in _to_object_ids(game.get("co_organizers")):
            if uid != new_owner_oid and uid not in co_organizers:
                co_organizers.append(uid)
        if old_owner_oid is not None and old_owner_oid != new_owner_oid and old_owner_oid not in co_organizers:
            if max_co_organizers is None or len(co_organizers) < max_co_organizers:
                co_organizers.append(old_owner_oid)
        res = await self.db.games.update_one(
            {"_id": game_oid, "created_by": old_owner},
            {
                "$set": {
                    "created_by": new_owner_oid,
                    "co_organizers": co_organizers,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        if getattr(res, "matched_count", 1) == 0:
            return None
        return await self.get(game_id)

    async def open_friends(self, game_id: str, *, automatic: bool = False) -> bool:
        # Manual opening means friends can be added immediately, only while registration is active.
        if not ObjectId.is_valid(game_id):
            return False
        now = datetime.now(timezone.utc)
        game = await self.get(game_id)
        if not game or game.get("status") not in REGISTRATION_OPEN:
            return False
        conditions = _friends_due(now) if automatic else {}
        if automatic and game["status"] not in INITIAL_STATUSES:
            return False
        conditions["status"] = game["status"]
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id), **conditions},
            {"$set": {
                "friends_allowed": True,
                "friends_allowed_after": now,
                "friends_auto_open_suppressed": False,
                "status": "gathering" if game["status"] == "gathering" else "friends_allowed",
                "updated_at": now,
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def close_friends(self, game_id: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        game = await self.get(game_id)
        if not game or game.get("status") not in EDITABLE_REGISTRATION_STATUSES:
            return False
        now = datetime.now(timezone.utc)
        status = "registration_open" if game.get("status") == "friends_allowed" else game.get("status", "registration_open")
        res = await self.db.games.update_one(
            {
                "_id": ObjectId(game_id),
                "status": game["status"],
            },
            {"$set": {
                "friends_allowed": False,
                "friends_auto_open_suppressed": True,
                "status": status,
                "updated_at": now,
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def confirm_game(self, game_id: str) -> str | None:
        game = await self.get(game_id)
        if not game or game["status"] not in GATHERING:
            return None
        now = datetime.now(timezone.utc)
        status = "friends_allowed" if game.get("friends_allowed") else "registration_open"
        if game["status"] == "gathering_closed":
            status = "registration_closed"
        result = await self.db.games.update_one(
            {"_id": game["_id"], "status": game["status"], "friends_allowed": game.get("friends_allowed"),
             "start_at": {"$eq": game["start_at"], "$gt": now}},
            {"$set": {"status": status, "confirmed_at": now, "updated_at": now}},
        )
        return status if result.modified_count else None

    async def set_status(self, game_id: str, status: str, *, allowed_from: list[str] | None = None,
                         due_start: datetime | None = None) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        set_fields: dict = {"status": status, "updated_at": datetime.now(timezone.utc)}
        if status == "payment_collection":
            set_fields["all_paid_notified"] = False
            set_fields["friends_allowed"] = False
        elif status in {"game_started", "finished", "closed", "cancelled"}:
            set_fields["friends_allowed"] = False
        query: dict = {"_id": ObjectId(game_id)}
        if allowed_from is not None:
            query["status"] = {"$in": allowed_from}
        if status in {"game_started", "finished", "payment_collection"}:
            query.setdefault("status", {})["$nin"] = list(GATHERING)
        if due_start is not None:
            query["start_at"] = {"$eq": due_start, "$lte": datetime.now(timezone.utc)}
        res = await self.db.games.update_one(
            query,
            {"$set": set_fields},
        )
        return bool(res.matched_count > 0)

    async def try_mark_all_paid_notified(self, game_id: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id), "all_paid_notified": {"$ne": True}},
            {"$set": {"all_paid_notified": True}},
        )
        return bool(res.modified_count > 0)

    async def reset_all_paid_notified(self, game_id: str) -> None:
        if not ObjectId.is_valid(game_id):
            return
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"all_paid_notified": False}},
        )

    async def close_game(self, game_id: str, *, free_only: bool = False) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        now = datetime.now(timezone.utc)
        query = {"_id": ObjectId(game_id), "status": {"$in": ["payment_collection", "finished", "closed"]}}
        if free_only:
            query.update(
                status="finished", hourly_rate=0, price={"$in": [0, None]},
                payment_timing={"$ne": "before"}, price_pending={"$ne": True},
            )
        res = await self.db.games.update_one(
            query,
            {"$set": {
                "status": "closed",
                "friends_allowed": False,
                "closed_at": now,
                "updated_at": now,
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def set_payment_details(self, game_id: str, card_number: str, recipient: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {
                "payment_details": {
                    "card_number": card_number.strip(),
                    "recipient": recipient.strip(),
                },
                "updated_at": datetime.now(timezone.utc),
            }},
        )
        return bool(res.matched_count > 0)

    async def cancel_game(self, game_id: str, reason: str | None = None) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        now = datetime.now(timezone.utc)
        blocked = {"$nin": ["closed", "cancelled", "payment_collection"]}
        return await terminate_game(self.db, ObjectId(game_id), blocked, {
            "status": "cancelled",
            "friends_allowed": False,
            "cancel_reason": reason or "без причины",
            "cancelled_at": now,
            "updated_at": now,
        })

    async def close_registration(self, game_id: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        game = await self.get(game_id)
        if not game or game["status"] not in REGISTRATION_OPEN:
            return False
        res = await self.db.games.update_one(
            {"_id": game["_id"], "status": game["status"]},
            {"$set": {
                "status": "gathering_closed" if game["status"] == "gathering" else "registration_closed",
                "closed_at": datetime.now(timezone.utc),
                "updated_at": datetime.now(timezone.utc),
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def finish_game(
        self,
        game_id: str,
        finish_note: str | None = None,
        media_items: list[dict] | None = None,
        media_type: str | None = None,
        media_file_id: str | None = None,
        score: list[int] | None = None,
    ) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        update_data: dict = {
            "status": "finished",
            "friends_allowed": False,
            "updated_at": datetime.now(timezone.utc),
        }
        if score is not None:
            update_data["score"] = score
        if finish_note is not None:
            update_data["finish_note"] = finish_note
        if media_items is not None:
            update_data["media_items"] = media_items
        elif media_type and media_file_id:
            update_data["media_items"] = [{"type": media_type, "file_id": media_file_id}]
        return await terminate_game(
            self.db, ObjectId(game_id), {"$nin": ["cancelled", "closed", "payment_collection", *GATHERING]}, update_data
        )

    async def open_registration(self, game_id: str, *, confirmed_count: int | None = None) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        game = await self.get(game_id)
        if not game or game.get("status") in {"payment_collection", "finished", "closed", "game_started"}:
            return False
        raw_max_players = game.get("max_players")
        max_players = int(raw_max_players) if raw_max_players is not None else 15
        if game["status"] in GATHERING:
            status = "gathering"
        elif confirmed_count is not None and confirmed_count >= max_players:
            status = "full"
        else:
            status = "friends_allowed" if game.get("friends_allowed") else "registration_open"
        res = await self.db.games.update_one(
            {
                "_id": ObjectId(game_id),
                "status": game["status"],
            },
            {"$set": {
                "status": status,
                "cancel_reason": None,
                "finish_note": None,
                "media_items": [],
                "media_type": None,
                "media_file_id": None,
                "closed_at": None,
                "updated_at": datetime.now(timezone.utc),
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def restore_game(self, game_id: str) -> bool:
        return await self.open_registration(game_id)

    async def update_start_at(self, game_id: str, start_at: datetime) -> bool:
        game = await self.get(game_id)
        if not game or game["status"] not in EDITABLE_REGISTRATION_STATUSES:
            return False
        changes = start_change(game, start_at)
        if not changes:
            return True
        result = await self.db.games.update_one(
            {"_id": game["_id"], "start_at": game["start_at"], "status": {"$in": EDITABLE_REGISTRATION_STATUSES}},
            {"$set": {**changes, "updated_at": changes["rescheduled_at"]}},
        )
        return bool(result.matched_count)

    async def update_price(self, game_id: str, price: int) -> None:
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"price": price, "updated_at": datetime.now(timezone.utc)}},
        )

    async def update_hourly_rate(self, game_id: str, hourly_rate: int) -> None:
        game = await self.get(game_id)
        if not game:
            return
        fields = {"hourly_rate": hourly_rate, "updated_at": datetime.now(timezone.utc)}
        if game.get("status") in EDITABLE_REGISTRATION_STATUSES:
            fields.update(price_pending=False, fixed_fee=False)
            if game.get("fixed_fee"):
                fields["price"] = 0
        await self.db.games.update_one(
            {"_id": ObjectId(game_id), "status": game.get("status")}, {"$set": fields},
        )

    async def update_duration(self, game_id: str, duration_minutes: int) -> None:
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"duration_minutes": duration_minutes, "updated_at": datetime.now(timezone.utc)}},
        )

    async def update_friends_open_after_hours(self, game_id: str, hours: int) -> None:
        game = await self.get(game_id)
        if not game:
            return
        created_at = game.get("created_at") or datetime.now(timezone.utc)
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        friends_after = created_at + timedelta(hours=hours)
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {
                "friends_open_after_hours": hours,
                "friends_allowed_after": friends_after,
                "friends_auto_open_suppressed": False,
                "updated_at": datetime.now(timezone.utc),
            }},
        )

    async def update_format(
        self, game_id: str, *, teams_count: int | None = None, players_per_team: int | None = None,
        fields: dict | None = None, max_players: int | None = None, preserve_places: bool = False,
        expected_version: str | None = None,
    ) -> dict:
        async with roster_lock(game_id):
            game = await self.get(game_id)
            if not game or game["status"] not in EDITABLE_REGISTRATION_STATUSES:
                raise ValueError("После начала игры менять формат нельзя.")
            if expected_version:
                from app.services.game_registration import join_version
                if join_version(game) != expected_version:
                    raise ValueError("Условия игры изменились.")
            changes = dict(fields or {})
            if fields is None and (teams_count is not None or players_per_team is not None):
                if game.get("kind") in ("training", "practice"):
                    raise ValueError("Для тренировки можно менять число мест без команд.")
                changes["team_format"] = True
            teams = teams_count if teams_count is not None else int(game.get("teams_count") or 3)
            players = players_per_team if players_per_team is not None else int(game.get("players_per_team") or 5)
            maximum = game["max_players"] if preserve_places else max_players if max_players is not None else teams * players
            minimum = minimum_players(game.get("kind"))
            if not minimum <= maximum <= limits.max_players:
                raise ValueError(f"Лимит игроков должен быть от {minimum} до {limits.max_players}.")
            target = changes.get("target_players", game.get("target_players"))
            if target and target > maximum:
                if "target_players" in changes:
                    raise ValueError("Минимум игроков больше числа мест.")
                changes["target_players"] = maximum
            changes.update(flexible_capacity=bool(preserve_places and game.get("flexible_capacity")),
                           teams_count=teams, players_per_team=players, max_players=maximum,
                           updated_at=datetime.now(timezone.utc))
            query = {"_id": game["_id"], "status": {"$in": EDITABLE_REGISTRATION_STATUSES}}
            if expected_version:
                query["updated_at"] = game.get("updated_at")
            if "previous_start_at" in changes:
                query["start_at"] = changes["previous_start_at"]
            result = await self.db.games.update_one(query, {"$set": changes})
            if not result.matched_count:
                raise ValueError("Статус игры изменился.")
            await ParticipantRepository(self.db)._normalize_roster_unlocked(game_id, maximum)
            return await self.get(game_id)

    get_by_id = get

    async def list_active_games(self, limit: int = 100) -> list[dict]:
        cursor = self._list(
            {"status": {"$in": ACTIVE_STATUSES}}
        ).sort("start_at", -1)
        if hasattr(cursor, "limit"):
            cursor = cursor.limit(limit)
        return [doc async for doc in cursor]

    async def count_active_by_owner(self, user_id: ObjectId | str) -> int:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            return 0
        return await self.db.games.count_documents(
            {"created_by": user_oid, "status": {"$in": ACTIVE_STATUSES}}
        )

    count_active_games_by_user = count_active_by_owner

    async def public_page(self, limit: int, cursor: str | None = None) -> tuple[list[dict], str | None]:
        """Current/upcoming first, then recent past games. Freeze the time boundary across pages."""
        now = datetime.now(timezone.utc)
        bucket = 0
        after = None
        if cursor is not None:
            try:
                group, anchor, start, raw_id = cursor.split("|")
                now = datetime.fromisoformat(anchor)
                after = datetime.fromisoformat(start)
                if (group not in ("0", "1") or not now.tzinfo or not after.tzinfo
                        or not ObjectId.is_valid(raw_id)):
                    raise ValueError
                bucket = int(group)
                last_id = ObjectId(raw_id)
            except ValueError as exc:
                raise ValueError("Некорректная страница матчей") from exc

        groups = [
            current_game_conditions(now),
            [{"status": {"$in": ["finished", "payment_collection"]}},
             {"status": {"$in": EDITABLE_REGISTRATION_STATUSES}, "start_at": {"$lte": now}}],
        ]
        rows = []
        for index in range(bucket, len(groups)):
            direction = 1 if index == 0 else -1
            query = {"is_public": True, "$or": groups[index]}
            if after is not None and index == bucket:
                op = "$gt" if direction == 1 else "$lt"
                query["$and"] = [{"$or": [
                    {"start_at": {op: after}},
                    {"start_at": after, "_id": {op: last_id}},
                ]}]
            games = self._list(query).sort([("start_at", direction), ("_id", direction)])
            async for game in games.limit(limit + 1 - len(rows)):
                if len(rows) == limit:
                    last = rows[-1]
                    start = last["start_at"]
                    if start.tzinfo is None:
                        start = start.replace(tzinfo=timezone.utc)
                    token = f"{last_group}|{now.isoformat()}|{start.isoformat()}|{last['_id']}"
                    return rows, token
                rows.append(game)
                last_group = index
        return rows, None

    async def list_active_public(self, limit: int = 100) -> list[dict]:
        rows, _ = await self.public_page(limit)
        return rows

    list_public_games = list_active_public

    async def list_by_club(
        self,
        club_id: ObjectId | str,
        statuses: list[str] | tuple[str, ...] | None = None,
        *,
        limit: int = 100,
    ) -> list[dict]:
        club_oid = _to_object_id(club_id)
        if club_oid is None:
            return []
        flt: dict = {"club_id": club_oid}
        if statuses is not None:
            flt["status"] = {"$in": list(statuses)}
        cursor = self._list(flt).sort("start_at", 1)
        if hasattr(cursor, "limit"):
            cursor = cursor.limit(limit)
        return [doc async for doc in cursor]

    async def list_for_user(
        self,
        user_id: ObjectId | str,
        club_ids: list[ObjectId | str] | set[ObjectId | str] | None = None,
        *,
        participant_game_ids: list[ObjectId | str] | None = None,
        statuses: list[str] | tuple[str, ...] | None = None,
        include_public: bool = False,
        active_only: bool = True,
        limit: int = 100,
    ) -> list[dict]:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            return []
        or_clauses: list[dict] = [{"created_by": user_oid}, {"co_organizers": user_oid}]
        club_oids = _to_object_ids(club_ids)
        if club_oids:
            or_clauses.append({"club_id": {"$in": club_oids}})
        part_oids = _to_object_ids(participant_game_ids)
        if part_oids:
            or_clauses.append({"_id": {"$in": part_oids}})
        if include_public:
            or_clauses.append({"is_public": True})

        flt: dict = {"$or": or_clauses}
        if statuses is not None:
            flt["status"] = {"$in": list(statuses)}
        elif active_only:
            flt["status"] = {"$in": ACTIVE_STATUSES}

        # Keep the ordinary indexed query and history order for small calendars.
        # Only a calendar that would be truncated needs personalised ranking.
        active = flt.get("status") == {"$in": ACTIVE_STATUSES}
        cursor = self._list(flt).sort("start_at", -1)
        if hasattr(cursor, "limit"):
            cursor = cursor.limit(limit + 1 if active else limit)
        games = [doc async for doc in cursor]
        if not active or len(games) <= limit:
            return games

        personal = {"$or": [
            {"$eq": ["$created_by", user_oid]},
            {"$in": [user_oid, {"$ifNull": ["$co_organizers", []]}]},
            {"$in": ["$_id", part_oids]},
        ]}
        upcoming = {"$and": [
            {"$in": ["$status", EDITABLE_REGISTRATION_STATUSES]},
            {"$gt": ["$start_at", datetime.now(timezone.utc)]},
        ]}
        cursor = await self.db.games.aggregate([
            {"$match": flt},
            {"$project": self._projection},
            {"$set": {
                "_phase": {"$switch": {"branches": [
                    {"case": {"$eq": ["$status", "game_started"]}, "then": 0},
                    {"case": upcoming, "then": 1},
                ], "default": 2}},
                "_personal": personal,
                "_next": {"$cond": [upcoming, "$start_at", None]},
            }},
            {"$sort": {"_phase": 1, "_personal": -1, "_next": 1, "start_at": -1, "_id": 1}},
            {"$limit": limit},
            {"$unset": ["_phase", "_personal", "_next"]},
        ])
        return [doc async for doc in cursor]

    async def list_active_by_manager(
        self,
        user_id: ObjectId | str,
        limit: int = 20,
        *,
        club_ids: list[ObjectId | str] | set[ObjectId | str] | None = None,
    ) -> list[dict]:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            return []
        or_clauses: list[dict] = [{"created_by": user_oid}, {"co_organizers": user_oid}]
        club_oids = _to_object_ids(club_ids)
        if club_oids:
            or_clauses.append({"club_id": {"$in": club_oids}})
        cursor = (
            self._list(
                {
                    "status": {"$in": ACTIVE_STATUSES},
                    "$or": or_clauses,
                }
            )
            .sort("start_at", 1)
            .limit(limit)
        )
        return [doc async for doc in cursor]

    async def list_active_by_user(
        self,
        user_id: ObjectId | str,
        participant_game_ids: list[ObjectId | str],
        limit: int = 100,
        *,
        club_ids: list[ObjectId | str] | set[ObjectId | str] | None = None,
    ) -> list[dict]:
        return await self.list_for_user(
            user_id,
            club_ids=club_ids,
            participant_game_ids=participant_game_ids,
            statuses=ACTIVE_STATUSES,
            limit=limit,
        )

    async def list_history_by_user(
        self,
        user_id: ObjectId | str,
        participant_game_ids: list[ObjectId | str],
        limit: int = 50,
        *,
        club_ids: list[ObjectId | str] | set[ObjectId | str] | None = None,
    ) -> list[dict]:
        return await self.list_for_user(
            user_id,
            club_ids=club_ids,
            participant_game_ids=participant_game_ids,
            statuses=HISTORY_STATUSES,
            limit=limit,
        )

    async def games_to_open_friends(self) -> list[dict]:
        cursor = self._list(_friends_due(datetime.now(timezone.utc)))
        return [doc async for doc in cursor]

    async def games_to_auto_start(self) -> list[dict]:
        now = datetime.now(timezone.utc)
        cursor = self._list({
            "status": {"$in": CONFIRMED_STATUSES},
            "start_at": {"$lte": now},
        })
        return [doc async for doc in cursor]
