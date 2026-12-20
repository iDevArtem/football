from datetime import datetime, timezone
import html
from typing import Literal

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, status
from fastapi.responses import JSONResponse
from pydantic import BaseModel, Field, field_validator, model_validator

from app.api import sync as sync_mod
from app.api.dependencies import get_current_user, get_optional_user, require_verified_user
from app.config.limits import limits
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.chats import ChatAlreadyLinkedError, ChatNotFoundError, ChatRepository
from app.repositories.club_invites import ClubInviteRepository, InviteExpiredOrExhaustedError
from app.repositories.club_memberships import (
    ClubMembershipRepository,
    LastOwnerError,
    MembershipExistsError,
    MembershipNotFoundError,
)
from app.repositories.clubs import ClubRepository, ClubSlugConflictError
from app.repositories.users import UserRepository
from app.services.club_permissions import (
    VALID_CLUB_ROLES,
    can_assign_roles,
    can_create_invite_with_roles,
    can_link_club_chats,
    can_manage_club_settings,
    can_manage_requests,
    can_remove_member,
)
from app.utils.dates import format_iso_utc
from app.utils.location import validate_coordinates

router = APIRouter(tags=["clubs"])

get_db = _orig_get_db


def _get_db():
    if get_db is not _orig_get_db:
        return get_db()
    return _mongo_mod.get_db()


def trigger_dm_notification(user_id: ObjectId | str, text: str) -> None:
    """Optional DM notification hook; delegates to app.api.sync when wired in Task 9."""
    sync_fn = getattr(sync_mod, "trigger_dm_notification", None)
    if callable(sync_fn):
        sync_fn(user_id, text)


def _strip_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


def _reject_bool(value, field_name: str):
    if isinstance(value, bool):
        raise ValueError(f"{field_name} must be an integer")
    return value


def _validate_object_id(raw_id: str, label: str) -> ObjectId:
    if not ObjectId.is_valid(raw_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Invalid {label}",
        )
    return ObjectId(raw_id)


def _validate_avatar_or_logo_url(value: str | None) -> str | None:
    cleaned = _strip_optional_text(value)
    if cleaned is None:
        return None
    if not (
        cleaned.startswith("https://")
        or cleaned.startswith("http://")
        or cleaned.startswith("/")
    ):
        raise ValueError("logo_url must be an http(s) URL or relative path")
    return cleaned


class LocationInput(BaseModel):
    title: str = Field(default="", max_length=limits.max_location_title_length)
    address: str = Field(default="", max_length=limits.max_address_length)
    latitude: float
    longitude: float

    @model_validator(mode="after")
    def check_coordinates(self):
        coords = validate_coordinates(self.latitude, self.longitude)
        if coords is None:
            raise ValueError("Invalid coordinates")
        self.latitude, self.longitude = coords
        return self


class CreateClubRequest(BaseModel):
    name: str = Field(..., min_length=1, max_length=limits.max_club_name_length)
    slug: str | None = Field(default=None, max_length=limits.max_slug_length)
    description: str | None = Field(default=None, max_length=limits.max_description_length)
    city: str | None = Field(default=None, max_length=limits.max_city_length)
    logo_url: str | None = Field(default=None, max_length=500)
    visibility: Literal["public", "private"] = "public"
    default_location: LocationInput | None = None
    default_hourly_rate: int = Field(default=600, ge=limits.min_hourly_rate, le=limits.max_hourly_rate)
    default_duration_minutes: int = Field(default=90, ge=limits.min_duration_minutes, le=limits.max_duration_minutes)
    default_max_players: int = Field(default=15, ge=limits.min_players, le=limits.max_players)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("Club name cannot be empty")
        return cleaned

    @field_validator("slug", "description", "city")
    @classmethod
    def clean_optional_strings(cls, value: str | None) -> str | None:
        return _strip_optional_text(value)

    @field_validator("logo_url")
    @classmethod
    def validate_logo_url(cls, value: str | None) -> str | None:
        return _validate_avatar_or_logo_url(value)

    @field_validator("default_hourly_rate", "default_duration_minutes", "default_max_players", mode="before")
    @classmethod
    def check_int_fields(cls, value, info):
        return _reject_bool(value, info.field_name)


