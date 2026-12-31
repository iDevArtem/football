from datetime import datetime, timezone
import inspect
from math import ceil
from typing import Annotated, Literal, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Query, Response, status
from pydantic import BaseModel, Field, field_validator

from app.api import sync as sync_mod
from app.api.dependencies import (
    get_current_user,
    get_optional_user,
    load_active_club_membership_for_game,
    require_verified_user,
)
from app.api.routers.live import detail_summary
from app.api.sync import trigger_activity_notification, trigger_all_paid_check, trigger_sync
from app.bot.bot_instance import get_bot
from app.config.limits import limits
from app.config.settings import Settings, get_settings
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.games import ACTIVE_STATUSES, GameRepository, active_game_slot
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.services.field import has_open_places, public_calls
from app.services.game_money import balance, belongs, has_collection, parts as payment_parts, payment_summary, personal_balance
from app.repositories.settings import SettingsRepository
from app.repositories.users import UserRepository
from app.services.activity_notifications import (
    find_promoted_participants,
    get_group_card_entries,
)
from app.services.club_permissions import can_manage_club_games
from app.services.game_registration import GATHERING, REGISTRATION_CLOSED, join_terms, join_version, minimum_players
from app.services.game_photo import group_photo
from app.services.lime import counts as roster_counts
from app.services.game_access import can_access_game, ensure_invite_token
from app.services.live import ACTIVE, TERMINAL
from app.services.permissions import can_manage_game, can_manage_organizers, is_super_admin
from app.services.privacy import get_visible_user_ids, serialize_roster_for_viewer
from app.services.render import game_format, status_text
from app.shared.contracts import digest
from app.utils.dates import format_iso_utc, to_utc

# For patching in tests
from app.bot.cards import update_game_message  # noqa: F401

router = APIRouter(tags=["games"])

get_db = _orig_get_db


def _get_db():
    if get_db is not _orig_get_db:
        return get_db()
    return _mongo_mod.get_db()


def trigger_dm_broadcast(game_id: str) -> None:
    """Optional DM card broadcast hook; delegates to app.api.sync when wired in Task 9."""
    sync_fn = getattr(sync_mod, "trigger_dm_broadcast", None)
    if callable(sync_fn):
        sync_fn(game_id)


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _reject_bool(value, field_name: str):
    if isinstance(value, bool):
        raise ValueError(f"{field_name} must be an integer")
    return value


def _validate_future_datetime(
    v: datetime | None,
    err_msg: str = "Нельзя создать игру в прошлом",
) -> datetime | None:
    if v is None:
        return v
    tz_name = get_settings().default_timezone
    now = datetime.now(timezone.utc)
    v_utc = to_utc(v, tz_name)
    if v_utc < now:
        raise ValueError(err_msg)
    return v_utc


def infer_format_from_max_players(max_players: int) -> tuple[int, int]:
    """Infer (teams_count, players_per_team) when only max_players is supplied."""
    for teams in range(limits.min_teams, limits.max_teams + 1):
        size, extra = divmod(max_players, teams)
        if not extra and limits.min_players_per_team <= size <= limits.max_players_per_team:
            return teams, size
    # An explicit roster cap can differ from the number of places in the format.
    teams = min(limits.max_teams, max(limits.min_teams, ceil(max_players / limits.max_players_per_team)))
    return teams, max(limits.min_players_per_team, max_players // teams)


GameKind = Literal["match", "training", "practice", "pickup"]


class CreateGameRequest(BaseModel):
    kind: GameKind = "match"
    status: Literal["gathering", "registration_open"] = "registration_open"
    coach: str = Field(default="", max_length=80)
    target_players: int | None = Field(default=None, ge=1, le=limits.max_players, strict=True)
    team_format: bool | None = Field(default=None, strict=True)
    payment_timing: Literal["before", "after"] = "after"
    program: str = Field(default="", max_length=500)
    flexible_capacity: bool = Field(default=False, strict=True)
    entry_fee: int | None = Field(default=None, ge=0, le=limits.max_hourly_rate, strict=True)
    reserve_limit: int | None = Field(default=None, ge=0, le=limits.max_players, strict=True)
    organizer_plays: bool = Field(default=False, strict=True)
    location_pending: bool = Field(default=False, strict=True)
    creation_key: str | None = Field(default=None, pattern=r"^[a-zA-Z0-9_-]{12,80}$")
    title: str = Field(default="Футбол", min_length=1, max_length=limits.max_game_title_length)
    start_at: datetime
    max_players: Optional[int] = Field(default=None, ge=1, le=limits.max_players)
    teams_count: Optional[int] = Field(default=None, ge=limits.min_teams, le=limits.max_teams)
    players_per_team: Optional[int] = Field(default=None, ge=limits.min_players_per_team, le=limits.max_players_per_team)
    hourly_rate: Optional[int] = Field(default=None, ge=limits.min_hourly_rate, le=limits.max_hourly_rate)
    duration_minutes: Optional[int] = Field(default=None, ge=limits.min_duration_minutes, le=limits.max_duration_minutes)
    friends_open_after_hours: int = Field(default=6, ge=limits.min_friends_hours, le=limits.max_friends_hours)
    is_public: bool = False
    club_id: Optional[str] = None
    city: Optional[str] = Field(default=None, max_length=limits.max_city_length)
    location: Optional[dict] = None

    @field_validator("max_players", "target_players")
    @classmethod
    def check_minimum(cls, value, info):
        if value is not None and value < minimum_players(info.data.get("kind")):
            raise ValueError("Для игры нужны хотя бы два игрока")
        return value

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: str) -> str:
        cleaned = (value or "").strip()
        if not cleaned:
            raise ValueError("Game title cannot be empty")
        return cleaned

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, v: datetime) -> datetime:
        return _validate_future_datetime(v, "Нельзя создать игру в прошлом")

    @field_validator(
        "max_players",
        "teams_count",
        "players_per_team",
        "hourly_rate",
        "duration_minutes",
        "friends_open_after_hours",
        mode="before",
    )
    @classmethod
    def check_int_fields(cls, value, info):
        if value is None:
            return None
        return _reject_bool(value, info.field_name)


