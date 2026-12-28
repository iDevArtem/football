from datetime import datetime, timezone
from bson import ObjectId
from app.services.game_money import CollectionConflict, balance, track_mark


class OrganizerPayment(Exception):
    """An organizer's receipt cannot be changed through personal payment buttons."""


def _check_personal_mark(payment):
    if payment and payment.get("status") == "paid" and payment.get("confirmed_by_admin"):
        raise OrganizerPayment("Оплату подтвердил организатор. Для исправления обратитесь к нему.")


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


class PaymentRepository:
    def __init__(self, db):
        self.db = db

    async def ensure_for_game(
        self,
        game_id: str,
        amount: int,
        excluded_participant_ids: set[str] | list[str] | None = None,
        *,
        session=None,
        updated_by_user_id: ObjectId | str | None = None,
    ) -> None:
        if not ObjectId.is_valid(game_id):
            return
        updated_by_oid = _to_object_id(updated_by_user_id) if updated_by_user_id is not None else None
        if updated_by_user_id is not None and updated_by_oid is None:
            raise ValueError("Invalid updated_by_user_id")

        game_oid = ObjectId(game_id)
        excluded = (
            set(str(pid) for pid in excluded_participant_ids)
            if excluded_participant_ids is not None
            else None
        )
        options = {"session": session} if session is not None else {}
        cursor = self.db.participants.find({
            "game_id": game_oid,
            "status": {"$in": ["confirmed", "reserve"]},
        }, **options)
        now = datetime.now(timezone.utc)
        async for participant in cursor:
            pid = participant["_id"]
            if excluded is not None:
                is_excluded = str(pid) in excluded
            else:
                # By default, reserve participants are excluded from payment
                is_excluded = participant.get("status") == "reserve"

            existing = await self.db.payments.find_one({"game_id": game_oid, "participant_id": pid}, **options)
            if not is_excluded and existing and existing.get("status") == "paid":
                continue
            fields = {
                "amount": 0 if is_excluded else amount,
                "status": "not_played" if is_excluded else "pending",
                "payment_method": None, "confirmed_by_user": False,
                "confirmed_by_admin": is_excluded, "updated_by_user_id": updated_by_oid,
                "updated_at": now,
            }
            if not is_excluded and existing and existing.get("advance") and balance(existing)["net"] >= amount * 100:
                fields.update(status="paid", confirmed_by_admin=True, payment_method=existing.get("payment_method"))
            query = {"game_id": game_oid, "participant_id": pid}
            if existing:
                query["status"] = existing["status"]
            track_mark(existing, query, fields, preserve=True)
            result = await self.db.payments.update_one(
                query, {"$set": fields, "$setOnInsert": {
                    "game_id": game_oid, "participant_id": pid, "created_at": now,
                }}, upsert=not existing, **options,
            )
            if existing and result.matched_count == 0:
                raise CollectionConflict("Отметки изменились. Проверьте состав ещё раз.")

    async def _get_game_price(self, game_id: str) -> int | None:
        if not ObjectId.is_valid(game_id):
            return None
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
        actor_user_id: ObjectId | str | None = None,
        is_admin: bool = False,
        *,
        updated_by_user_id: ObjectId | str | None = None,
        expected_version: int | None = None,
    ) -> dict:
        if payment_method not in {"card", "cash"}:
            return {"ok": False, "reason": "invalid_method"}
        if not (ObjectId.is_valid(game_id) and ObjectId.is_valid(participant_id)):
            return {"ok": False, "reason": "not_found"}

        actor_oid = _to_object_id(actor_user_id) if actor_user_id is not None else None
        audit_oid = (
            _to_object_id(updated_by_user_id)
            if updated_by_user_id is not None
            else actor_oid
        )

        game_oid = ObjectId(game_id)
        participant = await self.db.participants.find_one({
            "_id": ObjectId(participant_id),
            "game_id": game_oid,
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return {"ok": False, "reason": "not_found"}

        if not is_admin:
            if actor_oid is None:
                return {"ok": False, "reason": "forbidden"}
            p_type = participant.get("type")
            if p_type == "friend":
                if _to_object_id(participant.get("added_by_user_id")) != actor_oid:
                    return {"ok": False, "reason": "forbidden"}
            elif p_type == "player":
                if _to_object_id(participant.get("user_id")) != actor_oid:
                    return {"ok": False, "reason": "forbidden"}
            else:
                return {"ok": False, "reason": "forbidden"}

        existing = await self.db.payments.find_one({
            "game_id": game_oid,
            "participant_id": participant["_id"],
        })
        if not existing:
            return {"ok": False, "reason": "not_found"}

        if not is_admin and existing.get("status") == "not_played":
            return {"ok": False, "reason": "not_played"}
        _check_personal_mark(existing)

        # A personal debt confirmation pays the displayed remainder once. The
        # game and bot retain their toggle behaviour without a version.
        if expected_version is not None:
            bill = balance(existing)
            if bill["version"] != expected_version or not bill["debt"] or existing.get("status") == "paid":
                return {"ok": False, "reason": "stale"}

        now = datetime.now(timezone.utc)
        existing_status = existing.get("status")
        existing_method = existing.get("payment_method")

        if existing_status == "paid" and existing_method == payment_method:
            new_status = "pending"
            new_method = None
            action = "cancelled"
            set_fields = {
                "status": new_status,
                "payment_method": new_method,
                "confirmed_by_user": False,
                "confirmed_by_admin": False,
                "updated_by_user_id": audit_oid,
                "updated_at": now,
            }
        else:
            action = "switched" if existing_status == "paid" else "paid"
            new_status = "paid"
            new_method = payment_method
            set_fields = {
                "status": new_status,
                "payment_method": new_method,
                "confirmed_by_user": not is_admin,
                "confirmed_by_admin": is_admin,
                "updated_by_user_id": audit_oid,
                "updated_at": now,
            }
            if existing_status == "not_played" or not existing.get("amount"):
                restored_price = await self._get_game_price(game_id)
                if restored_price is not None:
                    set_fields["amount"] = restored_price

        update_filter: dict = {
            "game_id": game_oid,
            "participant_id": participant["_id"],
            "status": existing_status,
        }
        if not is_admin:
            update_filter["status"] = {"$eq": existing_status, "$ne": "not_played"}

        track_mark(existing, update_filter, set_fields)
        result = await self.db.payments.update_one(
            update_filter,
            {"$set": set_fields},
            upsert=False,
        )
        if result.matched_count == 0:
            if expected_version is not None:
                return {"ok": False, "reason": "stale"}
            latest = await self.db.payments.find_one({"game_id": game_oid, "participant_id": participant["_id"]})
            if not is_admin and latest and latest.get("status") == "not_played":
                return {"ok": False, "reason": "not_played"}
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
        user_id: ObjectId | str,
        payment_method: str,
        *,
        updated_by_user_id: ObjectId | str | None = None,
    ) -> dict:
        if payment_method not in {"card", "cash"}:
            return {"ok": False, "reason": "invalid_method"}
        user_oid = _to_object_id(user_id)
        if not ObjectId.is_valid(game_id) or user_oid is None:
            return {"ok": False, "reason": "not_found"}

        participant = await self.db.participants.find_one({
            "game_id": ObjectId(game_id),
            "user_id": user_oid,
            "type": "player",
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return {"ok": False, "reason": "not_found"}

        return await self.toggle_payment_method(
            game_id=game_id,
            participant_id=str(participant["_id"]),
            payment_method=payment_method,
            actor_user_id=user_oid,
            is_admin=False,
            updated_by_user_id=updated_by_user_id if updated_by_user_id is not None else user_oid,
        )

    async def mark_paid_by_user(
        self,
        game_id: str,
        user_id: ObjectId | str,
        payment_method: str = "card",
        *,
        updated_by_user_id: ObjectId | str | None = None,
    ) -> bool:
        if payment_method not in {"card", "cash"}:
            return False
        user_oid = _to_object_id(user_id)
        if not ObjectId.is_valid(game_id) or user_oid is None:
            return False
        audit_oid = _to_object_id(updated_by_user_id) if updated_by_user_id is not None else user_oid
        game_oid = ObjectId(game_id)
        participant = await self.db.participants.find_one({
            "game_id": game_oid,
            "user_id": user_oid,
            "type": "player",
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return False

        existing = await self.db.payments.find_one({
            "game_id": game_oid,
            "participant_id": participant["_id"],
        })
        if existing and existing.get("status") == "not_played":
            return False
        _check_personal_mark(existing)

        set_fields = {
            "status": "paid",
            "payment_method": payment_method,
            "confirmed_by_user": True,
            "confirmed_by_admin": False,
            "updated_by_user_id": audit_oid,
            "updated_at": datetime.now(timezone.utc),
        }
        if not existing or not existing.get("amount"):
            restored_price = await self._get_game_price(game_id)
            if restored_price is not None:
                set_fields["amount"] = restored_price

        query = {"game_id": game_oid, "participant_id": participant["_id"], "status": {"$ne": "not_played"}}
        track_mark(existing, query, set_fields)
        result = await self.db.payments.update_one(
            query,
            {"$set": set_fields},
            upsert=False,
        )
        return result.matched_count > 0

    async def mark_not_played_by_user(self, game_id: str, user_id: ObjectId | str) -> bool:
        # Игрокам больше недоступна смена статуса на "не играл"
        return False

    async def mark_by_participant_id(
        self,
        game_id: str,
        participant_id: str,
        status: str,
        actor_user_id: ObjectId | str | None = None,
        is_admin: bool = False,
        payment_method: str | None = None,
        *,
        updated_by_user_id: ObjectId | str | None = None,
    ) -> bool:
        if status not in {"paid", "not_played", "pending"}:
            return False
        if status == "not_played" and not is_admin:
            return False
        if not (ObjectId.is_valid(game_id) and ObjectId.is_valid(participant_id)):
            return False

        actor_oid = _to_object_id(actor_user_id) if actor_user_id is not None else None
        audit_oid = (
            _to_object_id(updated_by_user_id)
            if updated_by_user_id is not None
            else actor_oid
        )

        game_oid = ObjectId(game_id)
        participant = await self.db.participants.find_one({
            "_id": ObjectId(participant_id),
            "game_id": game_oid,
            "status": {"$in": ["confirmed", "reserve"]},
        })
        if not participant:
            return False
        if not is_admin:
            if actor_oid is None:
                return False
            p_type = participant.get("type")
            if p_type == "friend":
                if _to_object_id(participant.get("added_by_user_id")) != actor_oid:
                    return False
            elif p_type == "player":
                if _to_object_id(participant.get("user_id")) != actor_oid:
                    return False
            else:
                return False

        existing = await self.db.payments.find_one({
            "game_id": game_oid,
            "participant_id": participant["_id"],
        })
        if not is_admin and existing and existing.get("status") == "not_played":
            return False
        if not is_admin:
            _check_personal_mark(existing)

        now = datetime.now(timezone.utc)
        set_fields: dict = {
            "status": status,
            "confirmed_by_user": False if status == "pending" else (not is_admin),
            "confirmed_by_admin": False if status == "pending" else is_admin,
            "updated_by_user_id": audit_oid,
            "updated_at": now,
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

        update_filter: dict = {"game_id": game_oid, "participant_id": participant["_id"]}
        if not is_admin:
            update_filter["status"] = {"$ne": "not_played"}

        track_mark(existing, update_filter, set_fields)
        if is_admin and existing is None:
            result = await self.db.payments.update_one(
                update_filter,
                {
                    "$set": set_fields,
                    "$setOnInsert": {
                        "game_id": game_oid,
                        "participant_id": participant["_id"],
                        "created_at": now,
                    },
                },
                upsert=True,
            )
            return bool(result.matched_count > 0 or getattr(result, "upserted_id", None) is not None)

        result = await self.db.payments.update_one(
            update_filter,
            {"$set": set_fields},
            upsert=False,
        )
        return result.matched_count > 0

    async def personal_marks(self, entries: dict[ObjectId, list[ObjectId]]) -> dict[str, dict]:
        # Match the (game_id, participant_id) index without reading the receipt log.
        queries = [{"game_id": gid, "participant_id": {"$in": ids}} for gid, ids in entries.items() if ids]
        if not queries:
            return {}
        cursor = self.db.payments.find(
            {"$or": queries},
            {"participant_id": 1, "amount": 1, "status": 1, "settlement.product": 1,
             "settlement.currency": 1, "settlement.received": 1, "settlement.returned": 1,
             "settlement.version": 1},
        )
        return {str(row["participant_id"]): row async for row in cursor}

    async def list_by_game(self, game_id: str) -> list[dict]:
        if not ObjectId.is_valid(game_id):
            return []
        pipeline = [
            {"$match": {"game_id": ObjectId(game_id)}},
            {"$lookup": {"from": "participants", "localField": "participant_id", "foreignField": "_id", "as": "participant"}},
            {"$unwind": "$participant"},
            {"$match": {"participant.status": {"$in": ["confirmed", "reserve"]}}},
            {"$sort": {"participant.position": 1, "participant._id": 1}},
        ]
        cursor = await self.db.payments.aggregate(pipeline)
        return [doc async for doc in cursor]