class UpdateClubRequest(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=limits.max_club_name_length)
    slug: str | None = Field(default=None, max_length=limits.max_slug_length)
    description: str | None = Field(default=None, max_length=limits.max_description_length)
    city: str | None = Field(default=None, max_length=limits.max_city_length)
    logo_url: str | None = Field(default=None, max_length=500)
    visibility: Literal["public", "private"] | None = None
    default_location: LocationInput | None = None
    default_hourly_rate: int | None = Field(default=None, ge=limits.min_hourly_rate, le=limits.max_hourly_rate)
    default_duration_minutes: int | None = Field(default=None, ge=limits.min_duration_minutes, le=limits.max_duration_minutes)
    default_max_players: int | None = Field(default=None, ge=limits.min_players, le=limits.max_players)

    @field_validator("name")
    @classmethod
    def validate_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("name cannot be null")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Club name cannot be empty")
        return cleaned

    @field_validator("slug")
    @classmethod
    def validate_slug(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("slug cannot be null")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Club slug cannot be empty")
        return cleaned

    @field_validator("description", "city")
    @classmethod
    def clean_optional_strings(cls, value: str | None) -> str | None:
        return _strip_optional_text(value)

    @field_validator("logo_url")
    @classmethod
    def validate_logo_url(cls, value: str | None) -> str | None:
        return _validate_avatar_or_logo_url(value)

    @field_validator("default_hourly_rate", "default_duration_minutes", "default_max_players", mode="before")
    @classmethod
    def check_int_fields(cls, value, info):
        if value is None:
            return None
        return _reject_bool(value, info.field_name)


class UpdateMemberRolesRequest(BaseModel):
    roles: list[str]


class CreateInviteRequest(BaseModel):
    default_roles: list[str] = Field(default_factory=lambda: ["player"])
    max_uses: int | None = Field(default=None, ge=limits.min_invite_uses)
    expires_at: datetime | None = None

    @field_validator("max_uses", mode="before")
    @classmethod
    def check_max_uses(cls, value):
        if value is None:
            return None
        return _reject_bool(value, "max_uses")

    @field_validator("default_roles")
    @classmethod
    def validate_default_roles(cls, value: list[str]) -> list[str]:
        deduped = list(dict.fromkeys(value or []))
        if not deduped or any(role not in VALID_CLUB_ROLES for role in deduped):
            raise ValueError("Invalid default_roles")
        return deduped


class LinkClubChatRequest(BaseModel):
    chat_id: int

    @field_validator("chat_id", mode="before")
    @classmethod
    def check_chat_id(cls, value):
        return _reject_bool(value, "chat_id")


def _serialize_location(loc: LocationInput | None) -> dict | None:
    if loc is None:
        return None
    return {
        "title": loc.title.strip(),
        "address": loc.address.strip(),
        "latitude": loc.latitude,
        "longitude": loc.longitude,
    }


def _serialize_club(
    club: dict,
    *,
    include_settings: bool = False,
    members_count: int | None = None,
    membership: dict | None = None,
) -> dict:
    payload: dict = {
        "id": str(club["_id"]),
        "name": club.get("name", ""),
        "slug": club.get("slug", ""),
        "description": club.get("description"),
        "city": club.get("city"),
        "logo_url": club.get("logo_url"),
        "visibility": club.get("visibility", "public"),
        "is_active": bool(club.get("is_active", True)),
        "created_at": format_iso_utc(club.get("created_at")),
        "updated_at": format_iso_utc(club.get("updated_at")),
    }
    if members_count is not None:
        payload["members_count"] = members_count
    if membership is not None:
        m_status = membership.get("status")
        m_roles = list(membership.get("roles") or [])
        payload["membership_id"] = str(membership["_id"])
        payload["status"] = m_status
        payload["roles"] = m_roles
        payload["joined_via"] = membership.get("joined_via")
        payload["my_status"] = m_status
        payload["my_roles"] = m_roles if m_status == "active" else []
    else:
        payload["my_status"] = None
        payload["my_roles"] = []

    if include_settings:
        payload["created_by"] = str(club["created_by"]) if club.get("created_by") else None
        payload["default_location"] = club.get("default_location")
        payload["default_hourly_rate"] = club.get("default_hourly_rate", 600)
        payload["default_duration_minutes"] = club.get("default_duration_minutes", 90)
        payload["default_max_players"] = club.get("default_max_players", 15)
        payload["rating_metrics"] = club.get("rating_metrics")

    return payload


def _serialize_membership_record(membership: dict, user_doc: dict | None = None) -> dict:
    """Serialize a club membership/member without exposing contact or auth fields."""
    raw_player = (
        user_doc.get("player_profile")
        if user_doc and isinstance(user_doc.get("player_profile"), dict)
        else {}
    )
    raw_coach = (
        user_doc.get("coach_profile")
        if user_doc and isinstance(user_doc.get("coach_profile"), dict)
        else {}
    )
    return {
        "id": str(membership["_id"]),
        "club_id": str(membership["club_id"]),
        "user_id": str(membership["user_id"]),
        "display_name": (user_doc.get("display_name") or "") if user_doc else "",
        "avatar_url": user_doc.get("avatar_url") if user_doc else None,
        "player_profile": {
            "primary_position": raw_player.get("primary_position"),
            "secondary_positions": list(raw_player.get("secondary_positions") or []),
            "preferred_foot": raw_player.get("preferred_foot"),
        },
        "coach_profile": {
            "specialization": raw_coach.get("specialization"),
            "experience_years": raw_coach.get("experience_years"),
            "bio": raw_coach.get("bio"),
        },
        "roles": list(membership.get("roles") or []),
        "status": membership.get("status"),
        "joined_via": membership.get("joined_via"),
        "created_at": format_iso_utc(membership.get("created_at")),
    }


def _serialize_invite(invite: dict) -> dict:
    return {
        "id": str(invite["_id"]),
        "club_id": str(invite["club_id"]),
        "token": invite["token"],
        "default_roles": list(invite.get("default_roles") or []),
        "max_uses": invite.get("max_uses"),
        "uses_count": invite.get("uses_count", 0),
        "expires_at": format_iso_utc(invite.get("expires_at")),
        "is_active": bool(invite.get("is_active", True)),
        "created_at": format_iso_utc(invite.get("created_at")),
    }


def _serialize_chat(chat: dict) -> dict:
    return {
        "chat_id": chat["chat_id"],
        "title": chat.get("title", ""),
        "type": chat.get("type", "group"),
        "club_id": str(chat["club_id"]) if chat.get("club_id") else None,
        "is_active": bool(chat.get("is_active", True)),
    }


async def _resolve_active_club(db, club_id: str) -> dict:
    _validate_object_id(club_id, "club_id")
    club = await ClubRepository(db).get_by_id(club_id)
    if club is None or not club.get("is_active", True):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")
    return club


def _is_invite_expired_or_revoked(invite: dict) -> bool:
    if not invite.get("is_active", False):
        return True
    expires_at = invite.get("expires_at")
    if isinstance(expires_at, datetime):
        if expires_at.tzinfo is None:
            expires_at = expires_at.replace(tzinfo=timezone.utc)
        if expires_at <= datetime.now(timezone.utc):
            return True
    return False


def _is_invite_exhausted(invite: dict) -> bool:
    max_uses = invite.get("max_uses")
    if max_uses is None:
        return False
    return (invite.get("uses_count") or 0) >= max_uses


async def _serialize_memberships_with_users(db, memberships: list[dict]) -> list[dict]:
    if not memberships:
        return []
    user_ids = [m["user_id"] for m in memberships if m.get("user_id") is not None]
    users = await UserRepository(db).list_by_ids(user_ids)
    users_by_id = {u["_id"]: u for u in users if "_id" in u}
    return [
        _serialize_membership_record(m, users_by_id.get(m.get("user_id")))
        for m in memberships
    ]


# ---------------------------------------------------------------------------
# Static routes MUST be declared BEFORE /{club_id_or_slug}
# ---------------------------------------------------------------------------


@router.get("")
async def list_public_clubs(
    q: str | None = Query(default=None),
    city: str | None = Query(default=None),
    limit: int = Query(default=20, ge=1, le=limits.max_clubs_per_page),
    offset: int = Query(default=0, ge=0),
    user: dict | None = Depends(get_optional_user),
):
    db = _get_db()
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)
    clubs = await club_repo.list_public(q=q, city=city, limit=limit, offset=offset)

    memberships_by_club: dict[ObjectId, dict] = {}
    if user is not None:
        user_memberships = await mem_repo.list_by_user(user["_id"])
        memberships_by_club = {
            m["club_id"]: m for m in user_memberships if m.get("club_id") is not None
        }

    result = []
    for club in clubs:
        count = await mem_repo.count_active_by_club(club["_id"])
        result.append(
            _serialize_club(
                club,
                include_settings=False,
                members_count=count,
                membership=memberships_by_club.get(club["_id"]),
            )
        )
    return result