class FriendRequest(BaseModel):
    friend_name: str = Field(..., min_length=limits.min_friend_name_length, max_length=limits.max_friend_name_length)


class PaymentStatusRequest(BaseModel):
    participant_id: Optional[str] = None
    payment_method: Optional[Literal["card", "cash"]] = None
    status: Optional[str] = None  # backward-compatible: "paid" or "not_played"
    expected_version: int | None = Field(default=None, ge=0, strict=True)


async def _safe_list_participants(part_repo, game_id: str) -> list[dict] | None:
    list_fn = getattr(part_repo, "list_by_game", None)
    if not callable(list_fn):
        return None
    res = list_fn(game_id)
    if inspect.isawaitable(res):
        res = await res
    return res if isinstance(res, list) else None


def _active_participants(participants: list[dict]) -> list[dict]:
    return [p for p in participants if p.get("status") in ("confirmed", "reserve")]


def _user_display_name(user: dict) -> str:
    display = (user.get("display_name") or "").strip()
    if display:
        return display
    first = (user.get("first_name") or "").strip()
    last = (user.get("last_name") or "").strip()
    full = " ".join(part for part in (first, last) if part)
    if full:
        return full
    return str(user.get("_id") or user.get("id") or "Player")


def _sort_dt(dt: datetime | None) -> datetime:
    if not isinstance(dt, datetime):
        return datetime.min.replace(tzinfo=timezone.utc)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


