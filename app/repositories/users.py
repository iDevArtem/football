from datetime import datetime, timezone
import re

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.config.limits import limits
from app.utils.location import validate_coordinates

_USERNAME_RE = re.compile(r"^[a-z0-9][a-z0-9_.-]*[a-z0-9]$")


class ConflictError(ValueError):
    """Raised when a unique identity field (username, email, google_id, telegram_id) collides."""


class LastAuthMethodError(ValueError):
    """Raised when attempting to unlink the user's only remaining authentication method."""


ALLOWED_PROFILE_FIELDS = frozenset(
    {
        "display_name",
        "first_name",
        "last_name",
        "city",
        "bio",
        "avatar_url",
        "player_profile",
        "coach_profile",
        "notify_dm_games",
        "default_payment_details",
        "default_location",
    }
)


def _default_player_profile() -> dict:
    return {
        "primary_position": None,
        "secondary_positions": [],
        "preferred_foot": None,
    }


def _default_coach_profile() -> dict:
    return {
        "specialization": None,
        "experience_years": None,
        "bio": None,
    }


def _to_object_id(user_id: ObjectId | str) -> ObjectId | None:
    if isinstance(user_id, ObjectId):
        return user_id
    if isinstance(user_id, str) and ObjectId.is_valid(user_id):
        return ObjectId(user_id)
    return None


def _split_display_name(display_name: str, fallback: str = "User") -> tuple[str, str, str | None]:
    clean = (display_name or "").strip() or fallback
    parts = clean.split(None, 1)
    first_name = parts[0]
    last_name = parts[1] if len(parts) > 1 else None
    return clean, first_name, last_name


def _conflict_from_duplicate_key(exc: DuplicateKeyError, fallback: str = "CONFLICT") -> ConflictError:
    details = getattr(exc, "details", None)
    if isinstance(details, dict):
        key_pattern = details.get("keyPattern")
        if isinstance(key_pattern, dict):
            if "username" in key_pattern:
                return ConflictError("USERNAME_ALREADY_EXISTS")
            if "email" in key_pattern:
                return ConflictError("EMAIL_ALREADY_EXISTS")
            if "google_id" in key_pattern:
                return ConflictError("GOOGLE_ALREADY_LINKED")
            if "telegram_id" in key_pattern:
                return ConflictError("TELEGRAM_ALREADY_LINKED")

    msg = str(exc)
    if "username_1" in msg:
        return ConflictError("USERNAME_ALREADY_EXISTS")
    if "email_1" in msg:
        return ConflictError("EMAIL_ALREADY_EXISTS")
    if "google_id_1" in msg:
        return ConflictError("GOOGLE_ALREADY_LINKED")
    if "telegram_id_1" in msg:
        return ConflictError("TELEGRAM_ALREADY_LINKED")
    if "google_id" in msg:
        return ConflictError("GOOGLE_ALREADY_LINKED")
    if "telegram_id" in msg:
        return ConflictError("TELEGRAM_ALREADY_LINKED")
    if "email" in msg:
        return ConflictError("EMAIL_ALREADY_EXISTS")
    if "username" in msg:
        return ConflictError("USERNAME_ALREADY_EXISTS")
    return ConflictError(fallback)


