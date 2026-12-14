"""Repository for ``clubs`` collection and slug generation."""

import re
import secrets
import unicodedata
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError


class ClubSlugConflictError(ValueError):
    """Raised when an explicitly requested club slug already exists."""


_CYRILLIC_TO_LATIN = {
    "а": "a",
    "б": "b",
    "в": "v",
    "г": "g",
    "ґ": "g",
    "д": "d",
    "е": "e",
    "ё": "yo",
    "є": "ye",
    "ж": "zh",
    "з": "z",
    "и": "y",
    "і": "i",
    "ї": "i",
    "й": "y",
    "к": "k",
    "л": "l",
    "м": "m",
    "н": "n",
    "о": "o",
    "п": "p",
    "р": "r",
    "с": "s",
    "т": "t",
    "у": "u",
    "ф": "f",
    "х": "kh",
    "ц": "ts",
    "ч": "ch",
    "ш": "sh",
    "щ": "shch",
    "ъ": "",
    "ы": "y",
    "ь": "",
    "э": "e",
    "ю": "yu",
    "я": "ya",
}

_VALID_VISIBILITIES = ("public", "private")
_ALLOWED_UPDATE_FIELDS = frozenset(
    {
        "name",
        "slug",
        "description",
        "city",
        "logo_url",
        "visibility",
        "default_location",
        "default_hourly_rate",
        "default_duration_minutes",
        "default_max_players",
    }
)


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