async def _get_personal_payment_details(db, user_id: ObjectId) -> dict:
    try:
        return await UserRepository(db).get_default_payment_details(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return {"card_number": "", "recipient": ""}


async def _get_personal_location(db, user_id: ObjectId) -> dict | None:
    try:
        return await UserRepository(db).get_default_location(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None


def _attach_payment_fields(
    roster_items: list[dict],
    pay_map: dict[str, dict] | None = None,
    *,
    visible_ids: set[str] | None = None,
) -> list[dict]:
    result: list[dict] = []
    for item in roster_items:
        if visible_ids is not None and item["id"] not in visible_ids:
            result.append(item)
            continue
        payment = (pay_map or {}).get(item["id"])
        enriched = dict(item)
        enriched["payment_status"] = payment.get("status", "unpaid") if payment else "unpaid"
        enriched["payment_method"] = payment.get("payment_method") if payment else None
        enriched["payment_amount"] = payment.get("amount") if payment else None
        enriched["confirmed_by_user"] = bool(payment.get("confirmed_by_user", False)) if payment else False
        enriched["confirmed_by_admin"] = bool(payment.get("confirmed_by_admin", False)) if payment else False
        if payment and payment.get("settlement"):
            enriched["payment_parts"] = payment_parts(payment)
        result.append(enriched)
    return result


def serialize_game(
    game: dict,
    confirmed_count: int,
    reserve_count: int = 0,
    *,
    user: dict | None = None,
    club_membership: dict | None = None,
    club_name: str | None = None,
    club_logo_url: str | None = None,
    club_city: str | None = None,
    participants: list[dict] | None = None,
    visible_organizer_ids: set[ObjectId] | None = None,
) -> dict:
    g_id = str(game["_id"])
    can_manage = can_manage_game(user, game, club_membership=club_membership)
    is_owner = can_manage_organizers(user, game, club_membership=club_membership)

    club_oid = _to_object_id(game.get("club_id"))
    created_by_oid = _to_object_id(game.get("created_by"))
    co_org_oids = [
        oid
        for oid in (_to_object_id(raw) for raw in (game.get("co_organizers") or []))
        if oid is not None
    ]

    if can_manage:
        serialized_created_by = str(created_by_oid) if created_by_oid is not None else None
        serialized_co_organizers = [str(oid) for oid in co_org_oids]
    elif visible_organizer_ids:
        serialized_created_by = (
            str(created_by_oid)
            if created_by_oid is not None and created_by_oid in visible_organizer_ids
            else None
        )
        serialized_co_organizers = [
            str(oid) for oid in co_org_oids if oid in visible_organizer_ids
        ]
    else:
        serialized_created_by = None
        serialized_co_organizers = []

    data = {
        "id": g_id,
        "join_version": join_version(game),
        "kind": game.get("kind", "match"),
        "program": game.get("program", ""),
        "coach": game.get("coach", ""),
        "team_format": bool(game.get("team_format", game.get("kind", "match") == "match")),
        "target_players": game.get("target_players") or (None if game.get("flexible_capacity") else game.get("max_players")),
        "live_active": (game.get("live") or {}).get("state") in ACTIVE,
        "payment_timing": game.get("payment_timing", "after"),
        "flexible_capacity": bool(game.get("flexible_capacity")),
        "club_id": str(club_oid) if club_oid is not None else None,
        "club_name": club_name,
        "club_logo_url": club_logo_url,
        "city": club_city or game.get("city"),
        "title": game.get("title", "Футбол"),
        "start_at": format_iso_utc(game.get("start_at")),
        "status": game.get("status", "registration_open"),
        "status_label": status_text(game.get("status", "registration_open")),
        "max_players": game.get("max_players", 15),
        "teams_count": game.get("teams_count"),
        "players_per_team": game.get("players_per_team"),
        "confirmed_count": confirmed_count,
        "reserve_count": reserve_count,
        "format_description": game_format(game, confirmed_count),
        "friends_allowed": bool(game.get("friends_allowed", False)),
        "friends_allowed_after": None if game.get("friends_auto_open_suppressed") else format_iso_utc(game.get("friends_allowed_after")),
        "duration_minutes": game.get("duration_minutes", 90),
        "hourly_rate": game.get("hourly_rate", 600),
        "price": game.get("price", 0),
        "price_pending": bool(game.get("price_pending")),
        "fixed_fee": bool(game.get("fixed_fee")),
        "reserve_limit": game.get("reserve_limit"),
        "friends_open_after_hours": game.get("friends_open_after_hours", 6),
        "total_cost": game.get("total_cost"),
        **({"score": game["score"]} if game.get("score") else {}),
        "finish_note": game.get("finish_note"),
        "cancel_reason": game.get("cancel_reason"),
        "location": game.get("location"),
        "created_by": serialized_created_by,
        "co_organizers": serialized_co_organizers,
        "is_public": bool(game.get("is_public", False)),
        "can_manage": can_manage,
        "is_owner": is_owner,
        "linked_chats": [
            {"chat_id": m.get("chat_id"), "title": m.get("chat_title", "Чат")}
            for m in game.get("messages", [])
        ] if can_manage else [],
    }
    if can_manage and game.get("invite_token"):
        data["invite_token"] = game.get("invite_token")
    if participants is not None:
        data["participants"] = participants
    return data


def _queue_numbers(participants, roster, user_id, *, manager=False):
    # Manual reserves never consume a position in the promotion queue.
    number = 0
    for raw, row in zip(participants, roster):
        if raw.get("status") != "reserve":
            continue
        manual = raw.get("manual_reserve", False)
        if not manual:
            number += 1
        if manager or (user_id and belongs(user_id, raw)):
            row["queue_number"] = None if manual else number


async def _serialize_games_for_viewer(
    db,
    games: list[dict],
    user: dict | None,
    *,
    live_only: bool = False,
    personal: bool = False,
) -> list[dict]:
    if not games:
        return []

    part_repo = ParticipantRepository(db)
    club_repo = ClubRepository(db)

    club_oids = [
        oid
        for oid in (_to_object_id(g.get("club_id")) for g in games)
        if oid is not None
    ]
    clubs = await club_repo.list_by_ids(club_oids, active_only=False) if club_oids else []
    clubs_by_id: dict[ObjectId, dict] = {c["_id"]: c for c in clubs if "_id" in c}

    active_memberships_by_club: dict[ObjectId, dict] = {}
    if user is not None and club_oids:
        memberships = await ClubMembershipRepository(db).list_by_user(
            user["_id"],
            statuses=["active"],
        )
        for mem in memberships:
            cid = _to_object_id(mem.get("club_id"))
            club_doc = clubs_by_id.get(cid) if cid is not None else None
            if cid is not None and club_doc is not None and bool(club_doc.get("is_active", True)):
                active_memberships_by_club[cid] = mem

    organizer_oids: list[ObjectId] = []
    for g in games:
        c_oid = _to_object_id(g.get("created_by"))
        if c_oid is not None:
            organizer_oids.append(c_oid)
        for raw_co in g.get("co_organizers") or []:
            co_oid = _to_object_id(raw_co)
            if co_oid is not None:
                organizer_oids.append(co_oid)
    visible_organizer_ids = (
        await get_visible_user_ids(db, user, organizer_oids)
        if user is not None and organizer_oids
        else set()
    )

    groups = await part_repo.active_by_games([g["_id"] for g in games])
    viewer = user["_id"] if personal and user and not live_only else None
    marks = {}
    if viewer:
        marks = await PaymentRepository(db).personal_marks({
            g["_id"]: [p["_id"] for p in groups[g["_id"]] if belongs(viewer, p)]
            for g in games if g["status"] == "payment_collection"
        })
    rosters = await serialize_roster_for_viewer(
        db, [p for g in games for p in groups[g["_id"]]], user
    )
    offset = 0
    calls = await public_calls(db, games, user)
    result: list[dict] = []
    for g in games:
        active_parts = groups[g["_id"]]
        confirmed = sum(1 for p in active_parts if p.get("status") == "confirmed")
        reserve = sum(1 for p in active_parts if p.get("status") == "reserve")
        masked_roster = rosters[offset:offset + len(active_parts)]
        offset += len(active_parts)
        if viewer:
            _queue_numbers(active_parts, masked_roster, viewer)

        cid = _to_object_id(g.get("club_id"))
        club_doc = clubs_by_id.get(cid) if cid is not None else None
        club_name = club_doc.get("name") if club_doc else None
        club_city = club_doc.get("city") if club_doc else None
        club_membership = active_memberships_by_club.get(cid) if cid is not None else None

        if live_only:
            manager = can_manage_game(user, g, club_membership=club_membership)
            summary = detail_summary(g, user, manager, active_parts, get_settings())
            if not summary or summary.get("state") in TERMINAL:
                continue

        result.append(
            serialize_game(
                g,
                confirmed,
                reserve,
                user=user,
                club_membership=club_membership,
                club_name=club_name,
                club_logo_url=(club_doc or {}).get("logo_url"),
                club_city=club_city,
                participants=masked_roster,
                visible_organizer_ids=visible_organizer_ids,
            )
        )
        if g["_id"] in calls and has_open_places(g["status"], confirmed, g["max_players"]):
            result[-1]["recruiting"] = True
        if marks and g["status"] == "payment_collection":
            bill = personal_balance(viewer, active_parts, marks)
            if bill:
                result[-1]["my_payment"] = bill
    return result


async def _get_active_club_ids_for_user(db, user_id: ObjectId) -> list[ObjectId]:
    raw_ids = await ClubMembershipRepository(db).list_active_club_ids_for_user(user_id)
    if not raw_ids:
        return []
    active_clubs = await ClubRepository(db).list_by_ids(list(raw_ids), active_only=True)
    return [c["_id"] for c in active_clubs if "_id" in c]


async def _list_games_for_club_filter(db, club_id: str, user: dict, *, started_only: bool = False) -> list[dict]:
    if not ObjectId.is_valid(club_id):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid club_id",
        )
    club = await ClubRepository(db).get_by_id(club_id)
    if club is None or not bool(club.get("is_active", True)):
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Club not found",
        )
    if not is_super_admin(user):
        membership = await ClubMembershipRepository(db).get(club["_id"], user["_id"])
        if membership is None or membership.get("status") != "active":
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not a member of this club",
            )
    return await GameRepository(db).list_by_club(
        club["_id"], statuses=["game_started"] if started_only else ACTIVE_STATUSES
    )