class UserRepository:
    def __init__(self, db):
        self.db = db

    @staticmethod
    def normalize_email(email: str) -> str:
        return (email or "").strip().lower()

    @staticmethod
    def normalize_username(username: str) -> str:
        return (username or "").strip().lower()

    @classmethod
    def validate_username(cls, username: str) -> str:
        if not isinstance(username, str):
            raise ValueError("INVALID_USERNAME")
        normalized = cls.normalize_username(username)
        if (
            not limits.min_username_length <= len(normalized) <= limits.max_username_length
            or "@" in normalized
            or ".." in normalized
            or not _USERNAME_RE.fullmatch(normalized)
        ):
            raise ValueError("INVALID_USERNAME")
        return normalized

    async def get_by_id(self, user_id: ObjectId | str) -> dict | None:
        oid = _to_object_id(user_id)
        if oid is None:
            return None
        return await self.db.users.find_one({"_id": oid})

    async def list_by_ids(self, user_ids: list[ObjectId]) -> list[dict]:
        oids: list[ObjectId] = []
        seen: set[ObjectId] = set()
        for uid in user_ids:
            oid = _to_object_id(uid)
            if oid is not None and oid not in seen:
                seen.add(oid)
                oids.append(oid)
        if not oids:
            return []
        cursor = self.db.users.find({"_id": {"$in": oids}})
        return [doc async for doc in cursor]

    async def get_by_username(self, username: str) -> dict | None:
        normalized = self.normalize_username(username)
        if not normalized or "@" in normalized:
            return None
        return await self.db.users.find_one({"username": normalized})

    async def get_by_email(self, email: str) -> dict | None:
        normalized = self.normalize_email(email)
        if not normalized:
            return None
        return await self.db.users.find_one({"email": normalized})

    async def get_by_identifier(self, identifier: str) -> dict | None:
        cleaned = (identifier or "").strip()
        if not cleaned:
            return None
        if "@" in cleaned:
            return await self.get_by_email(cleaned)
        return await self.get_by_username(cleaned)

    async def get_by_google_id(self, google_id: str) -> dict | None:
        gid = (google_id or "").strip()
        if not gid:
            return None
        return await self.db.users.find_one({"google_id": gid})

    async def get_by_telegram_id(self, telegram_id: int) -> dict | None:
        if telegram_id is None:
            return None
        return await self.db.users.find_one({"telegram_id": int(telegram_id)})

    def _build_base_user(
        self,
        *,
        now: datetime,
        display_name: str,
        first_name: str,
        last_name: str | None,
        username: str | None = None,
        email: str | None = None,
        email_verified: bool = False,
        password_hash: str | None = None,
        google_id: str | None = None,
        telegram_id: int | None = None,
        telegram_username: str | None = None,
        bot_started: bool = False,
        avatar_url: str | None = None,
        is_super_admin: bool = False,
    ) -> dict:
        return {
            "username": username,
            "email": email,
            "email_verified": email_verified,
            "password_hash": password_hash,
            "google_id": google_id,
            "telegram_id": telegram_id,
            "telegram_username": telegram_username,
            "bot_started": bot_started,
            "notify_dm_games": True,
            "display_name": display_name,
            "first_name": first_name,
            "last_name": last_name,
            "avatar_url": avatar_url,
            "city": None,
            "bio": None,
            "player_profile": _default_player_profile(),
            "coach_profile": _default_coach_profile(),
            "is_super_admin": is_super_admin,
            "default_payment_details": {"card_number": "", "recipient": ""},
            "default_location": None,
            "is_active": True,
            "created_at": now,
            "updated_at": now,
        }

    async def create_login_user(self, username: str, password_hash: str, display_name: str = "") -> dict:
        raw_clean = (username or "").strip()
        normalized = self.validate_username(raw_clean)
        if not password_hash:
            raise ValueError("PASSWORD_REQUIRED")
        if await self.get_by_username(normalized) is not None:
            raise ConflictError("USERNAME_ALREADY_EXISTS")

        now = datetime.now(timezone.utc)
        clean_display, first_name, last_name = _split_display_name(
            display_name, fallback=raw_clean
        )
        doc = self._build_base_user(
            now=now,
            display_name=clean_display,
            first_name=first_name,
            last_name=last_name,
            username=normalized,
            email=None,
            email_verified=False,
            password_hash=password_hash,
        )
        try:
            res = await self.db.users.insert_one(doc)
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="USERNAME_ALREADY_EXISTS") from exc
        if "_id" not in doc:
            doc["_id"] = res.inserted_id
        return doc

    async def create_email_user(self, email: str, password_hash: str, display_name: str) -> dict:
        normalized = self.normalize_email(email)
        if not normalized:
            raise ValueError("INVALID_EMAIL")
        if await self.get_by_email(normalized) is not None:
            raise ConflictError("EMAIL_ALREADY_EXISTS")

        now = datetime.now(timezone.utc)
        clean_display, first_name, last_name = _split_display_name(
            display_name, fallback=normalized.split("@")[0]
        )
        doc = self._build_base_user(
            now=now,
            display_name=clean_display,
            first_name=first_name,
            last_name=last_name,
            email=normalized,
            email_verified=False,
            password_hash=password_hash,
        )
        try:
            res = await self.db.users.insert_one(doc)
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="EMAIL_ALREADY_EXISTS") from exc
        if "_id" not in doc:
            doc["_id"] = res.inserted_id
        return doc

    async def create_google_user(
        self,
        google_id: str,
        email: str,
        display_name: str,
        avatar_url: str | None = None,
    ) -> dict:
        gid = (google_id or "").strip()
        if not gid:
            raise ValueError("INVALID_GOOGLE_ID")
        normalized = self.normalize_email(email)
        if await self.get_by_google_id(gid) is not None:
            raise ConflictError("GOOGLE_ALREADY_LINKED")
        if normalized and await self.get_by_email(normalized) is not None:
            raise ConflictError("EMAIL_ALREADY_EXISTS")

        now = datetime.now(timezone.utc)
        fallback_name = normalized.split("@")[0] if normalized else "User"
        clean_display, first_name, last_name = _split_display_name(display_name, fallback=fallback_name)
        doc = self._build_base_user(
            now=now,
            display_name=clean_display,
            first_name=first_name,
            last_name=last_name,
            email=normalized or None,
            email_verified=bool(normalized),
            google_id=gid,
            avatar_url=avatar_url,
        )
        try:
            res = await self.db.users.insert_one(doc)
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="GOOGLE_ALREADY_LINKED") from exc
        if "_id" not in doc:
            doc["_id"] = res.inserted_id
        return doc

    async def upsert_from_telegram(
        self,
        tg_user,
        is_super_admin: bool = False,
        mark_bot_started: bool = False,
    ) -> dict:
        now = datetime.now(timezone.utc)
        tg_id = int(tg_user.id)
        raw_username = getattr(tg_user, "username", None)
        tg_username = raw_username if isinstance(raw_username, str) else None
        raw_first = getattr(tg_user, "first_name", None)
        first_name = raw_first.strip() if isinstance(raw_first, str) else ""
        raw_last = getattr(tg_user, "last_name", None)
        last_name = raw_last.strip() or None if isinstance(raw_last, str) else None

        name_parts = [p for p in (first_name, last_name) if p]
        default_display = " ".join(name_parts) or (f"@{tg_username}" if tg_username else f"User {tg_id}")

        set_fields: dict = {
            "telegram_username": tg_username,
            "first_name": first_name,
            "last_name": last_name,
            "updated_at": now,
        }
        set_on_insert: dict = {
            "telegram_id": tg_id,
            "username": None,
            "email": None,
            "email_verified": False,
            "password_hash": None,
            "google_id": None,
            "notify_dm_games": True,
            "display_name": default_display,
            "avatar_url": None,
            "city": None,
            "bio": None,
            "player_profile": _default_player_profile(),
            "coach_profile": _default_coach_profile(),
            "default_payment_details": {"card_number": "", "recipient": ""},
            "default_location": None,
            "is_active": True,
            "created_at": now,
        }

        if mark_bot_started:
            set_fields["bot_started"] = True
        else:
            set_on_insert["bot_started"] = False

        if is_super_admin:
            set_fields["is_super_admin"] = True
        else:
            set_on_insert["is_super_admin"] = False

        return await self.db.users.find_one_and_update(
            {"telegram_id": tg_id},
            {"$set": set_fields, "$setOnInsert": set_on_insert},
            upsert=True,
            return_document=ReturnDocument.AFTER,
        )

    async def mark_email_verified(self, user_id: ObjectId, email: str | None = None) -> dict | None:
        oid = _to_object_id(user_id)
        if oid is None:
            return None
        now = datetime.now(timezone.utc)
        updates: dict = {"email_verified": True, "updated_at": now}
        if email is not None:
            normalized = self.normalize_email(email)
            if not normalized:
                raise ValueError("INVALID_EMAIL")
            existing = await self.get_by_email(normalized)
            if existing is not None and existing["_id"] != oid:
                raise ConflictError("EMAIL_ALREADY_EXISTS")
            updates["email"] = normalized
        try:
            return await self.db.users.find_one_and_update(
                {"_id": oid},
                {"$set": updates},
                return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="EMAIL_ALREADY_EXISTS") from exc

    async def update_password(self, user_id: ObjectId, password_hash: str) -> None:
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("INVALID_USER_ID")
        now = datetime.now(timezone.utc)
        await self.db.users.update_one(
            {"_id": oid},
            {"$set": {"password_hash": password_hash, "updated_at": now}},
        )

    async def link_telegram(
        self,
        user_id: ObjectId,
        telegram_id: int,
        telegram_username: str | None,
        mark_bot_started: bool = False,
    ) -> dict:
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("USER_NOT_FOUND")
        user = await self.get_by_id(oid)
        if user is None:
            raise ValueError("USER_NOT_FOUND")

        tg_id = int(telegram_id)
        existing = await self.get_by_telegram_id(tg_id)
        if existing is not None and existing["_id"] != oid:
            raise ConflictError("TELEGRAM_ALREADY_LINKED")

        updates: dict = {
            "telegram_id": tg_id,
            "telegram_username": telegram_username,
            "updated_at": datetime.now(timezone.utc),
        }
        if mark_bot_started:
            updates["bot_started"] = True

        try:
            updated = await self.db.users.find_one_and_update(
                {"_id": oid},
                {"$set": updates},
                return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="TELEGRAM_ALREADY_LINKED") from exc
        if updated is None:
            raise ValueError("USER_NOT_FOUND")
        return updated

    async def link_google(
        self,
        user_id: ObjectId,
        google_id: str,
        email: str | None = None,
    ) -> dict:
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("USER_NOT_FOUND")
        gid = (google_id or "").strip()
        if not gid:
            raise ValueError("INVALID_GOOGLE_ID")

        user = await self.get_by_id(oid)
        if user is None:
            raise ValueError("USER_NOT_FOUND")

        existing_google = await self.get_by_google_id(gid)
        if existing_google is not None and existing_google["_id"] != oid:
            raise ConflictError("GOOGLE_ALREADY_LINKED")

        updates: dict = {
            "google_id": gid,
            "updated_at": datetime.now(timezone.utc),
        }
        if email is not None:
            normalized = self.normalize_email(email)
            if normalized:
                if user.get("email") is None:
                    existing_email = await self.get_by_email(normalized)
                    if existing_email is not None and existing_email["_id"] != oid:
                        raise ConflictError("EMAIL_ALREADY_EXISTS")
                    updates["email"] = normalized
                    updates["email_verified"] = True
                elif user.get("email") == normalized and not user.get("email_verified"):
                    updates["email_verified"] = True

        try:
            updated = await self.db.users.find_one_and_update(
                {"_id": oid},
                {"$set": updates},
                return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="GOOGLE_ALREADY_LINKED") from exc
        if updated is None:
            raise ValueError("USER_NOT_FOUND")
        return updated

    async def link_login(
        self,
        user_id: ObjectId,
        username: str,
        password_hash: str | None = None,
    ) -> dict:
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("USER_NOT_FOUND")
        normalized = self.validate_username(username)

        user = await self.get_by_id(oid)
        if user is None:
            raise ValueError("USER_NOT_FOUND")
        if user.get("username"):
            raise ConflictError("USERNAME_ALREADY_SET")

        existing = await self.get_by_username(normalized)
        if existing is not None and existing["_id"] != oid:
            raise ConflictError("USERNAME_ALREADY_EXISTS")

        if not user.get("password_hash") and not password_hash:
            raise ValueError("PASSWORD_REQUIRED")

        updates: dict = {
            "username": normalized,
            "updated_at": datetime.now(timezone.utc),
        }
        if password_hash:
            updates["password_hash"] = password_hash

        atomic_filter: dict = {"_id": oid, "username": {"$in": [None, ""]}}
        if not password_hash:
            atomic_filter["password_hash"] = {"$type": "string", "$ne": ""}

        try:
            updated = await self.db.users.find_one_and_update(
                atomic_filter,
                {"$set": updates},
                return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="USERNAME_ALREADY_EXISTS") from exc
        if updated is None:
            current = await self.get_by_id(oid)
            if current is None:
                raise ValueError("USER_NOT_FOUND")
            if current.get("username"):
                raise ConflictError("USERNAME_ALREADY_SET")
            raise ValueError("PASSWORD_REQUIRED")
        return updated

    async def link_email(
        self,
        user_id: ObjectId,
        email: str,
        password_hash: str | None = None,
    ) -> dict:
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("USER_NOT_FOUND")
        normalized = self.normalize_email(email)
        if not normalized:
            raise ValueError("INVALID_EMAIL")

        user = await self.get_by_id(oid)
        if user is None:
            raise ValueError("USER_NOT_FOUND")

        existing = await self.get_by_email(normalized)
        if existing is not None and existing["_id"] != oid:
            raise ConflictError("EMAIL_ALREADY_EXISTS")

        keep_verified = user.get("email") == normalized and bool(user.get("email_verified"))
        updates: dict = {
            "email": normalized,
            "email_verified": keep_verified,
            "updated_at": datetime.now(timezone.utc),
        }
        if password_hash is not None:
            updates["password_hash"] = password_hash
        try:
            updated = await self.db.users.find_one_and_update(
                {"_id": oid},
                {"$set": updates},
                return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError as exc:
            raise _conflict_from_duplicate_key(exc, fallback="EMAIL_ALREADY_EXISTS") from exc
        if updated is None:
            raise ValueError("USER_NOT_FOUND")
        return updated

    async def unlink_provider(self, user_id: ObjectId, provider: str) -> dict:
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("USER_NOT_FOUND")
        if provider not in ("telegram", "google", "email"):
            raise ValueError("INVALID_PROVIDER")

        user = await self.get_by_id(oid)
        if user is None:
            raise ValueError("USER_NOT_FOUND")

        now = datetime.now(timezone.utc)
        if provider == "telegram":
            remaining_filter: dict = {
                "$or": [
                    {"google_id": {"$type": "string", "$ne": ""}},
                    {
                        "username": {"$type": "string", "$ne": ""},
                        "password_hash": {"$type": "string", "$ne": ""},
                    },
                    {
                        "email": {"$type": "string", "$ne": ""},
                        "password_hash": {"$type": "string", "$ne": ""},
                    },
                ]
            }
            updates: dict = {
                "telegram_id": None,
                "telegram_username": None,
                "bot_started": False,
                "updated_at": now,
            }
        elif provider == "google":
            remaining_filter = {
                "$or": [
                    {"telegram_id": {"$type": "number"}},
                    {
                        "username": {"$type": "string", "$ne": ""},
                        "password_hash": {"$type": "string", "$ne": ""},
                    },
                    {
                        "email": {"$type": "string", "$ne": ""},
                        "password_hash": {"$type": "string", "$ne": ""},
                    },
                ]
            }
            updates = {"google_id": None, "updated_at": now}
        else:
            # 1. Atomically unlink email while keeping password_hash if username+password_hash exist
            updated = await self.db.users.find_one_and_update(
                {
                    "_id": oid,
                    "username": {"$type": "string", "$ne": ""},
                    "password_hash": {"$type": "string", "$ne": ""},
                },
                {
                    "$set": {
                        "email": None,
                        "email_verified": False,
                        "updated_at": now,
                    }
                },
                return_document=ReturnDocument.AFTER,
            )
            if updated is not None:
                return updated

            # 2. Otherwise atomically unlink email + clear password_hash only while username is unset
            #    and another external provider (Google/Telegram) remains.
            updated = await self.db.users.find_one_and_update(
                {
                    "_id": oid,
                    "username": {"$in": [None, ""]},
                    "$or": [
                        {"google_id": {"$type": "string", "$ne": ""}},
                        {"telegram_id": {"$type": "number"}},
                    ],
                },
                {
                    "$set": {
                        "email": None,
                        "email_verified": False,
                        "password_hash": None,
                        "updated_at": now,
                    }
                },
                return_document=ReturnDocument.AFTER,
            )
            if updated is None:
                if await self.get_by_id(oid) is None:
                    raise ValueError("USER_NOT_FOUND")
                raise LastAuthMethodError("CANNOT_UNLINK_LAST_PROVIDER")
            return updated

        updated = await self.db.users.find_one_and_update(
            {"_id": oid, **remaining_filter},
            {"$set": updates},
            return_document=ReturnDocument.AFTER,
        )
        if updated is None:
            if await self.get_by_id(oid) is None:
                raise ValueError("USER_NOT_FOUND")
            raise LastAuthMethodError("CANNOT_UNLINK_LAST_PROVIDER")
        return updated

    async def set_bot_started(self, user_id: ObjectId, started: bool) -> None:
        oid = _to_object_id(user_id)
        if oid is None:
            return
        await self.db.users.update_one(
            {"_id": oid},
            {"$set": {"bot_started": bool(started), "updated_at": datetime.now(timezone.utc)}},
        )

    async def update_profile(self, user_id: ObjectId, updates: dict) -> dict | None:
        oid = _to_object_id(user_id)
        if oid is None:
            return None
        safe_updates = {k: v for k, v in (updates or {}).items() if k in ALLOWED_PROFILE_FIELDS}
        if not safe_updates:
            return await self.get_by_id(oid)
        safe_updates["updated_at"] = datetime.now(timezone.utc)
        return await self.db.users.find_one_and_update(
            {"_id": oid},
            {"$set": safe_updates},
            return_document=ReturnDocument.AFTER,
        )

    async def get_default_payment_details(self, user_id: ObjectId) -> dict:
        doc = await self.get_by_id(user_id)
        details = (doc or {}).get("default_payment_details")
        if isinstance(details, dict):
            return {
                "card_number": details.get("card_number", ""),
                "recipient": details.get("recipient", ""),
            }
        return {"card_number": "", "recipient": ""}

    async def set_default_payment_details(
        self,
        user_id: ObjectId,
        card_number: str,
        recipient: str,
    ) -> None:
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("INVALID_USER_ID")
        now = datetime.now(timezone.utc)
        await self.db.users.update_one(
            {"_id": oid},
            {
                "$set": {
                    "default_payment_details": {
                        "card_number": card_number.strip(),
                        "recipient": recipient.strip(),
                    },
                    "updated_at": now,
                }
            },
        )

    async def get_default_location(self, user_id: ObjectId) -> dict | None:
        doc = await self.get_by_id(user_id)
        loc = (doc or {}).get("default_location")
        if (
            isinstance(loc, dict)
            and loc.get("latitude") is not None
            and loc.get("longitude") is not None
        ):
            coords = validate_coordinates(loc["latitude"], loc["longitude"])
            if coords is None:
                return None
            return {
                "title": loc.get("title", ""),
                "address": loc.get("address", ""),
                "latitude": coords[0],
                "longitude": coords[1],
            }
        return None

    async def set_default_location(
        self,
        user_id: ObjectId,
        *,
        title: str,
        address: str,
        latitude: float,
        longitude: float,
    ) -> None:
        coords = validate_coordinates(latitude, longitude)
        if coords is None:
            raise ValueError("Invalid coordinates")
        oid = _to_object_id(user_id)
        if oid is None:
            raise ValueError("INVALID_USER_ID")
        now = datetime.now(timezone.utc)
        await self.db.users.update_one(
            {"_id": oid},
            {
                "$set": {
                    "default_location": {
                        "title": title.strip(),
                        "address": address.strip(),
                        "latitude": coords[0],
                        "longitude": coords[1],
                    },
                    "updated_at": now,
                }
            },
        )