@router.get("/my")
async def list_my_clubs(user: dict = Depends(get_current_user)):
    db = _get_db()
    mem_repo = ClubMembershipRepository(db)
    club_repo = ClubRepository(db)

    memberships = await mem_repo.list_by_user(user["_id"], statuses=("active", "pending"))
    if not memberships:
        return []

    clubs = await club_repo.list_by_ids(
        [m["club_id"] for m in memberships if m.get("club_id") is not None],
        active_only=True,
    )
    clubs_by_id = {c["_id"]: c for c in clubs if "_id" in c}
    is_super_admin = bool(user.get("is_super_admin"))

    result = []
    for mem in memberships:
        club = clubs_by_id.get(mem.get("club_id"))
        if club is None:
            continue
        count = await mem_repo.count_active_by_club(club["_id"])
        result.append(
            _serialize_club(
                club,
                include_settings=(mem.get("status") == "active" or is_super_admin),
                members_count=count,
                membership=mem,
            )
        )
    return result


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_club(
    req: CreateClubRequest,
    user: dict = Depends(require_verified_user),
):
    db = _get_db()
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)

    try:
        club = await club_repo.create_club(
            name=req.name,
            created_by=user["_id"],
            slug=req.slug,
            description=req.description,
            city=req.city,
            logo_url=req.logo_url,
            visibility=req.visibility,
            default_location=_serialize_location(req.default_location),
            default_hourly_rate=req.default_hourly_rate,
            default_duration_minutes=req.default_duration_minutes,
            default_max_players=req.default_max_players,
        )
    except ClubSlugConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    membership = await mem_repo.create_membership(
        club["_id"],
        user["_id"],
        roles=["owner", "player"],
        status="active",
        joined_via="creator",
        approved_by=user["_id"],
    )
    return _serialize_club(
        club,
        include_settings=True,
        members_count=1,
        membership=membership,
    )


