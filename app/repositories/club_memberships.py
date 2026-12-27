"""Repository for ``club_memberships`` with last-owner invariant and shared-club queries."""

import asyncio
from functools import wraps
from datetime import datetime, timezone

from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.services.club_permissions import VALID_CLUB_ROLES


class LastOwnerError(ValueError):
    """Raised when an operation would leave an active club without any active owner."""


class MembershipNotFoundError(ValueError):
    """Raised when a target club membership does not exist."""


class MembershipExistsError(ValueError):
    """Raised when creating a membership that already exists for (club_id, user_id)."""


def request_stamp(membership: dict) -> int:
    date = membership.get("updated_at") or membership.get("created_at") or membership["_id"].generation_time
    return int(date.timestamp() * 1000)


VALID_MEMBERSHIP_STATUSES = ("active", "pending", "rejected", "left", "banned")
VALID_JOINED_VIA = ("creator", "invite", "request", "manual", "telegram_chat")
_REMOVAL_STATUSES = ("left", "banned", "rejected")


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _normalize_roles(roles: list[str] | tuple[str, ...], *, require_non_empty: bool) -> list[str]:
    deduped = list(dict.fromkeys(roles or []))
    for role in deduped:
        if role not in VALID_CLUB_ROLES:
            raise ValueError(f"Invalid club role: {role}")
    if require_non_empty and not deduped:
        raise ValueError("Active membership must have at least one role")
    return deduped


# A single writer owns all membership changes. Keep the last-owner check and
# its write together, including transitions addressed by membership ID.
_owner_lock = asyncio.Lock()


def serialized_membership_change(method):
    @wraps(method)
    async def guarded(*args, **kwargs):
        async with _owner_lock:
            return await method(*args, **kwargs)
    return guarded