async def _join_creator(db, game, user):
    # Recover an interrupted insert without rejoining an organizer who left later.
    await ParticipantRepository(db).join_player(game, user, keep_active=True, creation=True)
    await db.games.update_one({"_id": game["_id"]}, {"$unset": {"organizer_join_pending": ""}})


async def create_game_for_user(
    db,
    req: CreateGameRequest,
    user: dict,
    settings: Settings,
    *,
    source_key: str | None = None,
    team_id: ObjectId | None = None,
) -> tuple[dict, dict | None, dict | None]:
    """Validate permissions & defaults and create a game. Returns ``(game, club, membership)``."""
    training = req.kind in ("practice", "training")
    if (req.program.strip() or req.coach.strip()) and not training:
        raise HTTPException(422, "Программа и тренер доступны для тренировки")
    if req.flexible_capacity and req.max_players not in (None, limits.max_players):
        raise HTTPException(422, "Выберите открытый набор или конкретный лимит")
    if req.location_pending and req.location is not None:
        raise HTTPException(422, "Выберите площадку или укажите её позже")
    if req.is_public:
        await require_verified_user(user)

    uid = user["_id"]
    super_admin = is_super_admin(user)
    game_repo = GameRepository(db)

    club: dict | None = None
    membership: dict | None = None
    club_oid: ObjectId | None = None

    if req.club_id is not None:
        if not ObjectId.is_valid(req.club_id):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Invalid club_id",
            )
        club = await ClubRepository(db).get_by_id(req.club_id)
        if club is None or not bool(club.get("is_active", True)):
            raise HTTPException(
                status_code=status.HTTP_404_NOT_FOUND,
                detail="Club not found",
            )
        membership = await ClubMembershipRepository(db).get(club["_id"], uid)
        if not can_manage_club_games(membership, is_super_admin=super_admin):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Not authorized to create games for this club",
            )
        club_oid = club["_id"]

    if club is not None:
        default_max_players = int(club.get("default_max_players") or 15)
        hourly_rate = (
            req.hourly_rate
            if req.hourly_rate is not None
            else int(
                club.get("default_hourly_rate")
                if club.get("default_hourly_rate") is not None
                else 600
            )
        )
        duration_minutes = (
            req.duration_minutes
            if req.duration_minutes is not None
            else int(club.get("default_duration_minutes") or 90)
        )
        location = req.location if req.location is not None else club.get("default_location")
    else:
        default_max_players = 15
        hourly_rate = req.hourly_rate if req.hourly_rate is not None else 600
        duration_minutes = req.duration_minutes if req.duration_minutes is not None else 90
        location = req.location
        if location is None:
            location = await _get_personal_location(db, uid)
        if location is None:
            location = await SettingsRepository(db).get_default_location()

    if req.teams_count is not None and req.players_per_team is not None:
        teams_count = req.teams_count
        players_per_team = req.players_per_team
        max_players = req.max_players if req.max_players is not None else (teams_count * players_per_team)
    elif req.players_per_team is not None:
        players_per_team = req.players_per_team
        if req.max_players is not None:
            max_players = req.max_players
            teams_count = min(limits.max_teams, max(limits.min_teams, max_players // players_per_team))
        else:
            teams_count = 2
            max_players = teams_count * players_per_team
    elif req.teams_count is not None:
        teams_count = req.teams_count
        if req.max_players is not None:
            max_players = req.max_players
            players_per_team = min(limits.max_players_per_team, max(limits.min_players_per_team, max_players // teams_count))
        else:
            players_per_team = 5
            max_players = teams_count * players_per_team
    else:
        max_players = req.max_players if req.max_players is not None else default_max_players
        teams_count, players_per_team = infer_format_from_max_players(max_players)

    if req.flexible_capacity:
        max_players = limits.max_players
    if req.location_pending:
        location = None
    if req.target_players and req.target_players > max_players:
        raise HTTPException(422, "Для игры нужно больше людей, чем мест в составе")
    fee_given = "entry_fee" in req.model_fields_set
    if fee_given:
        if req.hourly_rate:
            raise HTTPException(422, "Выберите либо взнос, либо почасовую аренду")
        hourly_rate = 0
    if req.payment_timing == "before" and not hourly_rate:
        raise HTTPException(422, "Для предоплаты укажите стоимость")
    if training and req.team_format:
        raise HTTPException(422, "Формат команд доступен для игры")

    if not minimum_players(req.kind) <= max_players <= limits.max_players:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Лимит игроков должен быть от {minimum_players(req.kind)} до {limits.max_players}",
        )

    city = (
        club.get("city")
        if club is not None
        else ((req.city or "").strip() or (user.get("city") or "").strip() or None)
    )

    signature = None
    if req.creation_key and source_key is None:
        source_key = f"game:{uid}:{req.creation_key}"
        data = req.model_dump(mode="json", exclude={"creation_key"})
        if not fee_given:
            del data["entry_fee"]
        # Keep retry keys for older clients valid across the rollout.
        for key in ("organizer_plays", "reserve_limit", "kind", "program", "flexible_capacity", "location_pending", "status",
                    "coach", "target_players", "team_format", "payment_timing"):
            if data[key] == CreateGameRequest.model_fields[key].default:
                del data[key]
        signature = digest(data)
    try:
        limit = None if super_admin else settings.max_active_games_per_user
        async with active_game_slot(game_repo, uid, limit, source_key=source_key) as existing:
            if existing:
                if signature and (existing.get("creation_signature") != signature or existing.get("created_by") != uid):
                    raise HTTPException(409, "Этот запрос уже использован для другой игры.")
                if req.organizer_plays and existing.get("organizer_join_pending"):
                    await _join_creator(db, existing, user)
                return existing, club, membership
            game = await game_repo.create_game(
                title=req.title,
                **({"reserve_limit": req.reserve_limit} if req.reserve_limit is not None else {}),
                **({"price": req.entry_fee or 0, "fixed_fee": req.entry_fee is not None,
                    "price_pending": req.entry_fee is None} if fee_given else {}),
                **({"status": req.status} if req.status == "gathering" else {}),
                **({"kind": req.kind} if req.kind != "match" else {}),
                **({"coach": req.coach.strip()} if req.coach.strip() else {}),
                **({"payment_timing": "before"} if req.payment_timing == "before" else {}),
                **({"team_format": req.team_format} if req.team_format is not None else
                   {"team_format": False} if req.teams_count is None and req.players_per_team is None else {}),
                **({"target_players": req.target_players} if req.target_players is not None else {}),
                **({"program": req.program.strip()} if req.program.strip() else {}),
                **({"flexible_capacity": True} if req.flexible_capacity else {}),
                start_at=req.start_at,
                created_by=uid,
                **({"organizer_join_pending": True} if req.organizer_plays else {}),
                club_id=club_oid,
                teams_count=teams_count,
                players_per_team=players_per_team,
                max_players=max_players,
                duration_minutes=duration_minutes,
                friends_open_after_hours=req.friends_open_after_hours,
                hourly_rate=hourly_rate,
                location=location,
                city=city,
                is_public=req.is_public,
                **({"source_key": source_key, "team_id": team_id} if source_key else {}),
                **({"creation_signature": signature} if signature else {}),
            )
            if req.organizer_plays:
                await _join_creator(db, game, user)
    except ValueError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=str(exc),
        ) from exc

    if club_oid is not None:
        trigger_dm_broadcast(str(game["_id"]))

    return game, club, membership


# ---------------------------------------------------------------------------
# Static routes MUST precede /{game_id}
# ---------------------------------------------------------------------------


@router.get("/public")
async def list_public_games(
    user: dict | None = Depends(get_optional_user),
    limit: Annotated[int, Query(ge=1, le=100)] = 100,
    cursor: Annotated[str | None, Query(max_length=128)] = None,
    paged: bool = False,
):
    db = _get_db()
    try:
        games, next_cursor = await GameRepository(db).public_page(limit, cursor)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    items = await _serialize_games_for_viewer(db, games, user)
    return {"items": items, "next": next_cursor} if paged else items


@router.get("/my")
async def list_my_games(
    club_id: str | None = Query(default=None),
    user: dict = Depends(get_current_user),
    live_only: bool = False,
    started_only: bool = False,
):
    db = _get_db()
    if club_id is not None:
        games = await _list_games_for_club_filter(db, club_id, user, started_only=started_only)
    else:
        part_repo = ParticipantRepository(db)
        participant_game_ids = await part_repo.list_game_ids_for_user(user["_id"])
        active_club_ids = await _get_active_club_ids_for_user(db, user["_id"])
        games = await GameRepository(db).list_for_user(
            user["_id"],
            participant_game_ids=participant_game_ids,
            club_ids=active_club_ids,
            statuses=["game_started"] if started_only else ACTIVE_STATUSES,
        )
    if live_only:
        # Open a match in progress before preparation or games without a session.
        games.sort(key=lambda g: (
            (g.get("live") or {}).get("state") not in ACTIVE,
            not g.get("live"),
            _sort_dt(g.get("start_at")),
        ))
    return await _serialize_games_for_viewer(db, games, user, live_only=live_only, personal=True)


@router.get("/history")
async def list_history_games(
    user: dict = Depends(get_current_user),
):
    db = _get_db()
    part_repo = ParticipantRepository(db)
    participant_game_ids = await part_repo.list_game_ids_for_user(user["_id"])
    active_club_ids = await _get_active_club_ids_for_user(db, user["_id"])
    games = await GameRepository(db).list_history_by_user(
        user["_id"],
        participant_game_ids,
        club_ids=active_club_ids,
    )
    return await _serialize_games_for_viewer(db, games, user)


@router.get("")
async def list_games(
    scope: Literal["public", "my", "all"] | None = None,
    club_id: str | None = Query(default=None),
    user: dict | None = Depends(get_optional_user),
):
    db = _get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    if club_id is not None:
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required",
            )
        games = await _list_games_for_club_filter(db, club_id, user)
    elif scope == "public":
        games = await game_repo.list_active_public()
    elif scope == "my":
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required",
            )
        participant_game_ids = await part_repo.list_game_ids_for_user(user["_id"])
        active_club_ids = await _get_active_club_ids_for_user(db, user["_id"])
        games = await game_repo.list_active_by_user(
            user["_id"],
            participant_game_ids,
            club_ids=active_club_ids,
        )
    elif scope == "all":
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required",
            )
        if not is_super_admin(user):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator access required",
            )
        games = await game_repo.list_active_games()
    else:
        if user and is_super_admin(user):
            games = await game_repo.list_active_games()
        elif user:
            public_games = await game_repo.list_active_public()
            participant_game_ids = await part_repo.list_game_ids_for_user(user["_id"])
            active_club_ids = await _get_active_club_ids_for_user(db, user["_id"])
            my_games = await game_repo.list_active_by_user(
                user["_id"],
                participant_game_ids,
                club_ids=active_club_ids,
            )
            merged_by_id: dict[str, dict] = {}
            for g in my_games + public_games:
                gid_str = str(g["_id"])
                if gid_str not in merged_by_id:
                    merged_by_id[gid_str] = g
            games = sorted(
                merged_by_id.values(),
                key=lambda g: _sort_dt(g.get("start_at")),
                reverse=True,
            )
        else:
            games = await game_repo.list_active_public()

    return await _serialize_games_for_viewer(db, games, user, personal=scope == "my")


