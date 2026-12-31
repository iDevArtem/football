import asyncio
from collections import OrderedDict
from datetime import datetime, timezone
from bson import ObjectId
from pymongo.errors import DuplicateKeyError

from app.services.game_registration import REGISTRATION_CLOSED, join_terms


_ROSTER_LOCKS: OrderedDict[str, asyncio.Lock] = OrderedDict()
_MAX_ROSTER_LOCKS = 512


def roster_lock(game_id: str) -> asyncio.Lock:
    lock = _ROSTER_LOCKS.get(game_id)
    if lock is not None:
        _ROSTER_LOCKS.move_to_end(game_id)
        return lock
    lock = asyncio.Lock()
    _ROSTER_LOCKS[game_id] = lock
    if len(_ROSTER_LOCKS) > _MAX_ROSTER_LOCKS:
        for key, existing in list(_ROSTER_LOCKS.items()):
            if not existing.locked():
                _ROSTER_LOCKS.pop(key, None)
                break
    return lock


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _extract_user_id(user_or_id: dict | ObjectId | str | None) -> ObjectId | None:
    if isinstance(user_or_id, dict):
        return _to_object_id(user_or_id.get("_id") or user_or_id.get("id"))
    return _to_object_id(user_or_id)


def _extract_game_id(game_or_id: dict | ObjectId | str | None) -> tuple[ObjectId | None, dict | None]:
    if isinstance(game_or_id, dict):
        return _to_object_id(game_or_id.get("_id") or game_or_id.get("id")), game_or_id
    return _to_object_id(game_or_id), None


def _extract_display_name(user: dict) -> str:
    display = (user.get("display_name") or "").strip()
    if display:
        return display
    first = (user.get("first_name") or "").strip()
    last = (user.get("last_name") or "").strip()
    full = " ".join(part for part in (first, last) if part)
    if full:
        return full
    tg_username = (user.get("telegram_username") or "").strip()
    if tg_username:
        return f"@{tg_username.lstrip('@')}"
    return str(user.get("_id") or user.get("id") or "Player")


class RegistrationClosed(Exception):
    """The game started while the registration request waited for the roster."""


class ReserveRequired(RegistrationClosed):
    """The last regular place is gone and the player has not opted into reserve."""