class ClubMembershipRepository:
    def __init__(self, db):
        self.db = db

    async def _ensure_other_active_owner_exists(
        self, club_oid: ObjectId, user_oid: ObjectId
    ) -> None:
        other_owners = await self.db.club_memberships.count_documents(
            {
                "club_id": club_oid,
                "status": "active",
                "roles": "owner",
                "user_id": {"$ne": user_oid},
            }
        )
        if other_owners == 0:
            raise LastOwnerError("Cannot remove or demote the last active owner of the club")

    async def create_membership(
        self,
        club_id: ObjectId | str,
        user_id: ObjectId | str,
        roles: list[str],
        status: str,
        joined_via: str,
        invited_by: ObjectId | str | None = None,
        approved_by: ObjectId | str | None = None,
    ) -> dict:
        """Insert a new club membership document."""
        club_oid = _to_object_id(club_id)
        user_oid = _to_object_id(user_id)
        if club_oid is None or user_oid is None:
            raise ValueError("Invalid club_id or user_id")
        if status not in VALID_MEMBERSHIP_STATUSES:
            raise ValueError(f"Invalid membership status: {status}")
        if joined_via not in VALID_JOINED_VIA:
            raise ValueError(f"Invalid joined_via: {joined_via}")

        normalized_roles = _normalize_roles(roles, require_non_empty=(status == "active"))
        invited_oid = _to_object_id(invited_by) if invited_by is not None else None
        approved_oid = _to_object_id(approved_by) if approved_by is not None else None

        now = datetime.now(timezone.utc)
        doc = {
            "club_id": club_oid,
            "user_id": user_oid,
            "roles": normalized_roles,
            "status": status,
            "joined_via": joined_via,
            "invited_by": invited_oid,
            "approved_by": approved_oid,
            "created_at": now,
            "updated_at": now,
        }
        try:
            await self.db.club_memberships.insert_one(doc)
        except DuplicateKeyError as exc:
            raise MembershipExistsError("Membership already exists for this user and club") from exc
        return doc

    async def get(self, club_id: ObjectId | str, user_id: ObjectId | str) -> dict | None:
        club_oid = _to_object_id(club_id)
        user_oid = _to_object_id(user_id)
        if club_oid is None or user_oid is None:
            return None
        return await self.db.club_memberships.find_one({"club_id": club_oid, "user_id": user_oid})

    async def get_by_id(self, membership_id: ObjectId | str) -> dict | None:
        mem_oid = _to_object_id(membership_id)
        if mem_oid is None:
            return None
        return await self.db.club_memberships.find_one({"_id": mem_oid})

    async def list_by_user(
        self,
        user_id: ObjectId | str,
        statuses: list[str] | tuple[str, ...] | None = None,
    ) -> list[dict]:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            return []
        flt: dict = {"user_id": user_oid}
        if statuses:
            flt["status"] = {"$in": list(statuses)}
        cursor = self.db.club_memberships.find(flt).sort("created_at", 1)
        return [doc async for doc in cursor]

    async def list_by_club(
        self,
        club_id: ObjectId | str,
        status: str | None = "active",
    ) -> list[dict]:
        club_oid = _to_object_id(club_id)
        if club_oid is None:
            return []
        flt: dict = {"club_id": club_oid}
        if status is not None:
            flt["status"] = status
        cursor = self.db.club_memberships.find(flt).sort("created_at", 1)
        return [doc async for doc in cursor]

    async def count_active_by_club(self, club_id: ObjectId | str) -> int:
        club_oid = _to_object_id(club_id)
        if club_oid is None:
            return 0
        return await self.db.club_memberships.count_documents(
            {"club_id": club_oid, "status": "active"}
        )

    async def list_active_club_ids_for_user(self, user_id: ObjectId | str) -> set[ObjectId]:
        user_oid = _to_object_id(user_id)
        if user_oid is None:
            return set()
        cursor = self.db.club_memberships.find({"user_id": user_oid, "status": "active"})
        return {doc["club_id"] async for doc in cursor if doc.get("club_id") is not None}

    async def get_shared_club_ids(
        self, user_a: ObjectId | str, user_b: ObjectId | str
    ) -> list[ObjectId]:
        """Return club IDs where both ``user_a`` and ``user_b`` hold active memberships."""
        oid_a = _to_object_id(user_a)
        oid_b = _to_object_id(user_b)
        if oid_a is None or oid_b is None:
            return []
        clubs_a = await self.list_active_club_ids_for_user(oid_a)
        if not clubs_a:
            return []
        if oid_a == oid_b:
            return list(clubs_a)
        clubs_b = await self.list_active_club_ids_for_user(oid_b)
        return [cid for cid in clubs_a if cid in clubs_b]

    async def list_users_sharing_club_with(
        self,
        viewer_id: ObjectId | str,
        candidate_ids: list[ObjectId | str],
    ) -> set[ObjectId]:
        """Return subset of ``candidate_ids`` sharing at least one active club with ``viewer_id``."""
        viewer_oid = _to_object_id(viewer_id)
        if viewer_oid is None or not candidate_ids:
            return set()
        candidate_oids: list[ObjectId] = []
        seen: set[ObjectId] = set()
        for cid in candidate_ids:
            oid = _to_object_id(cid)
            if oid is not None and oid not in seen:
                seen.add(oid)
                candidate_oids.append(oid)
        if not candidate_oids:
            return set()

        viewer_clubs = await self.list_active_club_ids_for_user(viewer_oid)
        if not viewer_clubs:
            return set()

        cursor = self.db.club_memberships.find(
            {
                "club_id": {"$in": list(viewer_clubs)},
                "user_id": {"$in": candidate_oids},
                "status": "active",
            }
        )
        return {doc["user_id"] async for doc in cursor if doc.get("user_id") is not None}

    @serialized_membership_change
    async def update_roles(
        self,
        club_id: ObjectId | str,
        user_id: ObjectId | str,
        roles: list[str],
    ) -> dict:
        """Update a member's roles, blocking demotion of the last active owner."""
        club_oid = _to_object_id(club_id)
        user_oid = _to_object_id(user_id)
        if club_oid is None or user_oid is None:
            raise ValueError("Invalid club_id or user_id")

        existing = await self.get(club_oid, user_oid)
        if existing is None:
            raise MembershipNotFoundError("Membership not found")

        normalized_roles = _normalize_roles(
            roles, require_non_empty=(existing.get("status") == "active")
        )
        if (
            existing.get("status") == "active"
            and "owner" in (existing.get("roles") or [])
            and "owner" not in normalized_roles
        ):
            await self._ensure_other_active_owner_exists(club_oid, user_oid)

        updated = await self.db.club_memberships.find_one_and_update(
            {"_id": existing["_id"]},
            {
                "$set": {
                    "roles": normalized_roles,
                    "updated_at": datetime.now(timezone.utc),
                }
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated is None:
            raise MembershipNotFoundError("Membership not found")
        return updated

    @serialized_membership_change
    async def set_status(
        self,
        membership_id: ObjectId | str,
        status: str,
        approved_by: ObjectId | str | None = None,
        *,
        roles: list[str] | None = None,
        joined_via: str | None = None,
        invited_by: ObjectId | str | None = None,
        pending_at: int | None = None,
    ) -> dict:
        """Transition membership status (e.g. approve/reject/reactivate), guarding last owner."""
        mem_oid = _to_object_id(membership_id)
        if mem_oid is None:
            raise ValueError("Invalid membership_id")
        if status not in VALID_MEMBERSHIP_STATUSES:
            raise ValueError(f"Invalid membership status: {status}")

        existing = await self.get_by_id(mem_oid)
        if existing is None:
            raise MembershipNotFoundError("Membership not found")

        query = {"_id": mem_oid}
        if pending_at is not None:
            if existing["status"] != "pending" or request_stamp(existing) != pending_at:
                raise MembershipNotFoundError("Request changed")
            query.update(status="pending", updated_at=existing.get("updated_at"))

        normalized_roles = (
            _normalize_roles(roles, require_non_empty=(status == "active"))
            if roles is not None
            else None
        )

        if (
            existing.get("status") == "active"
            and "owner" in (existing.get("roles") or [])
            and (
                status != "active"
                or (normalized_roles is not None and "owner" not in normalized_roles)
            )
        ):
            await self._ensure_other_active_owner_exists(
                existing["club_id"], existing["user_id"]
            )

        set_fields: dict = {
            "status": status,
            "updated_at": datetime.now(timezone.utc),
        }
        if existing.get("status") == "active" and status != "active":
            set_fields["last_exit_at"] = set_fields["updated_at"]
        if normalized_roles is not None:
            set_fields["roles"] = normalized_roles
        elif status == "active" and not existing.get("roles"):
            set_fields["roles"] = ["player"]

        if approved_by is not None:
            approved_oid = _to_object_id(approved_by)
            if approved_oid is None:
                raise ValueError("Invalid approved_by user_id")
            set_fields["approved_by"] = approved_oid
        if joined_via is not None:
            if joined_via not in VALID_JOINED_VIA:
                raise ValueError(f"Invalid joined_via: {joined_via}")
            set_fields["joined_via"] = joined_via
        if invited_by is not None:
            invited_oid = _to_object_id(invited_by)
            if invited_oid is None:
                raise ValueError("Invalid invited_by user_id")
            set_fields["invited_by"] = invited_oid

        updated = await self.db.club_memberships.find_one_and_update(
            query,
            {"$set": set_fields},
            return_document=ReturnDocument.AFTER,
        )
        if updated is None:
            raise MembershipNotFoundError("Membership not found")
        return updated

    @serialized_membership_change
    async def remove_member(
        self,
        club_id: ObjectId | str,
        user_id: ObjectId | str,
        new_status: str = "left",
    ) -> dict:
        """Mark a member as left/banned/rejected, blocking removal of the last active owner."""
        if new_status not in _REMOVAL_STATUSES:
            raise ValueError(f"Invalid removal status: {new_status}")
        club_oid = _to_object_id(club_id)
        user_oid = _to_object_id(user_id)
        if club_oid is None or user_oid is None:
            raise ValueError("Invalid club_id or user_id")

        existing = await self.get(club_oid, user_oid)
        if existing is None:
            raise MembershipNotFoundError("Membership not found")

        if existing.get("status") == "active" and "owner" in (existing.get("roles") or []):
            await self._ensure_other_active_owner_exists(club_oid, user_oid)

        updated = await self.db.club_memberships.find_one_and_update(
            {"_id": existing["_id"]},
            {
                "$set": {
                    "status": new_status,
                    "last_exit_at": datetime.now(timezone.utc),
                    "updated_at": datetime.now(timezone.utc),
                }
            },
            return_document=ReturnDocument.AFTER,
        )
        if updated is None:
            raise MembershipNotFoundError("Membership not found")
        return updated