@router.get("/invites/{token}")
async def preview_invite(token: str):
    db = _get_db()
    invite = await ClubInviteRepository(db).get_by_token(token)
    if invite is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found")
    if _is_invite_expired_or_revoked(invite) or _is_invite_exhausted(invite):
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Invite is expired, revoked, or exhausted",
        )

    club = await ClubRepository(db).get_by_id(invite["club_id"])
    if club is None or not club.get("is_active", True):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

    return {
        "club_id": str(club["_id"]),
        "club_name": club.get("name", ""),
        "club_slug": club.get("slug", ""),
        "club_logo_url": club.get("logo_url"),
        "club_city": club.get("city"),
        "club_visibility": club.get("visibility", "public"),
        "default_roles": list(invite.get("default_roles") or []),
        "expires_at": format_iso_utc(invite.get("expires_at")),
    }


@router.post("/invites/{token}/accept")
async def accept_invite(
    token: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    invite_repo = ClubInviteRepository(db)
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)

    invite = await invite_repo.get_by_token(token)
    if invite is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Invite not found")

    club = await club_repo.get_by_id(invite["club_id"])
    if club is None or not club.get("is_active", True):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

    if _is_invite_expired_or_revoked(invite):
        raise HTTPException(
            status_code=status.HTTP_410_GONE,
            detail="Invite is expired or revoked",
        )

    existing = await mem_repo.get(club["_id"], user["_id"])
    if existing is not None:
        if existing.get("status") == "banned":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You are banned from this club",
            )
        if existing.get("status") == "active":
            return {
                "club_id": str(club["_id"]),
                "club_name": club.get("name", ""),
                "club_slug": club.get("slug", ""),
                "membership": _serialize_membership_record(existing, user),
            }

    try:
        consumed = await invite_repo.consume_invite(token)
    except InviteExpiredOrExhaustedError as exc:
        raise HTTPException(status_code=status.HTTP_410_GONE, detail=str(exc)) from exc

    roles = list(consumed.get("default_roles") or ["player"])
    invited_by = consumed.get("created_by")

    if existing is not None:
        membership = await mem_repo.set_status(
            existing["_id"],
            "active",
            roles=roles,
            joined_via="invite",
            invited_by=invited_by,
        )
    else:
        try:
            membership = await mem_repo.create_membership(
                club["_id"],
                user["_id"],
                roles=roles,
                status="active",
                joined_via="invite",
                invited_by=invited_by,
            )
        except MembershipExistsError:
            raced = await mem_repo.get(club["_id"], user["_id"])
            if raced is None:
                raise
            if raced.get("status") == "banned":
                raise HTTPException(
                    status_code=status.HTTP_403_FORBIDDEN,
                    detail="You are banned from this club",
                )
            if raced.get("status") == "active":
                membership = raced
            else:
                membership = await mem_repo.set_status(
                    raced["_id"],
                    "active",
                    roles=roles,
                    joined_via="invite",
                    invited_by=invited_by,
                )

    return {
        "club_id": str(club["_id"]),
        "club_name": club.get("name", ""),
        "club_slug": club.get("slug", ""),
        "membership": _serialize_membership_record(membership, user),
    }


