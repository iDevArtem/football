from typing import Literal

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator, model_validator

from app.api.dependencies import get_current_user
from app.api.routers.auth import serialize_user
from app.api.sync import refresh_inline_rosters
from app.services.community import paired
from app.config.limits import limits
from app.config.settings import Settings, get_settings
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.users import UserRepository
from app.services.privacy import (
    VALID_POSITIONS,
    can_view_user_profile,
    inline_identity,
    serialize_public_profile,
)
from app.utils.location import validate_coordinates

router = APIRouter(tags=["users"])

get_db = _orig_get_db


def _get_db():
    if get_db is not _orig_get_db:
        return get_db()
    return _mongo_mod.get_db()


def _strip_optional_text(value: str | None) -> str | None:
    if value is None:
        return None
    cleaned = value.strip()
    return cleaned or None


class PlayerProfileUpdate(BaseModel):
    shirt_number: int | None = Field(default=None, ge=1, le=99, strict=True)
    flank: Literal["left", "right"] | None = None
    card_club: str | None = Field(default=None, pattern=r"^[0-9a-f]{24}$")
    primary_position: Literal["GK", "DEF", "MID", "FWD"] | None = None
    secondary_positions: list[Literal["GK", "DEF", "MID", "FWD"]] | None = None
    preferred_foot: Literal["right", "left", "both"] | None = None

    @field_validator("secondary_positions")
    @classmethod
    def validate_secondary_positions(
        cls, value: list[str] | None
    ) -> list[str] | None:
        if value is None:
            return None
        if len(value) > limits.max_secondary_positions:
            raise ValueError(f"secondary_positions cannot contain more than {limits.max_secondary_positions} positions")
        if len(value) != len(set(value)):
            raise ValueError("secondary_positions must be unique")
        for pos in value:
            if pos not in VALID_POSITIONS:
                raise ValueError(f"Invalid position: {pos}")
        return list(value)

    @model_validator(mode="after")
    def validate_disjoint_positions(self):
        if (
            self.primary_position is not None
            and self.secondary_positions is not None
            and self.primary_position in self.secondary_positions
        ):
            raise ValueError("secondary_positions must not contain primary_position")
        return self


class CoachProfileUpdate(BaseModel):
    specialization: str | None = Field(default=None, max_length=limits.max_specialization_length)
    experience_years: int | None = Field(default=None, ge=0, le=limits.max_experience_years)
    bio: str | None = Field(default=None, max_length=limits.max_bio_length)

    @field_validator("specialization", "bio")
    @classmethod
    def clean_optional_strings(cls, value: str | None) -> str | None:
        return _strip_optional_text(value)

    @field_validator("experience_years", mode="before")
    @classmethod
    def reject_bool_experience(cls, value):
        if isinstance(value, bool):
            raise ValueError("experience_years must be an integer")
        return value


class PaymentDetailsUpdate(BaseModel):
    card_number: str = Field(default="", max_length=limits.max_card_length)
    recipient: str = Field(default="", max_length=limits.max_recipient_length)


class LocationUpdate(BaseModel):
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


class UserProfileUpdateRequest(BaseModel):
    display_name: str | None = Field(default=None, max_length=limits.max_display_name_length)
    first_name: str | None = Field(default=None, max_length=limits.max_display_name_length)
    last_name: str | None = Field(default=None, max_length=limits.max_display_name_length)
    city: str | None = Field(default=None, max_length=limits.max_city_length)
    bio: str | None = Field(default=None, max_length=limits.max_bio_length)
    avatar_url: str | None = Field(default=None, max_length=500)
    player_profile: PlayerProfileUpdate | None = None
    coach_profile: CoachProfileUpdate | None = None
    show_coach: bool | None = None
    notify_dm_games: bool | None = None
    default_payment_details: PaymentDetailsUpdate | None = None
    default_location: LocationUpdate | None = None

    @field_validator("display_name")
    @classmethod
    def validate_display_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("display_name cannot be null")
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("display_name cannot be empty")
        return cleaned

    @field_validator("first_name")
    @classmethod
    def validate_first_name(cls, value: str | None) -> str:
        if value is None:
            raise ValueError("first_name cannot be null")
        return value.strip()

    @field_validator("last_name", "city", "bio")
    @classmethod
    def clean_nullable_text(cls, value: str | None) -> str | None:
        return _strip_optional_text(value)

    @field_validator("avatar_url")
    @classmethod
    def validate_avatar_url(cls, value: str | None) -> str | None:
        cleaned = _strip_optional_text(value)
        if cleaned is None:
            return None
        if not (
            cleaned.startswith("https://")
            or cleaned.startswith("http://")
            or cleaned.startswith("/")
        ):
            raise ValueError("avatar_url must be an http(s) URL or relative path")
        return cleaned


def _serialize_my_profile(user_doc: dict, settings: Settings) -> dict:
    data = serialize_user(user_doc, settings)
    payment_details = user_doc.get("default_payment_details")
    if isinstance(payment_details, dict):
        data["default_payment_details"] = {
            "card_number": payment_details.get("card_number", ""),
            "recipient": payment_details.get("recipient", ""),
        }
    else:
        data["default_payment_details"] = {"card_number": "", "recipient": ""}
    data["default_location"] = user_doc.get("default_location")
    return data