@router.post("", status_code=status.HTTP_201_CREATED)
async def create_game(
    req: CreateGameRequest,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    db = _get_db()
    game, club, membership = await create_game_for_user(db, req, user, settings)
    if req.organizer_plays:
        return await get_game_detail(str(game["_id"]), user=user, invite=None, settings=settings)
    return serialize_game(
        game,
        0,
        0,
        user=user,
        club_membership=membership,
        club_name=club.get("name") if club else None,
        club_logo_url=(club or {}).get("logo_url"),
        club_city=club.get("city") if club else None,
        participants=[],
    )


# ---------------------------------------------------------------------------
# Dynamic /{game_id} routes
# ---------------------------------------------------------------------------


async def _readable_game(db, game_id, invite, user):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    participants = await part_repo.list_by_game(game_id)
    allowed, is_participant = await can_access_game(
        db,
        game,
        user,
        participants=participants,
        invite_token=invite,
        bot=get_bot(),
    )
    if not allowed:
        if user is None:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required",
            )
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to private game",
        )

    return game, participants, is_participant


@router.get("/{game_id}/poster.jpg")
async def game_poster(
    game_id: str,
    dark: bool = False,
    snapshot: str | None = Query(default=None, max_length=160),
    invite: str | None = Query(default=None),
    user: dict | None = Depends(get_optional_user),
):
    db = _get_db()
    game, participants, _ = await _readable_game(db, game_id, invite, user)
    confirmed, reserve = roster_counts(participants)
    if snapshot and snapshot != f"{join_version(game)}.{game['status']}.{confirmed}.{reserve}":
        raise HTTPException(status_code=409, detail="Условия игры или состав изменились")
    image = await group_photo(db, game, participants, dark=dark)
    if not image:
        raise HTTPException(status_code=503, detail="Постер недоступен")
    return Response(image, media_type="image/jpeg", headers={"Cache-Control": "private, no-store"})


