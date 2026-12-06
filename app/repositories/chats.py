from datetime import datetime, timezone


class ChatRepository:
    def __init__(self, db):
        self.db = db

    async def upsert_chat(self, chat_id: int, title: str, chat_type: str, added_by: int | None = None) -> dict:
        now = datetime.now(timezone.utc)
        doc = {
            "chat_id": chat_id,
            "title": title,
            "type": chat_type,
            "is_active": True,
            "updated_at": now,
        }
        set_on_insert: dict = {"created_at": now}
        update_ops: dict = {
            "$set": doc,
            "$setOnInsert": set_on_insert,
        }
        if added_by is not None:
            set_on_insert["added_by"] = added_by
            update_ops["$addToSet"] = {"member_ids": added_by}
        await self.db.chats.update_one(
            {"chat_id": chat_id},
            update_ops,
            upsert=True,
        )
        return doc

    async def add_member(self, chat_id: int, user_id: int) -> None:
        await self.db.chats.update_one(
            {"chat_id": chat_id},
            {
                "$addToSet": {"member_ids": user_id},
                "$set": {"updated_at": datetime.now(timezone.utc)},
            },
        )

    async def remove_member(self, chat_id: int, user_id: int) -> None:
        now = datetime.now(timezone.utc)
        await self.db.chats.update_one(
            {"chat_id": chat_id},
            {
                "$pull": {"member_ids": user_id},
                "$set": {"updated_at": now},
            },
        )
        # Also clear added_by if this user was the original adder so they aren't queried forever
        await self.db.chats.update_one(
            {"chat_id": chat_id, "added_by": user_id},
            {"$unset": {"added_by": ""}, "$set": {"updated_at": now}},
        )

    async def list_candidate_chats_for_user(self, user_id: int) -> list[dict]:
        cursor = self.db.chats.find(
            {
                "is_active": True,
                "$or": [{"added_by": user_id}, {"member_ids": user_id}],
            }
        ).sort("title", 1)
        return [doc async for doc in cursor]

    async def list_active_chats(self) -> list[dict]:
        cursor = self.db.chats.find({"is_active": True}).sort("title", 1)
        return [doc async for doc in cursor]

    async def set_active_status(self, chat_id: int, is_active: bool) -> None:
        await self.db.chats.update_one(
            {"chat_id": chat_id},
            {"$set": {
                "is_active": is_active,
                "updated_at": datetime.now(timezone.utc),
            }},
        )