# ---------------------------------------------------------------------------
# Dynamic club routes
# ---------------------------------------------------------------------------


@router.get("/{club_id_or_slug}")
async def get_club_detail(
    club_id_or_slug: str,
    user: dict | None = Depends(get_optional_user),
):
    db = _get_db()
    club_repo = ClubRepository(db)
    mem_repo = ClubMembershipRepository(db)

    club = await club_repo.get_by_id_or_slug(club_id_or_slug)
    if club is None or not club.get("is_active", True):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

    membership = await mem_repo.get(club["_id"], user["_id"]) if user is not None else None
    is_super_admin = bool(user and user.get("is_super_admin"))
    is_active_member = bool(membership and membership.get("status") == "active")

    if club.get("visibility") == "private" and not is_active_member and not is_super_admin:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

    members_count = await mem_repo.count_active_by_club(club["_id"])
    return _serialize_club(
        club,
        include_settings=(is_active_member or is_super_admin),
        members_count=members_count,
        membership=membership,
    )


@router.patch("/{club_id}")
async def update_club(
    club_id: str,
    req: UpdateClubRequest,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    if not can_manage_club_settings(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only club owners can update club settings",
        )

    updates: dict = {}
    for field in req.model_fields_set:
        if field == "default_location":
            updates["default_location"] = _serialize_location(req.default_location)
        else:
            updates[field] = getattr(req, field)

    try:
        updated = await ClubRepository(db).update_club(club["_id"], updates)
    except ClubSlugConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    if updated is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Club not found")

    count = await mem_repo.count_active_by_club(updated["_id"])
    return _serialize_club(
        updated,
        include_settings=True,
        members_count=count,
        membership=actor_membership,
    )


@router.delete("/{club_id}")
async def archive_club(
    club_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    actor_membership = await ClubMembershipRepository(db).get(club["_id"], user["_id"])
    if not can_manage_club_settings(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only club owners can archive the club",
        )

    await ClubRepository(db).archive_club(club["_id"])
    return {"status": "archived", "id": str(club["_id"])}


@router.post("/{club_id}/join-request")
async def create_join_request(
    club_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    if club.get("visibility") != "public":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Join requests are only allowed for public clubs",
        )

    mem_repo = ClubMembershipRepository(db)
    existing = await mem_repo.get(club["_id"], user["_id"])
    if existing is not None:
        existing_status = existing.get("status")
        if existing_status == "active":
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="Already an active member of this club",
            )
        if existing_status == "banned":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You are banned from this club",
            )
        if existing_status == "pending":
            return _serialize_membership_record(existing, user)
        updated = await mem_repo.set_status(
            existing["_id"],
            "pending",
            roles=[],
            joined_via="request",
        )
        return JSONResponse(
            status_code=status.HTTP_201_CREATED,
            content=_serialize_membership_record(updated, user),
        )

    membership = await mem_repo.create_membership(
        club["_id"],
        user["_id"],
        roles=[],
        status="pending",
        joined_via="request",
    )
    return JSONResponse(
        status_code=status.HTTP_201_CREATED,
        content=_serialize_membership_record(membership, user),
    )