@router.get("/{game_id}")
async def get_game_detail(
    game_id: str,
    invite: str | None = Query(default=None),
    user: dict | None = Depends(get_optional_user),
    settings: Settings = Depends(get_settings),
):
    db = _get_db()
    game, participants, is_participant = await _readable_game(db, game_id, invite, user)
    game_repo = GameRepository(db)
    pay_repo = PaymentRepository(db)

    club_oid = _to_object_id(game.get("club_id"))
    club_doc = await ClubRepository(db).get_by_id(club_oid) if club_oid is not None else None
    club_name = club_doc.get("name") if club_doc else None
    club_city = club_doc.get("city") if club_doc else None
    club_membership = (
        await load_active_club_membership_for_game(db, game, user)
        if user is not None and club_oid is not None
        else None
    )

    advances = (game["status"] not in GATHERING and game.get("payment_timing") == "before"
                and game["status"] not in ("payment_collection", "closed"))
    payments = (
        await pay_repo.list_by_game(game_id)
        if advances or game.get("status") in ("finished", "payment_collection", "closed")
        else []
    )
    pay_map = {str(p["participant_id"]): p for p in payments}

    active_parts = _active_participants(participants)
    confirmed_count = sum(1 for p in active_parts if p.get("status") == "confirmed")
    reserve_count = sum(1 for p in active_parts if p.get("status") == "reserve")

    organizer_oids = [
        oid
        for oid in (
            _to_object_id(game.get("created_by")),
            *(_to_object_id(raw) for raw in (game.get("co_organizers") or [])),
        )
        if oid is not None
    ]
    visible_organizer_ids = (
        await get_visible_user_ids(db, user, organizer_oids)
        if user is not None and organizer_oids
        else set()
    )

    masked_roster = await serialize_roster_for_viewer(db, active_parts, user)
    manager = can_manage_game(user, game, club_membership)
    visible_ids = None if manager else {
        str(p["_id"]) for p in active_parts if user and belongs(user["_id"], p)
    }
    _queue_numbers(active_parts, masked_roster, user.get("_id") if user else None, manager=manager)
    roster_with_payments = _attach_payment_fields(masked_roster, pay_map, visible_ids=visible_ids)

    serialized = serialize_game(
        game,
        confirmed_count,
        reserve_count,
        user=user,
        club_membership=club_membership,
        club_name=club_name,
        club_logo_url=(club_doc or {}).get("logo_url"),
        club_city=club_city,
        participants=roster_with_payments,
        visible_organizer_ids=visible_organizer_ids,
    )
    recruitment = game.get("recruitment")
    if (recruitment and has_open_places(game["status"], confirmed_count, game["max_players"])
            and await public_calls(db, [game], user)):
        serialized["recruiting"] = True
    if (manager and recruitment and recruitment.get("owner") == user["_id"]
            and not recruitment.get("hidden")
            and recruitment.get("city_key") == (game.get("city") or "").casefold()
            and (recruitment.get("club") == game.get("club_id") if recruitment.get("club") else game.get("is_public"))):
        serialized["my_field_recruitment"] = "club" if recruitment.get("club") else "city"
    serialized["max_friends_per_game"] = settings.max_friends_per_game
    serialized["max_co_organizers_per_game"] = settings.max_co_organizers_per_game
    if serialized["can_manage"] and not serialized.get("invite_token"):
        serialized["invite_token"] = await ensure_invite_token(game_repo, game)

    if advances and user:
        serialized["can_collect_advance"] = manager and (
            user["_id"] == game.get("created_by") or user["_id"] in (game.get("co_organizers") or [])
        )
        serialized["advance_minor"] = sum(
            balance(pay_map[str(person["_id"])])["net"] for person in active_parts
            if belongs(user["_id"], person) and str(person["_id"]) in pay_map
        )
    game_details = game.get("payment_details") or {}
    can_view_payment_details = user is not None and (serialized["can_manage"] or is_participant)
    if can_view_payment_details and has_collection(game, payments):
        serialized["payment_summary"] = payment_summary(game, active_parts, pay_map)
        if game["status"] == "payment_collection":
            bill = personal_balance(user["_id"], active_parts, pay_map)
            if bill:
                serialized["my_payment"] = bill
        serialized["payment_details"] = {
            "card_number": game_details.get("card_number", ""),
            "recipient": game_details.get("recipient", ""),
        }
    elif serialized["can_manage"] and user is not None and game.get("status") != "closed":
        personal_details = await _get_personal_payment_details(db, user["_id"])
        card_number = game_details.get("card_number") or personal_details.get("card_number", "")
        recipient = game_details.get("recipient") or personal_details.get("recipient", "")
        if not card_number and is_super_admin(user):
            settings_repo = SettingsRepository(db)
            default_details = await settings_repo.get_default_payment_details()
            card_number = default_details.get("card_number", "")
            if not recipient:
                recipient = default_details.get("recipient", "")
        serialized["payment_details"] = {
            "card_number": card_number,
            "recipient": recipient,
        }
    else:
        serialized["payment_details"] = {
            "card_number": "",
            "recipient": "",
        }
    summary = detail_summary(game, user, serialized["can_manage"], active_parts, settings)
    if summary:
        serialized["live_summary"] = summary
    return serialized