@router.get("/me/profile")
async def get_my_profile(
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    return _serialize_my_profile(user, settings)


@router.patch("/me/profile")
async def update_my_profile(
    req: UserProfileUpdateRequest,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    updates: dict = {}
    fields_set = req.model_fields_set

    for scalar_field in (
        "display_name",
        "first_name",
        "last_name",
        "city",
        "bio",
        "avatar_url",
        "notify_dm_games",
    ):
        if scalar_field in fields_set:
            val = getattr(req, scalar_field)
            if scalar_field == "notify_dm_games":
                if val is not None:
                    updates[scalar_field] = bool(val)
            else:
                updates[scalar_field] = val

    if "player_profile" in fields_set and req.player_profile is not None:
        existing_pp = (
            user.get("player_profile")
            if isinstance(user.get("player_profile"), dict)
            else {}
        )
        merged_pp = {
            "primary_position": existing_pp.get("primary_position"),
            "secondary_positions": list(existing_pp.get("secondary_positions") or []),
            "preferred_foot": existing_pp.get("preferred_foot"),
        }
        pp_set = req.player_profile.model_fields_set
        if "primary_position" in pp_set:
            merged_pp["primary_position"] = req.player_profile.primary_position
        if "secondary_positions" in pp_set:
            merged_pp["secondary_positions"] = (
                list(req.player_profile.secondary_positions)
                if req.player_profile.secondary_positions is not None
                else []
            )
        if "preferred_foot" in pp_set:
            merged_pp["preferred_foot"] = req.player_profile.preferred_foot

        if (
            merged_pp["primary_position"] is not None
            and merged_pp["primary_position"] in merged_pp["secondary_positions"]
        ):
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                detail="secondary_positions must not contain primary_position",
            )
        for name in ("shirt_number", "flank", "card_club"):
            if name in pp_set:
                merged_pp[name] = getattr(req.player_profile, name)
            elif name in existing_pp:
                merged_pp[name] = existing_pp[name]
        if merged_pp["primary_position"] not in ("DEF", "MID"):
            merged_pp.pop("flank", None)
        if "card_club" in pp_set and merged_pp.get("card_club"):
            memberships = await ClubMembershipRepository(_get_db()).list_by_user(user["_id"], statuses=("active",))
            if not any(str(m["club_id"]) == merged_pp["card_club"] for m in memberships):
                raise HTTPException(403, "Выберите действующий клуб")
        updates["player_profile"] = merged_pp

    if req.show_coach is not None:
        updates["show_coach"] = req.show_coach
    if "coach_profile" in fields_set and req.coach_profile is not None:
        existing_cp = (
            user.get("coach_profile")
            if isinstance(user.get("coach_profile"), dict)
            else {}
        )
        merged_cp = {
            "specialization": existing_cp.get("specialization"),
            "experience_years": existing_cp.get("experience_years"),
            "bio": existing_cp.get("bio"),
        }
        if req.show_coach is None and not any(v is not None for v in merged_cp.values()):
            updates["show_coach"] = False
        cp_set = req.coach_profile.model_fields_set
        for field in ("specialization", "experience_years", "bio"):
            if field in cp_set:
                merged_cp[field] = getattr(req.coach_profile, field)
        updates["coach_profile"] = merged_cp

    if "default_payment_details" in fields_set and req.default_payment_details is not None:
        updates["default_payment_details"] = {
            "card_number": req.default_payment_details.card_number.strip(),
            "recipient": req.default_payment_details.recipient.strip(),
        }

    if "default_location" in fields_set:
        if req.default_location is None:
            updates["default_location"] = None
        else:
            updates["default_location"] = {
                "title": req.default_location.title.strip(),
                "address": req.default_location.address.strip(),
                "latitude": req.default_location.latitude,
                "longitude": req.default_location.longitude,
            }

    db = _get_db()
    updated = await UserRepository(db).update_profile(user["_id"], updates)
    if updated is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )
    if (updated.get("display_name") != user.get("display_name")
            and (updated.get("football") or {}).get("inline_visibility") in ("name", "profile")):
        await refresh_inline_rosters(db, user["_id"])
    return _serialize_my_profile(updated, settings)


@router.get("/{user_id}")
async def get_user_profile(
    user_id: str,
    viewer: dict = Depends(get_current_user),
):
    if not ObjectId.is_valid(user_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid user_id",
        )

    target_oid = ObjectId(user_id)
    db = _get_db()
    allowed, shared_club_ids = await can_view_user_profile(db, viewer, target_oid)
    target_user = await UserRepository(db).get_by_id(target_oid)
    if not allowed:
        identity = inline_identity(target_user) if target_user else None
        current_viewer = await UserRepository(db).get_by_id(viewer["_id"]) if identity and identity[1] else None
        if not paired(current_viewer, target_user):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Profile is private")
        # Permission to follow the inline link grants no access to club or contact data.
        position = (target_user.get("player_profile") or {}).get("primary_position")
        return {"limited": True, **serialize_public_profile({
            "_id": target_oid, "display_name": identity[0], "player_profile": {"primary_position": position}
        }, [])}
    if target_user is None or not bool(target_user.get("is_active", True)):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="User not found",
        )

    shared_clubs_payload: list[dict] = []
    if shared_club_ids:
        clubs = await ClubRepository(db).list_by_ids(shared_club_ids, active_only=True)
        memberships = await ClubMembershipRepository(db).list_by_user(
            target_oid, statuses=("active",)
        )
        roles_by_club = {
            m["club_id"]: list(m.get("roles") or [])
            for m in memberships
            if m.get("club_id") is not None
        }
        shared_clubs_payload = [
            {
                "id": str(club["_id"]),
                "name": club.get("name", ""),
                "slug": club.get("slug", ""),
                "logo_url": club.get("logo_url"),
                "city": club.get("city"),
                "roles": roles_by_club.get(club["_id"], []),
            }
            for club in clubs
        ]

    return serialize_public_profile(target_user, shared_clubs_payload)