@router.delete("/{club_id}/join-request")
async def withdraw_join_request(
    club_id: str,
    user: dict = Depends(get_current_user),
):
    """Withdraw the caller's pending join request for an active club."""
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    mem_repo = ClubMembershipRepository(db)
    existing = await mem_repo.get(club["_id"], user["_id"])
    if existing is None or existing.get("status") != "pending":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Pending join request not found",
        )

    await mem_repo.set_status(existing["_id"], "left", roles=[])
    return {"status": "withdrawn", "club_id": str(club["_id"])}


@router.get("/{club_id}/requests")
async def list_join_requests(
    club_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    if not can_manage_requests(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to view join requests",
        )

    pending = await mem_repo.list_by_club(club["_id"], status="pending")
    return await _serialize_memberships_with_users(db, pending)


@router.post("/{club_id}/requests/{membership_id}/approve")
async def approve_join_request(
    club_id: str,
    membership_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    _validate_object_id(membership_id, "membership_id")

    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    if not can_manage_requests(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to approve join requests",
        )

    target = await mem_repo.get_by_id(membership_id)
    if target is None or target.get("club_id") != club["_id"]:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Join request not found")
    if target.get("status") != "pending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Membership request is not pending",
        )

    roles = list(target.get("roles") or []) or ["player"]
    updated = await mem_repo.set_status(
        target["_id"],
        "active",
        approved_by=user["_id"],
        roles=roles,
    )
    club_name_html = html.escape(str(club.get("name") or ""))
    trigger_dm_notification(
        target["user_id"],
        f"Ваша заявка в клуб «{club_name_html}» одобрена!",
    )
    target_user = await UserRepository(db).get_by_id(target["user_id"])
    return _serialize_membership_record(updated, target_user)


@router.post("/{club_id}/requests/{membership_id}/reject")
async def reject_join_request(
    club_id: str,
    membership_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    _validate_object_id(membership_id, "membership_id")

    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    if not can_manage_requests(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to reject join requests",
        )

    target = await mem_repo.get_by_id(membership_id)
    if target is None or target.get("club_id") != club["_id"]:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Join request not found")
    if target.get("status") != "pending":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Membership request is not pending",
        )

    updated = await mem_repo.set_status(
        target["_id"],
        "rejected",
        approved_by=user["_id"],
    )
    club_name_html = html.escape(str(club.get("name") or ""))
    trigger_dm_notification(
        target["user_id"],
        f"Ваша заявка в клуб «{club_name_html}» отклонена.",
    )
    target_user = await UserRepository(db).get_by_id(target["user_id"])
    return _serialize_membership_record(updated, target_user)


@router.get("/{club_id}/members")
async def list_club_members(
    club_id: str,
    member_status: Literal["active", "banned"] = Query(default="active", alias="status"),
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    mem_repo = ClubMembershipRepository(db)
    viewer_membership = await mem_repo.get(club["_id"], user["_id"])
    is_super_admin = bool(user.get("is_super_admin"))
    if member_status == "banned":
        if not can_manage_requests(viewer_membership, is_super_admin):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only club managers and owners can view banned members",
            )
    else:
        is_active_member = bool(viewer_membership and viewer_membership.get("status") == "active")
        if not is_active_member and not is_super_admin:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Only active club members can view the member list",
            )

    members = await mem_repo.list_by_club(club["_id"], status=member_status)
    return await _serialize_memberships_with_users(db, members)