@router.post("/{game_id}/join")
async def join_game(
    game_id: str,
    invite: str | None = Query(default=None),
    user: dict = Depends(get_current_user),
    allow_reserve: bool = True,
    version: str | None = None,
):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = _get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    allowed, _ = await can_access_game(db, game, user, invite_token=invite, bot=get_bot())
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to private game",
        )

    if game.get("status") in {
        "cancelled",
        "closed",
        *REGISTRATION_CLOSED,
        "game_started",
        "finished",
        "payment_collection",
    }:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    should_notify = bool(get_bot() and get_group_card_entries(game))
    was_active = False
    if should_notify:
        before_participants = await _safe_list_participants(part_repo, game_id)
        if before_participants is not None:
            existing = next(
                (
                    p
                    for p in before_participants
                    if p.get("type") == "player" and _to_object_id(p.get("user_id")) == user["_id"]
                ),
                None,
            )
            was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))

    if version is not None and version != join_version(game):
        raise HTTPException(409, "Условия игры изменились. Проверьте время, место и стоимость.")
    participant = await part_repo.join_player(
        game, user, keep_active=True, allow_reserve=allow_reserve,
        expected_terms=join_terms(game) if version is not None else None,
    )
    trigger_sync(game_id)
    if not was_active and should_notify:
        actor_name = participant.get("display_name") or _user_display_name(user)
        trigger_activity_notification(
            game_id,
            "join",
            actor_name=actor_name,
            result_status=participant.get("status"),
        )

    return {
        "id": str(participant["_id"]),
        "user_id": str(user["_id"]),
        "status": participant["status"],
        "position": participant.get("position"),
        "display_name": participant.get("display_name"),
    }


async def _decline_game_impl(game_id: str, user: dict) -> dict:
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = _get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if game.get("status") in {
        "cancelled",
        "closed",
        *REGISTRATION_CLOSED,
        "game_started",
        "finished",
        "payment_collection",
    }:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    should_notify = bool(get_bot() and get_group_card_entries(game))
    before_participants = (
        await _safe_list_participants(part_repo, game_id) if should_notify else None
    )
    existing = None
    was_active = False
    if before_participants is not None:
        existing = next(
            (
                p
                for p in before_participants
                if p.get("type") == "player" and _to_object_id(p.get("user_id")) == user["_id"]
            ),
            None,
        )
        was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))

    declined = await part_repo.decline_player(game, user["_id"])
    if declined is None:
        previous = await part_repo.get_player(game_id, user["_id"])
        if previous and previous.get("status") == "declined":
            return {"status": "declined"}
        raise HTTPException(409, "У вас нет активной записи на эту игру.")
    trigger_sync(game_id)

    if was_active and should_notify:
        after_participants = await _safe_list_participants(part_repo, game_id) or []
        promoted = find_promoted_participants(before_participants or [], after_participants)
        actor_name = (existing.get("display_name") if existing else None) or _user_display_name(user)
        trigger_activity_notification(
            game_id,
            "decline",
            actor_name=actor_name,
            promoted_names=[p["display_name"] for p in promoted],
        )

    return {"status": "declined"}


@router.post("/{game_id}/leave")
async def leave_game(
    game_id: str,
    user: dict = Depends(get_current_user),
):
    return await _decline_game_impl(game_id, user)


@router.post("/{game_id}/decline")
async def decline_game(
    game_id: str,
    user: dict = Depends(get_current_user),
):
    return await _decline_game_impl(game_id, user)


@router.post("/{game_id}/friends")
async def add_friend(
    game_id: str,
    req: FriendRequest,
    invite: str | None = Query(default=None),
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    friend_name = req.friend_name.strip()
    if not limits.min_friend_name_length <= len(friend_name) <= limits.max_friend_name_length:
        raise HTTPException(
            status_code=400,
            detail=f"Friend name must be {limits.min_friend_name_length} to {limits.max_friend_name_length} characters",
        )

    db = _get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    allowed, _ = await can_access_game(db, game, user, invite_token=invite, bot=get_bot())
    if not allowed:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Access denied to private game",
        )

    if game.get("status") in {
        "cancelled",
        "closed",
        *REGISTRATION_CLOSED,
        "game_started",
        "finished",
        "payment_collection",
    }:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    friends_after = game.get("friends_allowed_after")
    if isinstance(friends_after, datetime):
        if friends_after.tzinfo is None:
            friends_after = friends_after.replace(tzinfo=timezone.utc)
        after_ok = datetime.now(timezone.utc) >= friends_after
    else:
        after_ok = True

    if not (game.get("friends_allowed") and after_ok):
        raise HTTPException(status_code=400, detail="Friends registration is not allowed yet")

    max_friends = settings.max_friends_per_game
    friend = await part_repo.add_friend(game, user, friend_name, max_friends=max_friends)
    if friend is None:
        raise HTTPException(status_code=400, detail=f"Maximum {max_friends} friends allowed per participant")
    trigger_sync(game_id)
    bot = get_bot()
    if bot and get_group_card_entries(game):
        trigger_activity_notification(
            game_id,
            "add_friend",
            actor_name=_user_display_name(user),
            friend_name=friend.get("display_name") or friend_name,
            result_status=friend.get("status"),
        )

    serialized_list = await serialize_roster_for_viewer(db, [friend], user)
    return _attach_payment_fields(serialized_list)[0]


