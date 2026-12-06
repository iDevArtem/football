from datetime import datetime, timezone, timedelta
import secrets
from bson import ObjectId

from app.config.settings import get_settings
from app.utils.dates import to_utc
from app.utils.location import validate_coordinates


ACTIVE_STATUSES = [
    "registration_open",
    "registration_closed",
    "friends_allowed",
    "full",
    "game_started",
    "finished",
    "payment_collection",
]

EDITABLE_REGISTRATION_STATUSES = [
    "registration_open",
    "friends_allowed",
    "full",
    "registration_closed",
]


def _sanitize_location(location: dict | None) -> dict | None:
    if location is None:
        return None
    if not isinstance(location, dict):
        raise ValueError("Invalid location object")
    lat = location.get("latitude")
    lng = location.get("longitude")
    if lat is not None or lng is not None:
        coords = validate_coordinates(lat, lng)
        if coords is None:
            raise ValueError("Invalid location coordinates")
        return {
            "title": str(location.get("title") or "").strip()[:120],
            "address": str(location.get("address") or "").strip()[:240],
            "latitude": coords[0],
            "longitude": coords[1],
        }
    return {
        "title": str(location.get("title") or "").strip()[:120],
        "address": str(location.get("address") or "").strip()[:240],
    }


class GameRepository:
    def __init__(self, db):
        self.db = db

    async def create_game(self, *, title: str, start_at: datetime, created_by: int,
                          teams_count: int = 3, players_per_team: int = 5,
                          price: int = 0, duration_minutes: int = 90,
                          friends_open_after_hours: int = 6,
                          hourly_rate: int = 600, max_players: int | None = None,
                          chat_id: int | None = None,
                          location: dict | None = None,
                          is_public: bool = False) -> dict:
        calculated_max = max_players if max_players is not None else (teams_count * players_per_team)
        now = datetime.now(timezone.utc)
        tz_name = get_settings().default_timezone
        normalized_start = to_utc(start_at, tz_name)
        friends_after = now + timedelta(hours=friends_open_after_hours)
        safe_location = _sanitize_location(location)
        doc = {
            "chat_id": chat_id,
            "message_id": None,
            "messages": [],
            "inline_messages": [],
            "title": title,
            "start_at": normalized_start,
            "location": safe_location,
            "teams_count": teams_count,
            "players_per_team": players_per_team,
            "max_players": calculated_max,
            "hourly_rate": hourly_rate,
            "price": price,
            "total_cost": None,
            "duration_minutes": duration_minutes,
            "friends_open_after_hours": friends_open_after_hours,
            "last_position": 0,
            "status": "registration_open",
            "friends_allowed": False,
            "friends_allowed_after": friends_after,
            "friends_auto_open_suppressed": False,
            "invite_token": secrets.token_urlsafe(16),
            "created_by": created_by,
            "co_organizers": [],
            "is_public": bool(is_public),
            "cancel_reason": None,
            "closed_at": None,
            "created_at": now,
            "updated_at": now,
        }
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

        await self.db.games.update_one(
            {"_id": ObjectId(game_id), "messages.chat_id": {"$ne": chat_id}},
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

    async def add_inline_message(self, game_id: str, inline_message_id: str, shared_by: int) -> None:
        now = datetime.now(timezone.utc)
        await self.db.games.update_one(
            {
                "_id": ObjectId(game_id),
                "inline_messages.inline_message_id": {"$ne": inline_message_id},
            },
            {
                "$push": {
                    "inline_messages": {
                        "inline_message_id": inline_message_id,
                        "shared_by": shared_by,
                        "added_at": now,
                    }
                },
                "$set": {"updated_at": now},
            },
        )

    async def remove_inline_message(self, game_id: str, inline_message_id: str) -> None:
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {
                "$pull": {"inline_messages": {"inline_message_id": inline_message_id}},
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
        return await self.db.games.find_one({"_id": ObjectId(game_id)})

    async def get_active_for_chat(self, chat_id: int) -> dict | None:
        return await self.db.games.find_one(
            {
                "$or": [{"messages.chat_id": chat_id}, {"chat_id": chat_id}],
                "status": {"$in": ACTIVE_STATUSES},
            },
            sort=[("created_at", -1)],
        )

    async def get_manageable_for_chat(self, chat_id: int) -> dict | None:
        return await self.db.games.find_one(
            {
                "$or": [{"messages.chat_id": chat_id}, {"chat_id": chat_id}],
                "status": {"$in": ACTIVE_STATUSES},
            },
            sort=[("created_at", -1)],
        )

    async def get_latest_manageable(self) -> dict | None:
        return await self.db.games.find_one(
            {"status": {"$in": ACTIVE_STATUSES}},
            sort=[("created_at", -1)],
        )

    async def get_manageable_for_chat_by_user(
        self, chat_id: int, user_id: int, *, is_super_admin: bool = False
    ) -> dict | None:
        query: dict = {
            "messages.chat_id": chat_id,
            "status": {"$in": ACTIVE_STATUSES},
        }
        if not is_super_admin:
            query["$or"] = [{"created_by": user_id}, {"co_organizers": user_id}]
        game = await self.db.games.find_one(query, sort=[("created_at", -1)])
        if game:
            return game
        # Fallback for legacy games that only stored top-level chat_id
        legacy_query: dict = {
            "chat_id": chat_id,
            "status": {"$in": ACTIVE_STATUSES},
        }
        if not is_super_admin:
            legacy_query["$or"] = [{"created_by": user_id}, {"co_organizers": user_id}]
        return await self.db.games.find_one(legacy_query, sort=[("created_at", -1)])

    async def get_latest_manageable_by_user(
        self, user_id: int, *, is_super_admin: bool = False
    ) -> dict | None:
        query: dict = {"status": {"$in": ACTIVE_STATUSES}}
        if not is_super_admin:
            query["$or"] = [{"created_by": user_id}, {"co_organizers": user_id}]
        return await self.db.games.find_one(query, sort=[("created_at", -1)])

    async def set_public(self, game_id: str, is_public: bool) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"is_public": bool(is_public), "updated_at": datetime.now(timezone.utc)}},
        )
        return bool(res.matched_count > 0)

    async def add_co_organizer(self, game_id: str, telegram_id: int, *, max_co_organizers: int | None = None) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        game = await self.get(game_id)
        if not game or game.get("created_by") == telegram_id:
            return False
        existing_co = game.get("co_organizers") or []
        if telegram_id in existing_co:
            return True
        if max_co_organizers is not None and len(existing_co) >= max_co_organizers:
            return False
        update_filter: dict = {
            "_id": ObjectId(game_id),
            "created_by": {"$ne": telegram_id},
        }
        res = await self.db.games.update_one(
            update_filter,
            {
                "$addToSet": {"co_organizers": telegram_id},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )
        return bool(res.matched_count > 0)

    async def remove_co_organizer(self, game_id: str, telegram_id: int) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {
                "$pull": {"co_organizers": telegram_id},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )
        return bool(res.matched_count > 0)

    async def transfer_ownership(
        self,
        game_id: str,
        new_owner_telegram_id: int,
        *,
        max_co_organizers: int | None = None,
    ) -> dict | None:
        if not ObjectId.is_valid(game_id):
            return None
        game = await self.get(game_id)
        if not game:
            return None
        old_owner = game.get("created_by")
        co_organizers: list[int] = []
        for uid in game.get("co_organizers") or []:
            if uid != new_owner_telegram_id and uid not in co_organizers:
                co_organizers.append(uid)
        if old_owner is not None and old_owner != new_owner_telegram_id and old_owner not in co_organizers:
            if max_co_organizers is None or len(co_organizers) < max_co_organizers:
                co_organizers.append(old_owner)
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id), "created_by": old_owner},
            {
                "$set": {
                    "created_by": new_owner_telegram_id,
                    "co_organizers": co_organizers,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )
        if getattr(res, "matched_count", 1) == 0:
            return None
        return await self.get(game_id)

    async def open_friends(self, game_id: str) -> bool:
        # Manual opening means friends can be added immediately, only while registration is active.
        if not ObjectId.is_valid(game_id):
            return False
        now = datetime.now(timezone.utc)
        res = await self.db.games.update_one(
            {
                "_id": ObjectId(game_id),
                "status": {"$in": ["registration_open", "friends_allowed", "full"]},
            },
            {"$set": {
                "friends_allowed": True,
                "friends_allowed_after": now,
                "friends_auto_open_suppressed": False,
                "status": "friends_allowed",
                "updated_at": now,
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def close_friends(self, game_id: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        game = await self.get(game_id)
        if not game or game.get("status") not in {"registration_open", "friends_allowed", "full", "registration_closed"}:
            return False
        now = datetime.now(timezone.utc)
        status = "registration_open" if game.get("status") == "friends_allowed" else game.get("status", "registration_open")
        res = await self.db.games.update_one(
            {
                "_id": ObjectId(game_id),
                "status": {"$in": ["registration_open", "friends_allowed", "full", "registration_closed"]},
            },
            {"$set": {
                "friends_allowed": False,
                "friends_auto_open_suppressed": True,
                "status": status,
                "updated_at": now,
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def set_status(self, game_id: str, status: str, *, allowed_from: list[str] | None = None) -> bool:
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

    async def close_game(self, game_id: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        now = datetime.now(timezone.utc)
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id), "status": {"$in": ["payment_collection", "finished", "closed"]}},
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
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id), "status": {"$ne": "closed"}},
            {"$set": {
                "status": "cancelled",
                "friends_allowed": False,
                "cancel_reason": reason or "без причины",
                "updated_at": datetime.now(timezone.utc),
            }},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def close_registration(self, game_id: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        res = await self.db.games.update_one(
            {
                "_id": ObjectId(game_id),
                "status": {"$nin": ["cancelled", "payment_collection", "finished", "closed", "game_started"]},
            },
            {"$set": {
                "status": "registration_closed",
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
    ) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        update_data: dict = {
            "status": "finished",
            "friends_allowed": False,
            "updated_at": datetime.now(timezone.utc),
        }
        if finish_note is not None:
            update_data["finish_note"] = finish_note
        if media_items is not None:
            update_data["media_items"] = media_items
        elif media_type and media_file_id:
            update_data["media_items"] = [{"type": media_type, "file_id": media_file_id}]
        res = await self.db.games.update_one(
            {"_id": ObjectId(game_id), "status": {"$nin": ["cancelled", "closed", "payment_collection"]}},
            {"$set": update_data},
        )
        return bool(getattr(res, "matched_count", 1) > 0)

    async def open_registration(self, game_id: str) -> bool:
        if not ObjectId.is_valid(game_id):
            return False
        game = await self.get(game_id)
        if not game or game.get("status") in {"payment_collection", "finished", "closed", "game_started"}:
            return False
        status = "friends_allowed" if game.get("friends_allowed") else "registration_open"
        res = await self.db.games.update_one(
            {
                "_id": ObjectId(game_id),
                "status": {"$nin": ["payment_collection", "finished", "closed", "game_started"]},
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

    async def update_start_at(self, game_id: str, start_at: datetime) -> None:
        normalized_start = to_utc(start_at, get_settings().default_timezone)
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {
                "start_at": normalized_start,
                "updated_at": datetime.now(timezone.utc),
            }},
        )

    async def update_price(self, game_id: str, price: int) -> None:
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"price": price, "updated_at": datetime.now(timezone.utc)}},
        )

    async def update_hourly_rate(self, game_id: str, hourly_rate: int) -> None:
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {"hourly_rate": hourly_rate, "updated_at": datetime.now(timezone.utc)}},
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

    async def update_format(self, game_id: str, *, teams_count: int | None = None, players_per_team: int | None = None) -> dict | None:
        game = await self.get(game_id)
        if not game:
            return None
        new_teams_count = teams_count if teams_count is not None else int(game.get("teams_count") or 3)
        new_players_per_team = players_per_team if players_per_team is not None else int(game.get("players_per_team") or 5)
        max_players = new_teams_count * new_players_per_team
        await self.db.games.update_one(
            {"_id": ObjectId(game_id)},
            {"$set": {
                "teams_count": new_teams_count,
                "players_per_team": new_players_per_team,
                "max_players": max_players,
                "updated_at": datetime.now(timezone.utc),
            }},
        )
        return await self.get(game_id)

    get_by_id = get

    async def list_active_games(self, limit: int = 100) -> list[dict]:
        cursor = self.db.games.find(
            {"status": {"$in": ACTIVE_STATUSES}}
        ).sort("start_at", -1)
        if hasattr(cursor, "limit"):
            cursor = cursor.limit(limit)
        return [doc async for doc in cursor]

    async def count_active_by_owner(self, user_id: int) -> int:
        return await self.db.games.count_documents(
            {"created_by": user_id, "status": {"$in": ACTIVE_STATUSES}}
        )

    async def list_active_public(self, limit: int = 100) -> list[dict]:
        cursor = self.db.games.find(
            {"status": {"$in": ACTIVE_STATUSES}, "is_public": True}
        ).sort("start_at", -1)
        if hasattr(cursor, "limit"):
            cursor = cursor.limit(limit)
        return [doc async for doc in cursor]

    async def list_active_by_manager(self, user_id: int, limit: int = 20) -> list[dict]:
        cursor = (
            self.db.games.find(
                {
                    "status": {"$in": ACTIVE_STATUSES},
                    "$or": [{"created_by": user_id}, {"co_organizers": user_id}],
                }
            )
            .sort("start_at", 1)
            .limit(limit)
        )
        return [doc async for doc in cursor]

    async def list_active_by_user(self, user_id: int, participant_game_ids: list[ObjectId], limit: int = 100) -> list[dict]:
        or_clauses: list[dict] = [{"created_by": user_id}, {"co_organizers": user_id}]
        if participant_game_ids:
            or_clauses.append({"_id": {"$in": participant_game_ids}})
        cursor = self.db.games.find(
            {"status": {"$in": ACTIVE_STATUSES}, "$or": or_clauses}
        ).sort("start_at", -1)
        if hasattr(cursor, "limit"):
            cursor = cursor.limit(limit)
        return [doc async for doc in cursor]

    async def games_to_open_friends(self) -> list[dict]:
        now = datetime.now(timezone.utc)
        cursor = self.db.games.find({
            "friends_allowed": False,
            "friends_auto_open_suppressed": {"$ne": True},
            "status": "registration_open",
            "friends_allowed_after": {"$lte": now},
        })
        return [doc async for doc in cursor]

    async def games_to_auto_start(self) -> list[dict]:
        now = datetime.now(timezone.utc)
        cursor = self.db.games.find({
            "status": {"$in": ["registration_open", "friends_allowed", "full", "registration_closed"]},
            "start_at": {"$lte": now},
        })
        return [doc async for doc in cursor]
