import asyncio
from collections import OrderedDict
from datetime import datetime, timezone
from bson import ObjectId
from pymongo.errors import DuplicateKeyError


_ROSTER_LOCKS: OrderedDict[str, asyncio.Lock] = OrderedDict()
_MAX_ROSTER_LOCKS = 512


def _get_roster_lock(game_id: str) -> asyncio.Lock:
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


class ParticipantRepository:
    def __init__(self, db):
        self.db = db

    async def list_by_game(self, game_id: str) -> list[dict]:
        if not ObjectId.is_valid(game_id):
            return []
        cursor = self.db.participants.find({
            "game_id": ObjectId(game_id),
            "status": {"$ne": "removed"},
        }).sort([("position", 1), ("_id", 1)])
        return [doc async for doc in cursor]

    async def count_confirmed(self, game_id: str) -> int:
        if not ObjectId.is_valid(game_id):
            return 0
        return await self.db.participants.count_documents({"game_id": ObjectId(game_id), "status": "confirmed"})

    async def count_friends_by_user(self, game_id: str, telegram_id: int) -> int:
        if not ObjectId.is_valid(game_id):
            return 0
        return await self.db.participants.count_documents({
            "game_id": ObjectId(game_id),
            "type": "friend",
            "added_by_telegram_id": telegram_id,
            "status": {"$in": ["confirmed", "reserve"]},
        })

    async def list_friends_by_user(self, game_id: str, telegram_id: int) -> list[dict]:
        if not ObjectId.is_valid(game_id):
            return []
        cursor = self.db.participants.find({
            "game_id": ObjectId(game_id),
            "type": "friend",
            "added_by_telegram_id": telegram_id,
            "status": {"$in": ["confirmed", "reserve"]},
        }).sort([("position", 1), ("_id", 1)])
        return [doc async for doc in cursor]

    async def get(self, participant_id: str) -> dict | None:
        if not ObjectId.is_valid(participant_id):
            return None
        return await self.db.participants.find_one({"_id": ObjectId(participant_id)})

    async def get_player(self, game_id: str, telegram_id: int) -> dict | None:
        if not ObjectId.is_valid(game_id):
            return None
        return await self.db.participants.find_one({
            "game_id": ObjectId(game_id),
            "telegram_id": telegram_id,
            "type": "player",
        })

    async def next_position(self, game_id: str) -> int:
        from pymongo import ReturnDocument
        oid = ObjectId(game_id)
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

    async def _next_priority_position(self, game_id: str) -> int:
        from pymongo import ReturnDocument
        oid = ObjectId(game_id)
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

    async def join_player(self, game: dict, tg_user) -> dict:
        game_id = str(game["_id"])
        async with _get_roster_lock(game_id):
            current = await self.count_confirmed(game_id)
            status = "confirmed" if current < game["max_players"] else "reserve"
            now = datetime.now(timezone.utc)
            display_name = tg_user.full_name or tg_user.username or str(tg_user.id)
            query = {"game_id": game["_id"], "telegram_id": tg_user.id, "type": "player"}
            existing = await self.db.participants.find_one(query)

            if existing:
                update_doc = {
                    "status": status,
                    "manual_reserve": False,
                    "display_name": display_name,
                    "added_by_telegram_id": None,
                    "updated_at": now,
                }
                if existing.get("status") not in ("confirmed", "reserve"):
                    update_doc["position"] = await self.next_position(game_id)
                await self.db.participants.update_one(query, {"$set": update_doc})
            else:
                doc = {
                    "game_id": game["_id"],
                    "telegram_id": tg_user.id,
                    "type": "player",
                    "status": status,
                    "manual_reserve": False,
                    "added_by_telegram_id": None,
                    "display_name": display_name,
                    "position": await self.next_position(game_id),
                    "created_at": now,
                    "updated_at": now,
                }
                try:
                    await self.db.participants.insert_one(doc)
                except DuplicateKeyError:
                    await self.db.participants.update_one(
                        query,
                        {"$set": {
                            "status": status,
                            "manual_reserve": False,
                            "display_name": display_name,
                            "updated_at": now,
                        }},
                    )

            await self._normalize_roster_unlocked(game_id, game["max_players"])
            return await self.db.participants.find_one(query)

    async def decline_player(self, game_id: str, tg_user) -> bool:
        async with _get_roster_lock(game_id):
            now = datetime.now(timezone.utc)
            result = await self.db.participants.update_one(
                {
                    "game_id": ObjectId(game_id),
                    "telegram_id": tg_user.id,
                    "type": "player",
                    "status": {"$in": ["confirmed", "reserve"]},
                },
                {"$set": {"status": "declined", "manual_reserve": False, "updated_at": now}},
                upsert=False,
            )
            modified = bool(getattr(result, "modified_count", 1) > 0)
            if modified:
                game = await self.db.games.find_one({"_id": ObjectId(game_id)})
                if game:
                    await self._normalize_roster_unlocked(game_id, game["max_players"])
            return modified

    async def add_friend(
        self,
        game: dict,
        added_by_telegram_id: int,
        friend_name: str,
        *,
        max_friends: int | None = None,
    ) -> dict | None:
        game_id = str(game["_id"])
        async with _get_roster_lock(game_id):
            if max_friends is not None:
                count = await self.count_friends_by_user(game_id, added_by_telegram_id)
                if count >= max_friends:
                    return None
            current = await self.count_confirmed(game_id)
            status = "confirmed" if current < game["max_players"] else "reserve"
            now = datetime.now(timezone.utc)
            doc = {
                "game_id": game["_id"],
                "telegram_id": None,
                "type": "friend",
                "status": status,
                "manual_reserve": False,
                "added_by_telegram_id": added_by_telegram_id,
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
        added_by_telegram_id: int,
        status: str = "confirmed",
    ) -> dict:
        game_id = str(game["_id"])
        async with _get_roster_lock(game_id):
            now = datetime.now(timezone.utc)
            is_manual_reserve = status == "reserve"
            position = await self.next_position(game_id)
            doc = {
                "game_id": game["_id"],
                "telegram_id": None,
                "type": "guest",
                "status": "reserve" if is_manual_reserve else "confirmed",
                "manual_reserve": is_manual_reserve,
                "added_by_telegram_id": added_by_telegram_id,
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

    async def cancel_friend(self, game_id: str, friend_id: str, added_by_telegram_id: int) -> bool:
        if not (ObjectId.is_valid(game_id) and ObjectId.is_valid(friend_id)):
            return False
        async with _get_roster_lock(game_id):
            result = await self.db.participants.update_one(
                {
                    "_id": ObjectId(friend_id),
                    "game_id": ObjectId(game_id),
                    "type": "friend",
                    "added_by_telegram_id": added_by_telegram_id,
                    "status": {"$in": ["confirmed", "reserve"]},
                },
                {"$set": {"status": "removed", "manual_reserve": False, "updated_at": datetime.now(timezone.utc)}},
            )
            if result.modified_count:
                game = await self.db.games.find_one({"_id": ObjectId(game_id)})
                if game:
                    await self._normalize_roster_unlocked(game_id, game["max_players"])
                return True
            return False

    async def normalize_roster(self, game_id: str, max_players: int) -> None:
        async with _get_roster_lock(game_id):
            await self._normalize_roster_unlocked(game_id, max_players)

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
                        {"$set": {"status": new_status, "updated_at": now}},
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

    async def move_to_confirmed(self, game_id: str, participant_id: str) -> None:
        """Перемещает игрока в основу, присваивая приоритетную позицию и нормализуя состав."""
        async with _get_roster_lock(game_id):
            new_pos = await self._next_priority_position(game_id)
            await self.db.participants.update_one(
                {"_id": ObjectId(participant_id), "game_id": ObjectId(game_id)},
                {"$set": {
                    "position": new_pos,
                    "status": "confirmed",
                    "manual_reserve": False,
                    "updated_at": datetime.now(timezone.utc),
                }},
            )
            game = await self.db.games.find_one({"_id": ObjectId(game_id)})
            if game:
                await self._normalize_roster_unlocked(game_id, game.get("max_players", 15))

    async def move_to_reserve(self, game_id: str, participant_id: str) -> None:
        """Перемещает игрока в резерв, сохраняя ручной резерв даже при неполном составе."""
        async with _get_roster_lock(game_id):
            new_pos = await self.next_position(game_id)
            await self.db.participants.update_one(
                {"_id": ObjectId(participant_id), "game_id": ObjectId(game_id)},
                {"$set": {
                    "position": new_pos,
                    "status": "reserve",
                    "manual_reserve": True,
                    "updated_at": datetime.now(timezone.utc),
                }},
            )
            game = await self.db.games.find_one({"_id": ObjectId(game_id)})
            if game:
                await self._normalize_roster_unlocked(game_id, game.get("max_players", 15))

    async def promote_from_reserve(self, game_id: str) -> dict | None:
        async with _get_roster_lock(game_id):
            game = await self.db.games.find_one({"_id": ObjectId(game_id)})
            if not game:
                return None
            before_cursor = self.db.participants.find({
                "game_id": ObjectId(game_id),
                "status": "reserve",
            }).sort([("position", 1), ("_id", 1)])
            reserve_ids = [doc["_id"] async for doc in before_cursor]
            if not reserve_ids:
                return None
            await self._normalize_roster_unlocked(game_id, game.get("max_players", 15))
            return await self.db.participants.find_one({
                "game_id": ObjectId(game_id),
                "_id": {"$in": reserve_ids},
                "status": "confirmed",
            })