@router.patch("/{club_id}/members/{user_id}")
async def update_club_member_roles(
    club_id: str,
    user_id: str,
    req: UpdateMemberRolesRequest,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    target_oid = _validate_object_id(user_id, "user_id")

    deduped_roles = list(dict.fromkeys(req.roles or []))
    if not deduped_roles or any(role not in VALID_CLUB_ROLES for role in deduped_roles):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid club roles",
        )

    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    target_membership = await mem_repo.get(club["_id"], target_oid)
    if target_membership is None or target_membership.get("status") != "active":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Active club member not found")

    if not can_assign_roles(
        actor_membership,
        deduped_roles,
        target_membership.get("roles"),
        is_super_admin=bool(user.get("is_super_admin")),
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to assign these roles",
        )

    try:
        updated = await mem_repo.update_roles(club["_id"], target_oid, deduped_roles)
    except LastOwnerError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except MembershipNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    if set(updated.get("roles") or []) != set(target_membership.get("roles") or []):
        club_name_html = html.escape(str(club.get("name") or ""))
        roles_html = html.escape(", ".join(updated["roles"]))
        trigger_dm_notification(
            target_oid,
            f"Ваши роли в клубе «{club_name_html}» обновлены: {roles_html}.",
        )

    target_user = await UserRepository(db).get_by_id(target_oid)
    return _serialize_membership_record(updated, target_user)


@router.delete("/{club_id}/members/{user_id}")
async def remove_club_member(
    club_id: str,
    user_id: str,
    ban: bool = Query(default=False),
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    target_oid = _validate_object_id(user_id, "user_id")

    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    target_membership = await mem_repo.get(club["_id"], target_oid)
    if target_membership is None or target_membership.get("status") not in ("active", "pending"):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found")

    if not can_remove_member(
        actor_membership,
        target_membership,
        is_super_admin=bool(user.get("is_super_admin")),
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to remove this member",
        )

    new_status = "banned" if (ban and target_oid != user["_id"]) else "left"
    try:
        updated = await mem_repo.remove_member(club["_id"], target_oid, new_status=new_status)
    except LastOwnerError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc
    except MembershipNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc

    return {
        "status": updated["status"],
        "user_id": str(target_oid),
        "club_id": str(club["_id"]),
    }


@router.post("/{club_id}/members/{user_id}/unban")
async def unban_club_member(
    club_id: str,
    user_id: str,
    user: dict = Depends(get_current_user),
):
    """Transition a banned club member back to ``left`` so they may re-apply."""
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    target_oid = _validate_object_id(user_id, "user_id")

    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    if not can_manage_requests(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to unban club members",
        )

    target_membership = await mem_repo.get(club["_id"], target_oid)
    if target_membership is None or target_membership.get("status") != "banned":
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Banned member not found",
        )

    updated = await mem_repo.set_status(target_membership["_id"], "left", roles=[])
    return {
        "status": updated["status"],
        "user_id": str(target_oid),
        "club_id": str(club["_id"]),
    }


