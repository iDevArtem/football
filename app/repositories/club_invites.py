"""Repository for ``club_invites`` with atomic consumption."""

import secrets
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import ReturnDocument

from app.services.club_permissions import VALID_CLUB_ROLES


class InviteExpiredOrExhaustedError(ValueError):
    """Raised when an invite token is missing, revoked, expired, or has reached max_uses."""


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


class ClubInviteRepository:
    def __init__(self, db):
        self.db = db

    async def create_invite(
        self,
        club_id: ObjectId | str,
        created_by: ObjectId | str,
        default_roles: list[str],
        max_uses: int | None = None,
        expires_at: datetime | None = None,
    ) -> dict:
        """Create an invite token for a club with validated default roles and optional limits."""
        club_oid = _to_object_id(club_id)
        creator_oid = _to_object_id(created_by)
        if club_oid is None or creator_oid is None:
            raise ValueError("Invalid club_id or created_by")

        normalized_roles = list(dict.fromkeys(default_roles or []))
        if not normalized_roles or any(role not in VALID_CLUB_ROLES for role in normalized_roles):
            raise ValueError("Invalid default_roles for club invite")

        if max_uses is not None:
            max_uses = int(max_uses)
            if max_uses < 1:
                raise ValueError("max_uses must be at least 1")

        if expires_at is not None and expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)

        doc = {
            "club_id": club_oid,
            "token": secrets.token_urlsafe(24),
            "created_by": creator_oid,
            "default_roles": normalized_roles,
            "max_uses": max_uses,
            "uses_count": 0,
            "expires_at": expires_at,
            "is_active": True,
            "created_at": datetime.now(timezone.utc),
        }
        await self.db.club_invites.insert_one(doc)
        return doc

    async def get_by_token(self, token: str) -> dict | None:
        clean = (token or "").strip()
        if not clean:
            return None
        return await self.db.club_invites.find_one({"token": clean})

    async def list_active(self, club_id: ObjectId | str) -> list[dict]:
        club_oid = _to_object_id(club_id)
        if club_oid is None:
            return []
        cursor = self.db.club_invites.find(
            {"club_id": club_oid, "is_active": True}
        ).sort("created_at", -1)
        return [doc async for doc in cursor]

    async def revoke(self, club_id: ObjectId | str, invite_id: ObjectId | str) -> bool:
        club_oid = _to_object_id(club_id)
        invite_oid = _to_object_id(invite_id)
        if club_oid is None or invite_oid is None:
            return False
        res = await self.db.club_invites.update_one(
            {"_id": invite_oid, "club_id": club_oid, "is_active": True},
            {"$set": {"is_active": False}},
        )
        return res.modified_count > 0

    async def consume_invite(self, token: str) -> dict:
        """Atomically verify invite activity, expiry, and usage limit, incrementing ``uses_count``."""
        clean = (token or "").strip()
        if not clean:
            raise InviteExpiredOrExhaustedError("Invite is invalid, expired, or exhausted")

        now = datetime.now(timezone.utc)
        updated = await self.db.club_invites.find_one_and_update(
            {
                "token": clean,
                "is_active": True,
                "$and": [
                    {
                        "$or": [
                            {"expires_at": None},
                            {"expires_at": {"$gt": now}},
                        ]
                    },
                    {
                        "$or": [
                            {"max_uses": None},
                            {"$expr": {"$lt": ["$uses_count", "$max_uses"]}},
                        ]
                    },
                ],
            },
            {"$inc": {"uses_count": 1}},
            return_document=ReturnDocument.AFTER,
        )
        if updated is None:
            raise InviteExpiredOrExhaustedError("Invite is invalid, expired, or exhausted")
        return updated
