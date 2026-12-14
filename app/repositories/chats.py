"""Repository for Telegram ``chats`` with canonical ``user_id`` tracking and club linking."""

from datetime import datetime, timezone

from bson import ObjectId
from pymongo import ReturnDocument


class ChatAlreadyLinkedError(ValueError):
    """Raised when attempting to link a chat already bound to another club."""


class ChatNotFoundError(ValueError):
    """Raised when a target Telegram chat does not exist or is inactive."""


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


class ChatRepository:
    def __init__(self, db):
        self.db = db

    async def upsert_chat(
        self,
        chat_id: int,
        title: str,
        chat_type: str,
        added_by: ObjectId | str | None = None,
    ) -> dict:
        now = datetime.now(timezone.utc)
        added_by_oid = _to_object_id(added_by) if added_by is not None else None
        if added_by is not None and added_by_oid is None:
            raise ValueError("Invalid added_by user_id")

        doc = {
            "chat_id": chat_id,
            "title": title,
            "type": chat_type,
            "is_active": True,
            "updated_at": now,
        }
        set_on_insert: dict = {
            "created_at": now,
            "club_id": None,
        }
        update_ops: dict = {
            "$set": doc,
            "$setOnInsert": set_on_insert,
        }
        if added_by_oid is not None:
            set_on_insert["added_by"] = added_by_oid
            update_ops["$addToSet"] = {"member_user_ids": added_by_oid}
        else:
            set_on_insert["added_by"] = None
            set_on_insert["member_user_ids"] = []

        await self.db.chats.update_one(
            {"chat_id": chat_id},
            update_ops,
            upsert=True,
        )
        return doc

    async def add_member(self, chat_id: int, user_id: ObjectId | str) -> None:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            raise ValueError("Invalid user_id")
        await self.db.chats.update_one(
            {"chat_id": chat_id},
            {
                "$addToSet": {"member_user_ids": user_oid},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )

    async def remove_member(self, chat_id: int, user_id: ObjectId | str) -> None:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            raise ValueError("Invalid user_id")
        now = datetime.now(timezone.utc)
        await self.db.chats.update_one(
            {"chat_id": chat_id},
            {
                "$pull": {"member_user_ids": user_oid},
                "$set": {"updated_at": now},
            },
        )
        # Clear added_by if this user was the original adder so stale access is not retained
        await self.db.chats.update_one(
            {"chat_id": chat_id, "added_by": user_oid},
            {"$set": {"added_by": None, "updated_at": now}},
        )

    async def list_candidate_chats_for_user(self, user_id: ObjectId | str) -> list[dict]:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            return []
        cursor = self.db.chats.find(
            {
                "is_active": True,
                "$or": [{"added_by": user_oid}, {"member_user_ids": user_oid}],
            }
        ).sort("title", 1)
        return [doc async for doc in cursor]

    async def list_active_chats(self) -> list[dict]:
        cursor = self.db.chats.find({"is_active": True}).sort("title", 1)
        return [doc async for doc in cursor]

    async def set_active_status(self, chat_id: int, is_active: bool) -> None:
        await self.db.chats.update_one(
            {"chat_id": chat_id},
            {
                "$set": {
                    "is_active": is_active,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
        )

    async def get_by_chat_id(self, chat_id: int) -> dict | None:
        return await self.db.chats.find_one({"chat_id": int(chat_id)})

    async def list_by_club(
        self,
        club_id: ObjectId | str,
        *,
        active_only: bool = True,
    ) -> list[dict]:
        club_oid = _to_object_id(club_id)
        if club_oid is None:
            return []
        flt: dict = {"club_id": club_oid}
        if active_only:
            flt["is_active"] = True
        cursor = self.db.chats.find(flt).sort("title", 1)
        return [doc async for doc in cursor]

    async def link_to_club(self, chat_id: int, club_id: ObjectId | str) -> dict:
        """Atomically link an active Telegram chat to ``club_id`` (1 chat -> max 1 club)."""
        club_oid = _to_object_id(club_id)
        if club_oid is None:
            raise ValueError("Invalid club_id")

        now = datetime.now(timezone.utc)
        updated = await self.db.chats.find_one_and_update(
            {
                "chat_id": int(chat_id),
                "is_active": True,
                "$or": [
                    {"club_id": None},
                    {"club_id": {"$exists": False}},
                    {"club_id": club_oid},
                ],
            },
            {"$set": {"club_id": club_oid, "updated_at": now}},
            return_document=ReturnDocument.AFTER,
        )
        if updated is not None:
            return updated

        existing = await self.get_by_chat_id(chat_id)
        if existing is None or not existing.get("is_active", False):
            raise ChatNotFoundError("Chat not found or inactive")
        raise ChatAlreadyLinkedError("Chat is already linked to another club")

    async def unlink_from_club(self, chat_id: int, club_id: ObjectId | str) -> bool:
        """Unlink a Telegram chat from ``club_id``."""
        club_oid = _to_object_id(club_id)
        if club_oid is None:
            return False
        res = await self.db.chats.update_one(
            {"chat_id": int(chat_id), "club_id": club_oid},
            {"$set": {"club_id": None, "updated_at": datetime.now(timezone.utc)}},
        )
        return res.modified_count > 0