class ClubRepository:
    def __init__(self, db):
        self.db = db

    @staticmethod
    def generate_slug(name: str) -> str:
        """Transliterate Cyrillic/Latin text to a URL-safe ``[a-z0-9-]`` slug."""
        raw = (name or "").strip().lower()
        normalized = unicodedata.normalize("NFKD", raw)
        chars: list[str] = []
        for ch in normalized:
            if unicodedata.category(ch) == "Mn":
                continue
            if ch in _CYRILLIC_TO_LATIN:
                chars.append(_CYRILLIC_TO_LATIN[ch])
            elif ch.isascii() and ch.isalnum():
                chars.append(ch)
            else:
                chars.append("-")
        slug = re.sub(r"-{2,}", "-", "".join(chars)).strip("-")
        return slug or "club"

    async def create_club(
        self,
        name: str,
        created_by: ObjectId | str,
        *,
        slug: str | None = None,
        description: str | None = None,
        city: str | None = None,
        logo_url: str | None = None,
        visibility: str = "public",
        default_location: dict | None = None,
        default_hourly_rate: int = 600,
        default_duration_minutes: int = 90,
        default_max_players: int = 15,
    ) -> dict:
        """Create a new club document, resolving auto-generated slug collisions with suffixes."""
        clean_name = (name or "").strip()
        if not clean_name:
            raise ValueError("Club name is required")
        if visibility not in _VALID_VISIBILITIES:
            raise ValueError("Invalid club visibility")
        creator_oid = _to_object_id(created_by)
        if creator_oid is None:
            raise ValueError("Invalid created_by user_id")

        explicit_slug = bool(slug and slug.strip())
        base_slug = self.generate_slug(slug if explicit_slug else clean_name)

        now = datetime.now(timezone.utc)
        base_doc = {
            "name": clean_name,
            "description": description.strip() if isinstance(description, str) and description.strip() else None,
            "city": city.strip() if isinstance(city, str) and city.strip() else None,
            "logo_url": logo_url.strip() if isinstance(logo_url, str) and logo_url.strip() else None,
            "visibility": visibility,
            "created_by": creator_oid,
            "default_location": default_location,
            "default_hourly_rate": int(default_hourly_rate),
            "default_duration_minutes": int(default_duration_minutes),
            "default_max_players": int(default_max_players),
            "rating_metrics": None,
            "is_active": True,
            "created_at": now,
            "updated_at": now,
        }

        if explicit_slug:
            doc = {**base_doc, "slug": base_slug}
            try:
                await self.db.clubs.insert_one(doc)
                return doc
            except DuplicateKeyError as exc:
                raise ClubSlugConflictError("CLUB_SLUG_ALREADY_EXISTS") from exc

        for attempt in range(25):
            if attempt == 0:
                candidate = base_slug
            elif attempt < 15:
                candidate = f"{base_slug}-{attempt + 1}"
            else:
                candidate = f"{base_slug}-{secrets.token_hex(3)}"
            doc = {**base_doc, "slug": candidate}
            try:
                await self.db.clubs.insert_one(doc)
                return doc
            except DuplicateKeyError:
                continue

        raise ClubSlugConflictError("Failed to allocate unique club slug")

    async def get_by_id(self, club_id: ObjectId | str) -> dict | None:
        oid = _to_object_id(club_id)
        if oid is None:
            return None
        return await self.db.clubs.find_one({"_id": oid})

    async def get_by_slug(self, slug: str) -> dict | None:
        clean = (slug or "").strip().lower()
        if not clean:
            return None
        return await self.db.clubs.find_one({"slug": clean})

    async def get_by_id_or_slug(self, ref: str) -> dict | None:
        clean = (ref or "").strip()
        if not clean:
            return None
        if ObjectId.is_valid(clean):
            by_id = await self.get_by_id(clean)
            if by_id is not None:
                return by_id
        return await self.get_by_slug(clean)

    async def list_by_ids(
        self,
        club_ids: list[ObjectId | str],
        *,
        active_only: bool = True,
    ) -> list[dict]:
        oids: list[ObjectId] = []
        seen: set[ObjectId] = set()
        for cid in club_ids:
            oid = _to_object_id(cid)
            if oid is not None and oid not in seen:
                seen.add(oid)
                oids.append(oid)
        if not oids:
            return []
        flt: dict = {"_id": {"$in": oids}}
        if active_only:
            flt["is_active"] = True
        cursor = self.db.clubs.find(flt)
        return [doc async for doc in cursor]

    async def list_public(
        self,
        q: str | None = None,
        city: str | None = None,
        limit: int = 20,
        offset: int = 0,
    ) -> list[dict]:
        """List active public clubs matching optional text query and city filter."""
        safe_limit = max(1, min(int(limit), 100))
        safe_offset = max(0, int(offset))

        flt: dict = {"visibility": "public", "is_active": True}
        if isinstance(q, str) and q.strip():
            pattern = re.escape(q.strip())
            flt["$or"] = [
                {"name": {"$regex": pattern, "$options": "i"}},
                {"description": {"$regex": pattern, "$options": "i"}},
            ]
        if isinstance(city, str) and city.strip():
            flt["city"] = {"$regex": re.escape(city.strip()), "$options": "i"}

        cursor = (
            self.db.clubs.find(flt)
            .sort("created_at", -1)
            .skip(safe_offset)
            .limit(safe_limit)
        )
        return [doc async for doc in cursor]

    async def update_club(self, club_id: ObjectId | str, updates: dict) -> dict | None:
        """Update allowed club fields and return the updated club document."""
        oid = _to_object_id(club_id)
        if oid is None:
            return None

        clean_updates: dict = {}
        for key, value in (updates or {}).items():
            if key not in _ALLOWED_UPDATE_FIELDS:
                continue
            if key == "name":
                clean_name = (value or "").strip() if isinstance(value, str) else ""
                if not clean_name:
                    raise ValueError("Club name cannot be empty")
                clean_updates["name"] = clean_name
            elif key == "slug":
                if not isinstance(value, str) or not value.strip():
                    raise ValueError("Club slug cannot be empty")
                clean_updates["slug"] = self.generate_slug(value)
            elif key == "visibility":
                if value not in _VALID_VISIBILITIES:
                    raise ValueError("Invalid club visibility")
                clean_updates["visibility"] = value
            elif key in ("description", "city", "logo_url"):
                clean_updates[key] = (
                    value.strip() if isinstance(value, str) and value.strip() else None
                )
            elif key in ("default_hourly_rate", "default_duration_minutes", "default_max_players"):
                clean_updates[key] = int(value)
            else:
                clean_updates[key] = value

        if not clean_updates:
            return await self.get_by_id(oid)

        clean_updates["updated_at"] = datetime.now(timezone.utc)
        try:
            return await self.db.clubs.find_one_and_update(
                {"_id": oid},
                {"$set": clean_updates},
                return_document=ReturnDocument.AFTER,
            )
        except DuplicateKeyError as exc:
            raise ClubSlugConflictError("CLUB_SLUG_ALREADY_EXISTS") from exc

    async def archive_club(self, club_id: ObjectId | str) -> None:
        oid = _to_object_id(club_id)
        if oid is None:
            return
        await self.db.clubs.update_one(
            {"_id": oid},
            {"$set": {"is_active": False, "updated_at": datetime.now(timezone.utc)}},
        )
