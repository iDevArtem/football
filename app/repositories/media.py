"""Repository for binary image storage in the ``media`` collection."""

from datetime import datetime, timezone

from bson import Binary, ObjectId

from app.footbolink import PRODUCT


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


class MediaRepository:
    def __init__(self, db):
        self.db = db

    async def create_media(
        self,
        owner_user_id: ObjectId | str,
        scope: str,
        content_type: str,
        data: bytes,
    ) -> dict:
        """Persist a validated binary media document and return it with ``_id``."""
        owner_oid = _to_object_id(owner_user_id)
        if owner_oid is None:
            raise ValueError("Invalid owner_user_id")

        doc = {
            "owner_user_id": owner_oid,
            "product": PRODUCT,
            "scope": scope,
            "content_type": content_type,
            "data": Binary(data),
            "size": len(data),
            "created_at": datetime.now(timezone.utc),
        }
        await self.db.media.insert_one(doc)
        return doc

    async def get_by_id(self, media_id: ObjectId | str) -> dict | None:
        """Fetch a media document by ObjectId or return ``None`` if invalid/missing."""
        oid = _to_object_id(media_id)
        if oid is None:
            return None
        return await self.db.media.find_one({"_id": oid, "product": {"$in": [PRODUCT, None]}})