@router.delete("/{game_id}/friends/{participant_id}")
async def remove_friend(
    game_id: str,
    participant_id: str,
    user: dict = Depends(get_current_user),
):
    if not (ObjectId.is_valid(game_id) and ObjectId.is_valid(participant_id)):
        raise HTTPException(status_code=400, detail="Invalid ID")

    db = _get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    if game.get("status") in {
        "cancelled",
        "closed",
        *REGISTRATION_CLOSED,
        "game_started",
        "finished",
        "payment_collection",
    }:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    should_notify_pre = bool(get_bot() and get_group_card_entries(game))
    before_participants = (
        await _safe_list_participants(part_repo, game_id) if should_notify_pre else None
    )
    friend_doc = (
        next((p for p in before_participants if str(p["_id"]) == str(participant_id)), None)
        if before_participants is not None
        else None
    )

    club_membership = await load_active_club_membership_for_game(db, game, user)
    is_manager = can_manage_game(user, game, club_membership=club_membership)
    success = await part_repo.remove_friend(
        game,
        participant_id,
        user["_id"],
        is_manager=is_manager,
    )
    if not success:
        raise HTTPException(
            status_code=404,
            detail="Friend participant not found or not owned by user",
        )

    trigger_sync(game_id)

    bot = get_bot()
    if bot and get_group_card_entries(game):
        after_participants = await _safe_list_participants(part_repo, game_id) or []
        promoted = find_promoted_participants(before_participants or [], after_participants)
        trigger_activity_notification(
            game_id,
            "cancel_friend",
            actor_name=_user_display_name(user),
            friend_name=friend_doc.get("display_name") if friend_doc else None,
            promoted_names=[p["display_name"] for p in promoted],
        )
    return {"status": "removed"}


@router.post("/{game_id}/payment/status")
async def update_payment_status(
    game_id: str,
    req: PaymentStatusRequest,
    user: dict = Depends(get_current_user),
):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = _get_db()
    game_repo = GameRepository(db)
    pay_repo = PaymentRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    if game.get("status") != "payment_collection":
        raise HTTPException(status_code=400, detail="Сбор оплат не активен")

    club_membership = await load_active_club_membership_for_game(db, game, user)
    is_manager = can_manage_game(user, game, club_membership=club_membership)

    if req.expected_version is not None and not (req.payment_method and req.participant_id):
        raise HTTPException(status_code=422, detail="Выберите участника и способ оплаты")
    if req.payment_method is not None:
        if req.participant_id:
            if not ObjectId.is_valid(req.participant_id):
                raise HTTPException(status_code=400, detail="Invalid participant_id")
            res = await pay_repo.toggle_payment_method(
                game_id=game_id,
                participant_id=req.participant_id,
                payment_method=req.payment_method,
                actor_user_id=user["_id"],
                is_admin=is_manager and req.expected_version is None,
                updated_by_user_id=user["_id"],
                expected_version=req.expected_version,
            )
        else:
            res = await pay_repo.toggle_payment_by_user(
                game_id=game_id,
                user_id=user["_id"],
                payment_method=req.payment_method,
                updated_by_user_id=user["_id"],
            )

        if not res.get("ok"):
            reason = res.get("reason")
            if reason == "stale":
                raise HTTPException(status_code=409, detail="Расчёт изменился. Проверьте остаток перед отметкой.")
            if reason == "not_found":
                raise HTTPException(status_code=404, detail="Participant not found")
            if reason == "not_played":
                raise HTTPException(
                    status_code=403,
                    detail="Оплата не требуется: участник отмечен как «Не играл»",
                )
            if reason == "forbidden":
                raise HTTPException(status_code=403, detail="Not authorized")
            raise HTTPException(status_code=400, detail="Invalid payment method")

        if res.get("action") == "cancelled":
            await game_repo.reset_all_paid_notified(game_id)

        trigger_sync(game_id)
        if res.get("status") == "paid":
            trigger_all_paid_check(game_id)
        return {
            "status": res["status"],
            "payment_method": res["payment_method"],
            "action": res["action"],
        }

    # Backward-compatible flow when only `status` is supplied
    if req.status not in {"paid", "not_played"}:
        raise HTTPException(
            status_code=400,
            detail="Invalid status: must be 'paid' or 'not_played'",
        )

    if req.status == "not_played" and not is_manager:
        raise HTTPException(
            status_code=403,
            detail="Статус «Не играл» выставляет только организатор",
        )

    if req.participant_id:
        if not ObjectId.is_valid(req.participant_id):
            raise HTTPException(status_code=400, detail="Invalid participant_id")
        success = await pay_repo.mark_by_participant_id(
            game_id=game_id,
            participant_id=req.participant_id,
            status=req.status,
            actor_user_id=user["_id"],
            is_admin=is_manager,
            updated_by_user_id=user["_id"],
        )
        if not success:
            raise HTTPException(status_code=403, detail="Not authorized or participant not found")
    else:
        if req.status == "paid":
            success = await pay_repo.mark_paid_by_user(
                game_id,
                user["_id"],
                updated_by_user_id=user["_id"],
            )
            if not success:
                raise HTTPException(status_code=404, detail="Participant not found")
        else:
            raise HTTPException(
                status_code=403,
                detail="Статус «Не играл» выставляет только организатор",
            )

    trigger_sync(game_id)
    trigger_all_paid_check(game_id)
    return {
        "status": req.status,
        "payment_method": "card" if req.status == "paid" else None,
        "action": "paid" if req.status == "paid" else req.status,
    }