@router.post("/{club_id}/invites", status_code=status.HTTP_201_CREATED)
async def create_club_invite(
    club_id: str,
    req: CreateInviteRequest,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    mem_repo = ClubMembershipRepository(db)
    actor_membership = await mem_repo.get(club["_id"], user["_id"])
    if not can_create_invite_with_roles(
        actor_membership,
        req.default_roles,
        is_super_admin=bool(user.get("is_super_admin")),
    ):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to create invite with these roles",
        )

    try:
        invite = await ClubInviteRepository(db).create_invite(
            club["_id"],
            user["_id"],
            default_roles=req.default_roles,
            max_uses=req.max_uses,
            expires_at=req.expires_at,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    return _serialize_invite(invite)


@router.get("/{club_id}/invites")
async def list_club_invites(
    club_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    actor_membership = await ClubMembershipRepository(db).get(club["_id"], user["_id"])
    if not can_manage_requests(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to view club invites",
        )

    invites = await ClubInviteRepository(db).list_active(club["_id"])
    return [_serialize_invite(inv) for inv in invites]


@router.delete("/{club_id}/invites/{invite_id}")
async def revoke_club_invite(
    club_id: str,
    invite_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    _validate_object_id(invite_id, "invite_id")

    actor_membership = await ClubMembershipRepository(db).get(club["_id"], user["_id"])
    if not can_manage_requests(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to revoke club invites",
        )

    revoked = await ClubInviteRepository(db).revoke(club["_id"], invite_id)
    if not revoked:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Invite not found or already revoked",
        )
    return {"status": "revoked", "id": invite_id}


@router.get("/{club_id}/chats")
async def list_club_chats(
    club_id: str,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    is_super_admin = bool(user.get("is_super_admin"))
    actor_membership = await ClubMembershipRepository(db).get(club["_id"], user["_id"])
    if not can_link_club_chats(actor_membership, is_super_admin):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to manage club chats",
        )

    chat_repo = ChatRepository(db)
    linked_chats = await chat_repo.list_by_club(club["_id"], active_only=True)
    candidates = (
        await chat_repo.list_active_chats()
        if is_super_admin
        else await chat_repo.list_candidate_chats_for_user(user["_id"])
    )
    available_chats = [c for c in candidates if c.get("club_id") is None]
    return {
        "linked_chats": [_serialize_chat(c) for c in linked_chats],
        "available_chats": [_serialize_chat(c) for c in available_chats],
    }


@router.post("/{club_id}/chats")
async def link_club_chat(
    club_id: str,
    req: LinkClubChatRequest,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    is_super_admin = bool(user.get("is_super_admin"))
    actor_membership = await ClubMembershipRepository(db).get(club["_id"], user["_id"])
    if not can_link_club_chats(actor_membership, is_super_admin):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to link club chats",
        )

    chat_repo = ChatRepository(db)
    chat = await chat_repo.get_by_chat_id(req.chat_id)
    if chat is None or not chat.get("is_active", False):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Chat not found or inactive",
        )

    if not is_super_admin:
        is_chat_member = (chat.get("added_by") == user["_id"]) or (
            user["_id"] in (chat.get("member_user_ids") or [])
        )
        if not is_chat_member:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="You are not a member of this Telegram chat",
            )

    try:
        linked = await chat_repo.link_to_club(req.chat_id, club["_id"])
    except ChatNotFoundError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=str(exc)) from exc
    except ChatAlreadyLinkedError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc)) from exc

    return _serialize_chat(linked)


@router.delete("/{club_id}/chats/{chat_id}")
async def unlink_club_chat(
    club_id: str,
    chat_id: int,
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    club = await _resolve_active_club(db, club_id)
    actor_membership = await ClubMembershipRepository(db).get(club["_id"], user["_id"])
    if not can_link_club_chats(actor_membership, bool(user.get("is_super_admin"))):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to unlink club chats",
        )

    unlinked = await ChatRepository(db).unlink_from_club(chat_id, club["_id"])
    if not unlinked:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Chat is not linked to this club",
        )
    return {"status": "unlinked", "chat_id": chat_id, "club_id": str(club["_id"])}
