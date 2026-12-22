import hashlib
import secrets
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from pymongo import ReturnDocument

from app.footbolink import PRODUCT

# Unmarked one-time links were issued only by Footbolink before separation.
_TOKEN_SCOPE = {"product": {"$in": [PRODUCT, None]}}


def _hash_token(raw_token: str) -> str:
    return hashlib.sha256(raw_token.encode("utf-8")).hexdigest()


def _coerce_oid(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _as_utc(dt: datetime) -> datetime:
    return dt.replace(tzinfo=timezone.utc) if dt.tzinfo is None else dt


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
            "product": PRODUCT,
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
                **_TOKEN_SCOPE,
                "token_hash": _hash_token(raw_token),
                "type": token_type,
                "used_at": None,
                "expires_at": {"$gt": now},
            },
            {"$set": {"used_at": now}},
            return_document=ReturnDocument.AFTER,
        )

    async def create_telegram_login_token(self, ttl_seconds: int = 300) -> str:
        """Create a pending deep-link Telegram login token and return the raw token."""
        raw_token = secrets.token_urlsafe(32)
        now = datetime.now(timezone.utc)
        doc = {
            "product": PRODUCT,
            "type": "telegram_login",
            "token_hash": _hash_token(raw_token),
            "status": "pending",
            "telegram_id": None,
            "user_id": None,
            "target_email": None,
            "expires_at": now + timedelta(seconds=ttl_seconds),
            "confirmed_at": None,
            "used_at": None,
            "created_at": now,
        }
        await self.db.auth_tokens.insert_one(doc)
        return raw_token

    async def begin_telegram_login_confirm(self, raw_token: str, telegram_id: int) -> dict | None:
        """Bind telegram_id to a pending login token (idempotent for the same telegram_id)."""
        cleaned = (raw_token or "").strip() if isinstance(raw_token, str) else ""
        if not cleaned:
            return None
        now = datetime.now(timezone.utc)
        tg_id = int(telegram_id)
        return await self.db.auth_tokens.find_one_and_update(
            {
                **_TOKEN_SCOPE,
                "token_hash": _hash_token(cleaned),
                "type": "telegram_login",
                "expires_at": {"$gt": now},
                "$or": [
                    {"status": "pending"},
                    {"status": "awaiting_confirm", "telegram_id": tg_id},
                ],
            },
            {"$set": {"status": "awaiting_confirm", "telegram_id": tg_id}},
            return_document=ReturnDocument.AFTER,
        )

    async def _transition_awaiting_telegram_login(
        self,
        token_id: ObjectId | str,
        telegram_id: int,
        updates: dict,
    ) -> dict | None:
        oid = _coerce_oid(token_id)
        if oid is None:
            return None
        now = datetime.now(timezone.utc)
        return await self.db.auth_tokens.find_one_and_update(
            {
                **_TOKEN_SCOPE,
                "_id": oid,
                "type": "telegram_login",
                "status": "awaiting_confirm",
                "telegram_id": int(telegram_id),
                "expires_at": {"$gt": now},
            },
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )

    async def confirm_telegram_login(
        self,
        token_id: ObjectId | str,
        telegram_id: int,
        user_id: ObjectId | str,
    ) -> dict | None:
        """Confirm an awaiting Telegram login token for the matching telegram_id."""
        user_oid = _coerce_oid(user_id)
        if user_oid is None:
            return None
        now = datetime.now(timezone.utc)
        return await self._transition_awaiting_telegram_login(
            token_id,
            telegram_id,
            {"status": "confirmed", "user_id": user_oid, "confirmed_at": now},
        )

    async def cancel_telegram_login(self, token_id: ObjectId | str, telegram_id: int) -> dict | None:
        """Cancel an awaiting Telegram login token for the matching telegram_id."""
        return await self._transition_awaiting_telegram_login(
            token_id,
            telegram_id,
            {"status": "cancelled"},
        )

    async def poll_and_claim_telegram_login(self, raw_token: str) -> tuple[str, dict | None]:
        """Inspect a telegram_login token and atomically claim it once confirmed."""
        cleaned = (raw_token or "").strip() if isinstance(raw_token, str) else ""
        if not cleaned:
            return ("expired", None)

        doc = await self.db.auth_tokens.find_one(
            {**_TOKEN_SCOPE, "token_hash": _hash_token(cleaned), "type": "telegram_login"}
        )
        if not doc:
            return ("expired", None)

        now = datetime.now(timezone.utc)
        expires_at = doc.get("expires_at")
        if not isinstance(expires_at, datetime) or _as_utc(expires_at) <= now:
            return ("expired", None)

        status_val = doc.get("status")
        if status_val == "used":
            return ("expired", None)
        if status_val in ("pending", "awaiting_confirm"):
            return ("pending", None)
        if status_val == "cancelled":
            return ("cancelled", None)
        if status_val != "confirmed":
            return ("expired", None)

        claimed = await self.db.auth_tokens.find_one_and_update(
            {
                **_TOKEN_SCOPE,
                "_id": doc["_id"],
                "status": "confirmed",
                "used_at": None,
                "expires_at": {"$gt": now},
            },
            {"$set": {"status": "used", "used_at": now}},
            return_document=ReturnDocument.AFTER,
        )
        if not claimed:
            return ("expired", None)
        return ("confirmed", claimed)