class ParticipantRepository:
    def __init__(self, db):
        self.db = db

    async def _registration(self, oid, fallback=None, *, manager=False):
        game = await self.db.games.find_one({"_id": oid}, projection={"live": 0})
        if not isinstance(game, dict):
            return fallback
        closed = {"cancelled", "closed"}
        if not manager:
            closed.update(("game_started", "finished", "payment_collection", *REGISTRATION_CLOSED))
            start = game.get("start_at")
            if isinstance(start, datetime):
                if start.tzinfo is None:
                    start = start.replace(tzinfo=timezone.utc)
                if start <= datetime.now(timezone.utc):
                    raise RegistrationClosed("Время начала матча наступило. Запись и отмена закрыты.")
        if game.get("status") in closed:
            raise RegistrationClosed("Запись на игру уже закрыта")
        return game

    async def list_by_game(self, game_id: str | ObjectId) -> list[dict]:
        game_oid = _to_object_id(game_id)
        if game_oid is None:
            return []
        cursor = self.db.participants.find({
            "game_id": game_oid,
            "status": {"$ne": "removed"},
        }).sort([("position", 1), ("_id", 1)])
        return [doc async for doc in cursor]

    async def active_by_games(self, game_ids):
        grouped = {oid: [] for oid in game_ids}
        rows = self.db.participants.find({
            "game_id": {"$in": list(grouped)}, "status": {"$in": ["confirmed", "reserve"]},
        }).sort([("game_id", 1), ("position", 1), ("_id", 1)])
        async for row in rows:
            grouped[row["game_id"]].append(row)
        return grouped

    async def list_game_ids_for_user(self, user_id: ObjectId | str) -> list[ObjectId]:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            return []
        cursor = self.db.participants.find(
            {
                "status": {"$in": ["confirmed", "reserve"]},
                "$or": [
                    {"user_id": user_oid},
                    {"added_by_user_id": user_oid},
                ],
            }
        )
        seen: set[ObjectId] = set()
        game_ids: list[ObjectId] = []
        async for doc in cursor:
            gid = _to_object_id(doc.get("game_id"))
            if gid is not None and gid not in seen:
                seen.add(gid)
                game_ids.append(gid)
        return game_ids

    async def count_confirmed(self, game_id: str | ObjectId) -> int:
        game_oid = _to_object_id(game_id)
        if game_oid is None:
            return 0
        return await self.db.participants.count_documents({"game_id": game_oid, "status": "confirmed"})

    async def confirmed_counts(self, game_ids: list[ObjectId]) -> dict[ObjectId, int]:
        if not game_ids:
            return {}
        rows = await self.db.participants.aggregate([
            {"$match": {"game_id": {"$in": game_ids}, "status": "confirmed"}},
            {"$group": {"_id": "$game_id", "count": {"$sum": 1}}},
        ])
        return {row["_id"]: row["count"] async for row in rows}

    async def count_friends_by_user(self, game_id: str | ObjectId, user_id: ObjectId | str) -> int:
        game_oid = _to_object_id(game_id)
        user_oid = _extract_user_id(user_id)
        if game_oid is None or user_oid is None:
            return 0
        return await self.db.participants.count_documents({
            "game_id": game_oid,
            "type": "friend",
            "added_by_user_id": user_oid,
            "status": {"$in": ["confirmed", "reserve"]},
        })

    async def list_friends_by_user(self, game_id: str | ObjectId, user_id: ObjectId | str) -> list[dict]:
        game_oid = _to_object_id(game_id)
        user_oid = _extract_user_id(user_id)
        if game_oid is None or user_oid is None:
            return []
        cursor = self.db.participants.find({
            "game_id": game_oid,
            "type": "friend",
            "added_by_user_id": user_oid,
            "status": {"$in": ["confirmed", "reserve"]},
        }).sort([("position", 1), ("_id", 1)])
        return [doc async for doc in cursor]

    async def get(self, participant_id: str | ObjectId) -> dict | None:
        part_oid = _to_object_id(participant_id)
        if part_oid is None:
            return None
        return await self.db.participants.find_one({"_id": part_oid})

    async def get_player(self, game_id: str | ObjectId, user_id: ObjectId | str) -> dict | None:
        game_oid = _to_object_id(game_id)
        user_oid = _extract_user_id(user_id)
        if game_oid is None or user_oid is None:
            return None
        return await self.db.participants.find_one({
            "game_id": game_oid,
            "user_id": user_oid,
            "type": "player",
        })

    async def next_position(self, game_id: str | ObjectId) -> int:
        from pymongo import ReturnDocument
        oid = _to_object_id(game_id)
        if oid is None:
            raise ValueError("Invalid game_id")
        game = await self.db.games.find_one_and_update(
            {"_id": oid, "last_position": {"$exists": True}},
            {"$inc": {"last_position": 1}},
            return_document=ReturnDocument.AFTER,
        )
        if game and "last_position" in game:
            return int(game["last_position"])
        last = await self.db.participants.find_one({"game_id": oid}, sort=[("position", -1)])
        pos = int(last["position"]) + 1 if last else 1
        await self.db.games.update_one(
            {"_id": oid},
            {"$set": {"last_position": pos}},
        )
        return pos

    async def _next_priority_position(self, game_id: str | ObjectId) -> int:
        from pymongo import ReturnDocument
        oid = _to_object_id(game_id)
        if oid is None:
            raise ValueError("Invalid game_id")
        find_and_update = getattr(self.db.games, "find_one_and_update", None)
        if callable(find_and_update):
            res = find_and_update(
                {"_id": oid, "first_position": {"$exists": True}},
                {"$inc": {"first_position": -1}},
                return_document=ReturnDocument.AFTER,
            )
            game = await res if hasattr(res, "__await__") else None
            if isinstance(game, dict) and isinstance(game.get("first_position"), int):
                return int(game["first_position"])
        first = await self.db.participants.find_one({"game_id": oid}, sort=[("position", 1)])
        min_pos = int(first["position"]) if first and "position" in first else 1
        new_pos = min(0, min_pos - 1)
        await self.db.games.update_one({"_id": oid}, {"$set": {"first_position": new_pos}})
        return new_pos

    async def _check_reserve(self, game, status):
        limit = game.get("reserve_limit")
        if status == "reserve" and limit is not None:
            taken = await self.db.participants.count_documents({"game_id": game["_id"], "status": "reserve"})
            if taken >= limit:
                raise RegistrationClosed("Свободных мест нет, резерв закрыт")

    async def join_player(self, game: dict, user: dict, *, keep_active: bool = False, creation: bool = False,
                          expected_terms: dict | None = None, allow_reserve: bool = True) -> dict:
        if not isinstance(user, dict):
            raise ValueError("user must be a canonical user dict")
        user_oid = _extract_user_id(user)
        if user_oid is None:
            raise ValueError("Invalid user._id")
        game_oid = _to_object_id(game["_id"])
        if game_oid is None:
            raise ValueError("Invalid game._id")
        game_id = str(game_oid)

        async with roster_lock(game_id):
            game = await self._registration(game_oid, game, manager=not keep_active)
            current = await self.count_confirmed(game_id)
            status = "confirmed" if current < game["max_players"] else "reserve"
            now = datetime.now(timezone.utc)
            display_name = _extract_display_name(user)
            query = {"game_id": game_oid, "user_id": user_oid, "type": "player"}
            existing = await self.db.participants.find_one(query)

            if creation and existing:
                return existing
            if expected_terms and (
                any(game.get(k) != v for k, v in expected_terms.items())
                or any(expected_terms.get(k) != v for k, v in join_terms(game).items())
            ):
                raise RegistrationClosed("Условия игры изменились. Проверьте время, место и стоимость.")
            if not existing or existing.get("status") not in ("confirmed", "reserve"):
                await self._check_reserve(game, status)
            if status == "reserve" and not allow_reserve and (not existing or existing.get("status") not in ("confirmed", "reserve")):
                raise ReserveRequired("Места закончились. Подтвердите запись в резерв отдельно.")
            if existing:
                active = existing.get("status") in ("confirmed", "reserve")
                if keep_active and active:
                    return existing
                update_doc = {
                    "status": status,
                    "manual_reserve": False,
                    "display_name": display_name,
                    "added_by_user_id": None,
                    "updated_at": now,
                }
                if not active:
                    update_doc["position"] = await self.next_position(game_id)
                    update_doc["joined_at"] = now
                    update_doc["place_changed_at"] = None
                await self.db.participants.update_one(query, {"$set": update_doc})
            else:
                doc = {
                    "game_id": game_oid,
                    "user_id": user_oid,
                    "type": "player",
                    "status": status,
                    "manual_reserve": False,
                    "added_by_user_id": None,
                    "display_name": display_name,
                    "position": await self.next_position(game_id),
                    "created_at": now,
                    "updated_at": now,
                }
                try:
                    await self.db.participants.insert_one(doc)
                except DuplicateKeyError:
                    conflict_filter = {**query, "status": {"$nin": ["confirmed", "reserve"]}} if keep_active else query
                    await self.db.participants.update_one(
                        conflict_filter,
                        {"$set": {
                            "status": status,
                            "manual_reserve": False,
                            "display_name": display_name,
                            "updated_at": now,
                        }},
                    )

            await self._normalize_roster_unlocked(game_id, game["max_players"])
            return await self.db.participants.find_one(query)

    async def decline_player(
        self,
        game: dict | str | ObjectId,
        user_id: ObjectId | str | dict,
    ) -> dict | None:
        game_oid, game_doc = _extract_game_id(game)
        user_oid = _extract_user_id(user_id)
        if game_oid is None or user_oid is None:
            return None
        game_id = str(game_oid)

        async with roster_lock(game_id):
            game_doc = await self._registration(game_oid, game_doc)
            now = datetime.now(timezone.utc)
            query = {
                "game_id": game_oid,
                "user_id": user_oid,
                "type": "player",
            }
            result = await self.db.participants.update_one(
                {**query, "status": {"$in": ["confirmed", "reserve"]}},
                {"$set": {"status": "declined", "manual_reserve": False, "updated_at": now}},
                upsert=False,
            )
            modified = bool(getattr(result, "modified_count", 0) > 0)
            if not modified:
                return None
            max_players = game_doc.get("max_players") if game_doc is not None else None
            if max_players is None:
                loaded_game = await self.db.games.find_one({"_id": game_oid})
                if loaded_game:
                    max_players = loaded_game.get("max_players")
            if max_players is not None:
                await self._normalize_roster_unlocked(game_id, max_players)
            return await self.db.participants.find_one(query)

    async def add_friend(
        self,
        game: dict,
        added_by_user: dict | ObjectId | str,
        friend_name: str,
        *,
        max_friends: int | None = None,
    ) -> dict | None:
        game_oid = _to_object_id(game["_id"])
        added_by_oid = _extract_user_id(added_by_user)
        if game_oid is None or added_by_oid is None:
            raise ValueError("Invalid game or added_by_user")
        game_id = str(game_oid)

        async with roster_lock(game_id):
            game = await self._registration(game_oid, game)
            if max_friends is not None:
                count = await self.count_friends_by_user(game_id, added_by_oid)
                if count >= max_friends:
                    return None
            current = await self.count_confirmed(game_id)
            status = "confirmed" if current < game["max_players"] else "reserve"
            await self._check_reserve(game, status)
            now = datetime.now(timezone.utc)
            doc = {
                "game_id": game_oid,
                "user_id": None,
                "type": "friend",
                "status": status,
                "manual_reserve": False,
                "added_by_user_id": added_by_oid,
                "display_name": friend_name.strip(),
                "position": await self.next_position(game_id),
                "created_at": now,
                "updated_at": now,
            }
            result = await self.db.participants.insert_one(doc)
            doc["_id"] = result.inserted_id
            await self._normalize_roster_unlocked(game_id, game["max_players"])
            return await self.db.participants.find_one({"_id": result.inserted_id})

    async def add_guest(
        self,
        game: dict,
        display_name: str,
        added_by_user_id: ObjectId | str | dict,
        status: str = "confirmed",
    ) -> dict:
        game_oid = _to_object_id(game["_id"])
        added_by_oid = _extract_user_id(added_by_user_id)
        if game_oid is None or added_by_oid is None:
            raise ValueError("Invalid game or added_by_user_id")
        game_id = str(game_oid)

        async with roster_lock(game_id):
            now = datetime.now(timezone.utc)
            game = await self._registration(game_oid, game, manager=True)
            is_manual_reserve = status == "reserve"
            position = await self.next_position(game_id)
            doc = {
                "game_id": game_oid,
                "user_id": None,
                "type": "guest",
                "status": "reserve" if is_manual_reserve else "confirmed",
                "manual_reserve": is_manual_reserve,
                "added_by_user_id": added_by_oid,
                "display_name": display_name.strip(),
                "position": position,
                "created_at": now,
                "updated_at": now,
            }
            result = await self.db.participants.insert_one(doc)
            doc["_id"] = result.inserted_id
            if "max_players" in game:
                await self._normalize_roster_unlocked(game_id, game["max_players"])
            found = await self.db.participants.find_one({"_id": result.inserted_id})
            return found or doc

    async def remove_friend(
        self,
        game: dict | str | ObjectId,
        participant_id: str | ObjectId,
        requester_user_id: ObjectId | str | None,
        is_manager: bool = False,
    ) -> bool:
        game_oid, game_doc = _extract_game_id(game)
        part_oid = _to_object_id(participant_id)
        requester_oid = _extract_user_id(requester_user_id) if requester_user_id is not None else None
        if game_oid is None or part_oid is None:
            return False
        if not is_manager and requester_oid is None:
            return False
        game_id = str(game_oid)

        async with roster_lock(game_id):
            game_doc = await self._registration(game_oid, game_doc, manager=is_manager)
            flt: dict = {
                "_id": part_oid,
                "game_id": game_oid,
                "type": "friend",
                "status": {"$in": ["confirmed", "reserve"]},
            }
            if not is_manager:
                flt["added_by_user_id"] = requester_oid
            result = await self.db.participants.update_one(
                flt,
                {"$set": {"status": "removed", "manual_reserve": False, "updated_at": datetime.now(timezone.utc)}},
            )
            if result.modified_count:
                max_players = game_doc.get("max_players") if game_doc is not None else None
                if max_players is None:
                    loaded_game = await self.db.games.find_one({"_id": game_oid})
                    if loaded_game:
                        max_players = loaded_game.get("max_players")
                if max_players is not None:
                    await self._normalize_roster_unlocked(game_id, max_players)
                return True
            return False

    async def cancel_friend(
        self,
        game_id: dict | str | ObjectId,
        friend_id: str | ObjectId,
        added_by_user_id: ObjectId | str,
    ) -> bool:
        return await self.remove_friend(game_id, friend_id, added_by_user_id, is_manager=False)

    async def admin_add_player(
        self,
        game: dict,
        user: dict,
        *,
        status: str = "confirmed",
    ) -> dict:
        participant = await self.join_player(game, user)
        if status == "reserve" and participant is not None:
            await self.move_to_reserve(str(game["_id"]), str(participant["_id"]))
            refreshed = await self.get(participant["_id"])
            if refreshed is not None:
                return refreshed
        return participant

    async def admin_remove_participant(
        self,
        game: dict | str | ObjectId,
        participant_id: str | ObjectId,
    ) -> bool:
        game_oid, game_doc = _extract_game_id(game)
        part_oid = _to_object_id(participant_id)
        if game_oid is None or part_oid is None:
            return False
        game_id = str(game_oid)

        async with roster_lock(game_id):
            game_doc = await self._registration(game_oid, game_doc, manager=True)
            result = await self.db.participants.update_one(
                {
                    "_id": part_oid,
                    "game_id": game_oid,
                    "status": {"$in": ["confirmed", "reserve"]},
                },
                {"$set": {"status": "removed", "manual_reserve": False, "updated_at": datetime.now(timezone.utc)}},
            )
            if result.modified_count:
                max_players = game_doc.get("max_players") if game_doc is not None else None
                if max_players is None:
                    loaded_game = await self.db.games.find_one({"_id": game_oid})
                    if loaded_game:
                        max_players = loaded_game.get("max_players")
                if max_players is not None:
                    await self._normalize_roster_unlocked(game_id, max_players)
                return True
            return False

    async def normalize_roster(self, game_id: str | ObjectId, max_players: int) -> None:
        game_oid = _to_object_id(game_id)
        if game_oid is None:
            return
        gid = str(game_oid)
        async with roster_lock(gid):
            await self._normalize_roster_unlocked(gid, max_players)

    async def _normalize_roster_unlocked(self, game_id: str, max_players: int) -> None:
        """Первые max_players обычных активных участников становятся confirmed, остальные reserve.
        Участники с флагом manual_reserve=True остаются в резерве.
        """
        from pymongo import UpdateOne
        cursor = self.db.participants.find({
            "game_id": ObjectId(game_id),
            "status": {"$in": ["confirmed", "reserve"]},
        }).sort([("position", 1), ("_id", 1)])
        active = [doc async for doc in cursor]
        now = datetime.now(timezone.utc)
        operations = []
        confirmed_slots_used = 0
        for participant in active:
            if participant.get("manual_reserve"):
                new_status = "reserve"
            elif confirmed_slots_used < max_players:
                new_status = "confirmed"
                confirmed_slots_used += 1
            else:
                new_status = "reserve"
            if participant.get("status") != new_status:
                operations.append(
                    UpdateOne(
                        {
                            "_id": participant["_id"],
                            "status": {"$in": ["confirmed", "reserve"]},
                        },
                        {"$set": {"status": new_status, "updated_at": now, "place_changed_at": now}},
                    )
                )
        if operations:
            if hasattr(self.db.participants, "bulk_write"):
                res = self.db.participants.bulk_write(operations, ordered=False)
                if hasattr(res, "__await__"):
                    await res
            else:
                for op in operations:
                    await self.db.participants.update_one(op._filter, op._doc)

        if confirmed_slots_used < max_players:
            full = {"_id": ObjectId(game_id), "status": "full"}
            game = await self.db.games.find_one(full)
            if game and game.get("status") == "full":
                status = "friends_allowed" if game.get("friends_allowed") else "registration_open"
                await self.db.games.update_one(full, {"$set": {"status": status, "updated_at": now}})

    async def move_to_confirmed(self, game_id: str | ObjectId, participant_id: str | ObjectId) -> bool:
        """Перемещает игрока в основу, присваивая приоритетную позицию и нормализуя состав."""
        game_oid = _to_object_id(game_id)
        part_oid = _to_object_id(participant_id)
        if game_oid is None or part_oid is None:
            return False
        gid = str(game_oid)
        async with roster_lock(gid):
            game = await self._registration(game_oid, manager=True)
            new_pos = await self._next_priority_position(gid)
            now = datetime.now(timezone.utc)
            result = await self.db.participants.update_one(
                {"_id": part_oid, "game_id": game_oid, "status": {"$in": ["confirmed", "reserve"]}},
                {"$set": {
                    "position": new_pos,
                    "status": "confirmed",
                    "manual_reserve": False,
                    "updated_at": now,
                    "place_changed_at": now,
                }},
            )
            if not result.matched_count:
                return False
            if game:
                await self._normalize_roster_unlocked(gid, game.get("max_players", 15))
            return True

    async def move_to_reserve(self, game_id: str | ObjectId, participant_id: str | ObjectId) -> bool:
        """Перемещает игрока в резерв, сохраняя ручной резерв даже при неполном составе."""
        game_oid = _to_object_id(game_id)
        part_oid = _to_object_id(participant_id)
        if game_oid is None or part_oid is None:
            return False
        gid = str(game_oid)
        async with roster_lock(gid):
            game = await self._registration(game_oid, manager=True)
            new_pos = await self.next_position(gid)
            now = datetime.now(timezone.utc)
            result = await self.db.participants.update_one(
                {"_id": part_oid, "game_id": game_oid, "status": {"$in": ["confirmed", "reserve"]}},
                {"$set": {
                    "position": new_pos,
                    "status": "reserve",
                    "manual_reserve": True,
                    "updated_at": now,
                    "place_changed_at": now,
                }},
            )
            if not result.matched_count:
                return False
            if game:
                await self._normalize_roster_unlocked(gid, game.get("max_players", 15))
            return True

    async def promote_from_reserve(self, game_id: str | ObjectId) -> dict | None:
        game_oid = _to_object_id(game_id)
        if game_oid is None:
            return None
        gid = str(game_oid)
        async with roster_lock(gid):
            game = await self.db.games.find_one({"_id": game_oid})
            if not game:
                return None
            before_cursor = self.db.participants.find({
                "game_id": game_oid,
                "status": "reserve",
            }).sort([("position", 1), ("_id", 1)])
            reserve_ids = [doc["_id"] async for doc in before_cursor]
            if not reserve_ids:
                return None
            await self._normalize_roster_unlocked(gid, game.get("max_players", 15))
            return await self.db.participants.find_one({
                "game_id": game_oid,
                "_id": {"$in": reserve_ids},
                "status": "confirmed",
            })

    promote_next_reserve = promote_from_reserve
