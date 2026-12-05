from datetime import datetime, timezone
from bson import ObjectId


class PaymentRepository:
    def __init__(self, db):
        self.db = db

    async def ensure_for_game(self, game_id: str, amount: int, excluded_participant_ids: set[str] | list[str] | None = None) -> None:
        excluded = set(str(pid) for pid in (excluded_participant_ids or []))
        cursor = self.db.participants.find({
            "game_id": ObjectId(game_id),
            "status": {"$in": ["confirmed", "reserve"]},
        })
        now = datetime.now(timezone.utc)
        async for participant in cursor:
            pid = participant["_id"]
            is_excluded = str(pid) in excluded
            existing = await self.db.payments.find_one({"game_id": ObjectId(game_id), "participant_id": pid})
            if is_excluded:
                await self.db.payments.update_one(
                    {"game_id": ObjectId(game_id), "participant_id": pid},
                    {
                        "$set": {
                            "amount": 0,
                            "status": "not_played",
                            "payment_method": None,
                            "confirmed_by_admin": True,
                            "updated_at": now,
                        },
                        "$setOnInsert": {
                            "game_id": ObjectId(game_id),
                            "participant_id": pid,
                            "confirmed_by_user": False,
                            "created_at": now,
                        },
                    },
                    upsert=True,
                )
            else:
                set_fields = {
                    "amount": amount,
                    "updated_at": now,
                }
                if not existing or existing.get("status") != "paid":
                    set_fields["status"] = "pending"
                    set_fields["payment_method"] = None
                    set_fields["confirmed_by_admin"] = False
                await self.db.payments.update_one(
                    {"game_id": ObjectId(game_id), "participant_id": pid},
                    {
                        "$set": set_fields,
                        "$setOnInsert": {
                            "game_id": ObjectId(game_id),
                            "participant_id": pid,
                            "confirmed_by_user": False,
                            "created_at": now,
                        },
                    },
                    upsert=True,
                )

    async def _get_game_price(self, game_id: str) -> int | None:
        games_col = getattr(self.db, "games", None)
        find_one = getattr(games_col, "find_one", None)
        if not callable(find_one):
            return None
        res = find_one({"_id": ObjectId(game_id)})
        if hasattr(res, "__await__"):
            game = await res
        elif isinstance(res, dict):
            game = res
        else:
            return None
        if isinstance(game, dict):
            price = game.get("price")
            if isinstance(price, (int, float)) and price > 0:
                return int(price)
        return None

    async def toggle_payment_method(
        self,
        game_id: str,
        participant_id: str,
        payment_method: str,
        actor_telegram_id: int,
        is_admin: bool = False,
    ) -> dict:
        if payment_method not in {"card", "cash"}:
            return {"ok": False, "reason": "invalid_method"}

        participant = await self.db.participants.find_one({
            "_id": ObjectId(participant_id),
            "game_id": ObjectId(game_id),
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return {"ok": False, "reason": "not_found"}

        if not is_admin:
            p_type = participant.get("type")
            if p_type == "friend":
                if participant.get("added_by_telegram_id") != actor_telegram_id:
                    return {"ok": False, "reason": "forbidden"}
            elif p_type == "player":
                if participant.get("telegram_id") != actor_telegram_id:
                    return {"ok": False, "reason": "forbidden"}
            else:
                return {"ok": False, "reason": "forbidden"}

        existing = await self.db.payments.find_one({
            "game_id": ObjectId(game_id),
            "participant_id": participant["_id"],
        })
        if not existing:
            return {"ok": False, "reason": "not_found"}

        if not is_admin and existing.get("status") == "not_played":
            return {"ok": False, "reason": "not_played"}

        now = datetime.now(timezone.utc)
        if existing.get("status") == "paid" and existing.get("payment_method") == payment_method:
            new_status = "pending"
            new_method = None
            action = "cancelled"
            set_fields = {
                "status": new_status,
                "payment_method": new_method,
                "confirmed_by_user": False,
                "confirmed_by_admin": False,
                "updated_at": now,
            }
        else:
            action = "switched" if existing.get("status") == "paid" else "paid"
            new_status = "paid"
            new_method = payment_method
            set_fields = {
                "status": new_status,
                "payment_method": new_method,
                "confirmed_by_user": not is_admin,
                "confirmed_by_admin": is_admin,
                "updated_at": now,
            }
            if existing.get("status") == "not_played" or not existing.get("amount"):
                restored_price = await self._get_game_price(game_id)
                if restored_price is not None:
                    set_fields["amount"] = restored_price

        result = await self.db.payments.update_one(
            {"game_id": ObjectId(game_id), "participant_id": participant["_id"]},
            {"$set": set_fields},
            upsert=False,
        )
        if result.matched_count == 0:
            return {"ok": False, "reason": "not_found"}

        return {
            "ok": True,
            "action": action,
            "status": new_status,
            "payment_method": new_method,
        }

    async def toggle_payment_by_user(
        self,
        game_id: str,
        telegram_id: int,
        payment_method: str,
    ) -> dict:
        if payment_method not in {"card", "cash"}:
            return {"ok": False, "reason": "invalid_method"}

        participant = await self.db.participants.find_one({
            "game_id": ObjectId(game_id),
            "telegram_id": telegram_id,
            "type": "player",
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return {"ok": False, "reason": "not_found"}

        return await self.toggle_payment_method(
            game_id=game_id,
            participant_id=str(participant["_id"]),
            payment_method=payment_method,
            actor_telegram_id=telegram_id,
            is_admin=False,
        )

    async def mark_paid_by_user(self, game_id: str, telegram_id: int, payment_method: str = "card") -> bool:
        if payment_method not in {"card", "cash"}:
            return False
        participant = await self.db.participants.find_one({
            "game_id": ObjectId(game_id),
            "telegram_id": telegram_id,
            "type": "player",
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return False

        existing = await self.db.payments.find_one({
            "game_id": ObjectId(game_id),
            "participant_id": participant["_id"],
        })
        if existing and existing.get("status") == "not_played":
            return False

        result = await self.db.payments.update_one(
            {"game_id": ObjectId(game_id), "participant_id": participant["_id"]},
            {"$set": {
                "status": "paid",
                "payment_method": payment_method,
                "confirmed_by_user": True,
                "updated_at": datetime.now(timezone.utc),
            }},
            upsert=False,
        )
        return result.matched_count > 0

    async def mark_not_played_by_user(self, game_id: str, telegram_id: int) -> bool:
        # Игрокам больше недоступна смена статуса на "не играл"
        return False

    async def mark_by_participant_id(
        self,
        game_id: str,
        participant_id: str,
        status: str,
        actor_telegram_id: int,
        is_admin: bool = False,
        payment_method: str | None = None,
    ) -> bool:
        if status not in {"paid", "not_played", "pending"}:
            return False
        if status == "not_played" and not is_admin:
            return False

        participant = await self.db.participants.find_one({
            "_id": ObjectId(participant_id),
            "game_id": ObjectId(game_id),
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return False
        if participant.get("type") == "friend" and not is_admin:
            if participant.get("added_by_telegram_id") != actor_telegram_id:
                return False
        elif participant.get("type") == "player" and not is_admin:
            if participant.get("telegram_id") != actor_telegram_id:
                return False
        elif participant.get("type") == "guest" and not is_admin:
            return False

        existing = await self.db.payments.find_one({
            "game_id": ObjectId(game_id),
            "participant_id": participant["_id"],
        })
        if not is_admin and existing and existing.get("status") == "not_played":
            return False

        set_fields = {
            "status": status,
            "confirmed_by_user": not is_admin,
            "confirmed_by_admin": is_admin,
            "updated_at": datetime.now(timezone.utc),
        }
        if status == "not_played":
            set_fields["payment_method"] = None
            set_fields["amount"] = 0
        elif status == "pending":
            set_fields["payment_method"] = None
            if not existing or existing.get("status") == "not_played" or not existing.get("amount"):
                restored_price = await self._get_game_price(game_id)
                if restored_price is not None:
                    set_fields["amount"] = restored_price
        else:
            if payment_method in {"card", "cash"}:
                set_fields["payment_method"] = payment_method
            else:
                set_fields["payment_method"] = (existing.get("payment_method") if existing else None) or "card"
            if not existing or existing.get("status") == "not_played" or not existing.get("amount"):
                restored_price = await self._get_game_price(game_id)
                if restored_price is not None:
                    set_fields["amount"] = restored_price

        result = await self.db.payments.update_one(
            {"game_id": ObjectId(game_id), "participant_id": participant["_id"]},
            {"$set": set_fields},
            upsert=False,
        )
        return result.matched_count > 0

    async def list_by_game(self, game_id: str) -> list[dict]:
        pipeline = [
            {"$match": {"game_id": ObjectId(game_id)}},
            {"$lookup": {"from": "participants", "localField": "participant_id", "foreignField": "_id", "as": "participant"}},
            {"$unwind": "$participant"},
            {"$sort": {"participant.position": 1}},
        ]
        cursor = await self.db.payments.aggregate(pipeline)
        return [doc async for doc in cursor]
