import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from pymongo import ReturnDocument


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


class AuthTokenRepository:
    def __init__(self, db):
        self.db = db

    async def create_token(
        self,
        user_id: ObjectId,
        token_type: str,
        ttl_seconds: int,
        target_email: str | None = None,
    ) -> str:
        """Create a single-use auth token, store its SHA-256 hash, and return the raw token."""
        oid = ObjectId(user_id) if isinstance(user_id, str) else user_id
        raw_token = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc)
        normalized_email = (
            target_email.strip().lower()
            if isinstance(target_email, str) and target_email.strip()
            else None
        )
        doc = {
            "type": token_type,
            "user_id": oid,
            "token_hash": _hash_token(raw_token),
            "target_email": normalized_email,
            "expires_at": now + timedelta(seconds=ttl_seconds),
            "used_at": None,
            "created_at": now,
        }
        await self.db.auth_tokens.insert_one(doc)
        return raw_token

    async def consume_token(self, raw_token: str, token_type: str) -> dict | None:
        """Atomically mark a matching unused, non-expired token as used and return it."""
        if not raw_token:
            return None
        now = datetime.now(timezone.utc)
        return await self.db.auth_tokens.find_one_and_update(
            {
                "token_hash": _hash_token(raw_token),
                "type": token_type,
                "used_at": None,
                "expires_at": {"$gt": now},
            },
            {"$set": {"used_at": now}},
            return_document=ReturnDocument.AFTER,
        )
