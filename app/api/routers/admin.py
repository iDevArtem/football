import logging
from datetime import datetime, timedelta, timezone
from typing import Annotated, List, Literal, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from app.api.dependencies import (
    get_current_user,
    require_game_manager,
    require_game_owner,
    require_verified_user,
)
from app.services.game_registration import CONFIRMED_STATUSES, GATHERING, REGISTRATION_CLOSED, REGISTRATION_OPEN, minimum_players
from app.api.routers.games import (
    CreateGameRequest,
    _attach_payment_fields,
    _reject_bool,
    _to_object_id,
    _validate_future_datetime,
    create_game_for_user,
    infer_format_from_max_players,
    trigger_dm_broadcast,
)
from app.api.sync import trigger_all_paid_check, trigger_sync, watch_publication
from app.bot.bot_instance import get_bot
from app.config.limits import limits
from app.config.settings import Settings, get_settings
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.games import (
    EDITABLE_REGISTRATION_STATUSES, ActiveGameLimit, GameRepository, active_game_slot, start_change, _sanitize_location,
)
from app.repositories.participants import ParticipantRepository, roster_lock
from app.repositories.payments import PaymentRepository
from app.repositories.settings import SettingsRepository
from app.repositories.users import UserRepository
from app.services.chat_access import list_accessible_chats, verify_user_can_publish_to_chat
from app.services.live import LOCKED
from app.services.payment_collection import CollectionConflict, payment_roster, start_collection
from app.services.permissions import is_super_admin
from app.services.privacy import serialize_roster_for_viewer

# For patching in tests
from app.bot.cards import update_game_message  # noqa: F401

logger = logging.getLogger(__name__)
router = APIRouter(tags=["admin"])

get_db = _orig_get_db


def _get_db():
    if get_db is not _orig_get_db:
        return get_db()
    return _mongo_mod.get_db()


async def _get_personal_payment_details(db, user_id: ObjectId) -> dict:
    try:
        return await UserRepository(db).get_default_payment_details(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return {"card_number": "", "recipient": ""}


async def _set_personal_payment_details(
    db,
    user_id: ObjectId,
    card_number: str,
    recipient: str,
) -> None:
    try:
        await UserRepository(db).set_default_payment_details(user_id, card_number, recipient)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise


class EditGameRequest(BaseModel):
    location: dict | None = None
    entry_fee: int | None = Field(default=None, ge=0, le=limits.max_hourly_rate, strict=True)
    reserve_limit: int | None = Field(default=None, ge=0, le=limits.max_players, strict=True)
    payment_timing: Literal["before", "after"] | None = None
    expected_version: str | None = None
    target_players: int | None = Field(default=None, ge=1, le=limits.max_players, strict=True)
    team_format: bool | None = Field(default=None, strict=True)
    venue: str | None = Field(default=None, min_length=1, max_length=limits.max_location_title_length)
    title: Optional[str] = Field(default=None, min_length=1, max_length=limits.max_game_title_length)
    start_at: Optional[datetime] = None
    max_players: Optional[int] = Field(default=None, ge=1, le=limits.max_players)
    teams_count: Optional[int] = Field(default=None, ge=limits.min_teams, le=limits.max_teams)
    players_per_team: Optional[int] = Field(default=None, ge=limits.min_players_per_team, le=limits.max_players_per_team)
    hourly_rate: Optional[int] = Field(default=None, ge=limits.min_hourly_rate, le=limits.max_hourly_rate)
    duration_minutes: Optional[int] = Field(default=None, ge=limits.min_duration_minutes, le=limits.max_duration_minutes)
    friends_open_after_hours: Optional[int] = Field(default=None, ge=limits.min_friends_hours, le=limits.max_friends_hours)
    is_public: Optional[bool] = None
    city: Optional[str] = Field(default=None, max_length=limits.max_city_length)

    @field_validator("title")
    @classmethod
    def validate_title(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            raise ValueError("Game title cannot be empty")
        return cleaned

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, v: Optional[datetime]) -> Optional[datetime]:
        return _validate_future_datetime(v, "Нельзя перенести игру в прошлое")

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


class CancelGameRequest(BaseModel):
    reason: Optional[str] = Field(default="Игра отменена организатором", max_length=limits.max_cancel_reason_length)


Goals = Annotated[int, Field(ge=0, le=999, strict=True)]


class FinishGameRequest(BaseModel):
    score: tuple[Goals, Goals] | None = None
    finish_note: Optional[str] = Field(default=None, max_length=limits.max_finish_note_length)


class ToggleFriendsRequest(BaseModel):
    allowed: bool


class ToggleRegistrationRequest(BaseModel):
    closed: bool


class StartPaymentRequest(BaseModel):
    expected_roster: dict[str, Literal["confirmed", "reserve"]] | None = None
    expected_not_played_ids: list[str] | None = None
    hourly_rate: int | None = Field(default=None, ge=limits.min_hourly_rate, le=limits.max_hourly_rate, strict=True)
    duration_minutes: int = Field(default=90, ge=limits.min_payment_minutes, le=limits.max_payment_minutes)
    card_number: Optional[str] = Field(default=None, max_length=limits.max_card_length)
    card_recipient: Optional[str] = Field(default=None, max_length=limits.max_recipient_length)
    excluded_participant_ids: Optional[list[str]] = None


class AddGuestRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=limits.max_guest_name_length)
    status: Literal["confirmed", "reserve"] = "confirmed"


class AddPlayerRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    status: Literal["confirmed", "reserve"] = "confirmed"


class ParticipantStatusRequest(BaseModel):
    status: Optional[Literal["confirmed", "reserve", "removed"]] = None
    payment_status: Optional[Literal["paid", "not_played", "pending"]] = None
    payment_method: Optional[Literal["card", "cash"]] = None


class PublishGameRequest(BaseModel):
    chat_ids: List[int] = Field(..., min_length=1, max_length=limits.max_publish_chats)


class CoOrganizerRequest(BaseModel):
    user_id: str = Field(..., min_length=1)


class TransferOwnershipRequest(BaseModel):
    new_owner_user_id: str = Field(..., min_length=1)


def _serialize_guest_participant(guest: dict) -> dict:
    added_by_oid = _to_object_id(guest.get("added_by_user_id"))
    return {
        "id": str(guest["_id"]),
        "type": guest.get("type", "guest"),
        "user_id": None,
        "added_by_user_id": str(added_by_oid) if added_by_oid is not None else None,
        "display_name": guest.get("display_name", ""),
        "is_masked": False,
        "primary_position": None,
        "secondary_positions": [],
        "avatar_url": None,
        "status": guest.get("status", "confirmed"),
        "position": guest.get("position", 0),
        "payment_status": "unpaid",
        "payment_method": None,
        "payment_amount": None,
        "confirmed_by_user": False,
        "confirmed_by_admin": False,
    }


@router.post("/games")
async def create_game(
    req: CreateGameRequest,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    db = _get_db()
    game, club, _ = await create_game_for_user(db, req, user, settings)
    return {
        "id": str(game["_id"]),
        "status": "created",
        "club_id": str(club["_id"]) if club else None,
        "club_name": club.get("name") if club else None,
    }


@router.patch("/games/{game_id}")
async def edit_game(
    game_id: str,
    req: EditGameRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    user, game = auth
    current_status = game.get("status")
    if current_status in {"closed", "cancelled"}:
        raise HTTPException(status_code=400, detail=f"Cannot edit game in status {current_status}")
    if (
        req.max_players is not None
        or req.teams_count is not None
        or req.players_per_team is not None
    ) and current_status in {
        "game_started",
        "finished",
        "payment_collection",
    }:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot change format or max_players in status {current_status}",
        )
    if req.is_public is True and not bool(game.get("is_public", False)):
        await require_verified_user(user)

    db = _get_db()

    update_fields: dict = {}
    if req.expected_version:
        from app.services.game_registration import join_version
        if req.expected_version != join_version(game) or current_status not in EDITABLE_REGISTRATION_STATUSES:
            raise HTTPException(409, "Условия уже изменились. Откройте игру заново.")
    fields = req.model_fields_set
    if fields & {"entry_fee", "location", "reserve_limit", "payment_timing"} and current_status not in EDITABLE_REGISTRATION_STATUSES:
        raise HTTPException(409, "Условия доступны до старта игры")
    if "location" in fields:
        if req.venue is not None:
            raise HTTPException(422, "Укажите одну площадку")
        try:
            update_fields["location"] = _sanitize_location(req.location)
        except ValueError as exc:
            raise HTTPException(422, "Проверьте координаты площадки") from exc
    if "reserve_limit" in fields:
        update_fields["reserve_limit"] = req.reserve_limit
    if "entry_fee" in fields:
        if req.hourly_rate:
            raise HTTPException(422, "Выберите либо взнос, либо почасовую аренду")
        update_fields.update(price_pending=req.entry_fee is None, fixed_fee=req.entry_fee is not None,
                             price=req.entry_fee or 0, hourly_rate=0)
    elif req.hourly_rate is not None and current_status in EDITABLE_REGISTRATION_STATUSES:
        if game.get("fixed_fee"):
            update_fields.update(price=0, fixed_fee=False)
        if game.get("price_pending"):
            update_fields["price_pending"] = False
    if req.payment_timing is not None:
        update_fields["payment_timing"] = req.payment_timing
    if fields & {"entry_fee", "payment_timing", "hourly_rate"} and current_status in EDITABLE_REGISTRATION_STATUSES:
        timing = req.payment_timing or game.get("payment_timing", "after")
        if timing == "before" and not (update_fields.get("hourly_rate", req.hourly_rate if req.hourly_rate is not None else game.get("hourly_rate"))):
            raise HTTPException(422, "Для предоплаты укажите стоимость аренды")
        if game.get("payment_timing") == "before" and timing != "before" and await db.payments.find_one({"game_id": game["_id"]}):
            raise HTTPException(409, "Нельзя отключить предоплату после начала расчётов")
    minimum = minimum_players(game.get("kind"))
    if any(n is not None and n < minimum for n in (req.max_players, req.target_players)):
        raise HTTPException(422, "Для игры нужны хотя бы два игрока")
    if req.target_players is not None:
        if current_status not in EDITABLE_REGISTRATION_STATUSES or req.target_players > (req.max_players or game["max_players"]):
            raise HTTPException(422, "Проверьте минимум игроков и число мест")
        update_fields["target_players"] = req.target_players
    if req.team_format is not None:
        if current_status not in EDITABLE_REGISTRATION_STATUSES or game.get("kind") in ("training", "practice"):
            raise HTTPException(422, "Формат команд доступен до начала игры")
        update_fields["team_format"] = req.team_format
    if req.venue is not None:
        if current_status not in EDITABLE_REGISTRATION_STATUSES or not req.venue.strip():
            raise HTTPException(422, "Укажите площадку до начала игры")
        update_fields["location"] = {"title": req.venue.strip(), "address": ""}
    if req.title is not None:
        update_fields["title"] = req.title.strip()
    if req.start_at is not None:
        if current_status not in EDITABLE_REGISTRATION_STATUSES:
            raise HTTPException(409, "После старта матч нельзя переносить.")
        update_fields.update(start_change(game, req.start_at))
    if req.hourly_rate is not None:
        update_fields["hourly_rate"] = req.hourly_rate
    if req.duration_minutes is not None:
        update_fields["duration_minutes"] = req.duration_minutes
    if req.friends_open_after_hours is not None:
        created_at = game.get("created_at") or datetime.now(timezone.utc)
        if created_at.tzinfo is None:
            created_at = created_at.replace(tzinfo=timezone.utc)
        update_fields["friends_open_after_hours"] = req.friends_open_after_hours
        update_fields["friends_allowed_after"] = created_at + timedelta(
            hours=req.friends_open_after_hours
        )
        update_fields["friends_auto_open_suppressed"] = False
    format_changed = any(v is not None for v in (req.teams_count, req.players_per_team, req.max_players))
    if req.is_public is not None:
        update_fields["is_public"] = req.is_public
    if "city" in req.model_fields_set:
        update_fields["city"] = (
            req.city.strip() if isinstance(req.city, str) and req.city.strip() else None
        )

    if update_fields or format_changed:
        update_fields["updated_at"] = datetime.now(timezone.utc)
        if format_changed:
            teams, players = req.teams_count, req.players_per_team
            preserve_places = req.team_format is not None and req.max_players is None
            if teams is None and players is None:
                teams, players = infer_format_from_max_players(req.max_players)
            try:
                await GameRepository(db).update_format(
                    game_id, fields=update_fields, teams_count=teams,
                    **({"expected_version": req.expected_version} if req.expected_version else {}),
                    players_per_team=players, max_players=req.max_players, preserve_places=preserve_places,
                )
            except ValueError as exc:
                raise HTTPException(400, str(exc)) from exc
        else:
            query = {"_id": ObjectId(game_id)}
            if req.expected_version:
                query["updated_at"] = game.get("updated_at")
            if "target_players" in update_fields:
                query["max_players"] = game["max_players"]
            if update_fields.keys() & {"start_at", "location", "target_players", "team_format", "price_pending", "payment_timing", "reserve_limit"}:
                query.update(status={"$in": EDITABLE_REGISTRATION_STATUSES}, start_at=game["start_at"])
            async with roster_lock(game_id):
                result = await db.games.update_one(query, {"$set": update_fields})
            if not result.matched_count:
                raise HTTPException(409, "Игра изменилась. Проверьте расписание.")
        trigger_sync(game_id)

    return {"status": "updated"}


@router.post("/games/{game_id}/cancel")
async def cancel_game(
    game_id: str,
    req: CancelGameRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    if game.get("status") == "closed":
        raise HTTPException(status_code=400, detail="Cannot cancel a closed game")
    if game.get("status") == "payment_collection":
        raise HTTPException(409, "Нельзя отменить матч во время сбора оплат. Проверьте расчёты и закройте сбор.")

    db = _get_db()
    game_repo = GameRepository(db)

    if not await game_repo.cancel_game(game_id, reason=req.reason):
        raise HTTPException(status_code=409, detail="Статус игры изменился")
    trigger_sync(game_id)

    return {"status": "cancelled"}


@router.post("/games/{game_id}/friends/toggle")
async def toggle_friends(
    game_id: str,
    req: ToggleFriendsRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    current_status = game.get("status")
    allowed_statuses = REGISTRATION_OPEN if req.allowed else EDITABLE_REGISTRATION_STATUSES
    if current_status not in allowed_statuses:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot toggle friends in status {current_status}",
        )

    db = _get_db()
    game_repo = GameRepository(db)

    if req.allowed:
        await game_repo.open_friends(game_id)
    else:
        await game_repo.close_friends(game_id)

    trigger_sync(game_id)
    return {"friends_allowed": req.allowed}


@router.post("/games/{game_id}/registration/toggle")
async def toggle_registration(
    game_id: str,
    req: ToggleRegistrationRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    current_status = game.get("status")
    db = _get_db()
    game_repo = GameRepository(db)

    if req.closed:
        if current_status not in REGISTRATION_OPEN:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot close registration in status {current_status}",
            )
        ok = await game_repo.close_registration(game_id)
    else:
        if current_status not in REGISTRATION_CLOSED:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot open registration in status {current_status}",
            )
        confirmed_count = await ParticipantRepository(db).count_confirmed(game_id)
        ok = await game_repo.open_registration(game_id, confirmed_count=confirmed_count)

    if not ok:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot toggle registration in status {current_status}",
        )

    updated_game = await game_repo.get(game_id)
    if not updated_game:
        raise HTTPException(status_code=404, detail="Game not found")
    trigger_sync(game_id)
    return {"status": updated_game["status"]}


@router.post("/games/{game_id}/confirm")
async def confirm_game(
    game_id: str,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    new_status = await GameRepository(_get_db()).confirm_game(game_id)
    if not new_status:
        raise HTTPException(409, "Проверьте статус и время начала встречи.")
    trigger_sync(game_id)
    return {"status": new_status}


@router.post("/games/{game_id}/start")
async def start_game(
    game_id: str,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    current_status = game.get("status")
    if game.get("status") in GATHERING:
        raise HTTPException(409, "Сначала подтвердите встречу.")
    if current_status not in CONFIRMED_STATUSES:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot start game in status {current_status}",
        )

    db = _get_db()
    game_repo = GameRepository(db)

    if not await game_repo.set_status(
        game_id,
        "game_started",
        allowed_from=CONFIRMED_STATUSES,
    ):
        raise HTTPException(status_code=409, detail="Статус игры изменился")
    trigger_sync(game_id)

    return {"status": "game_started"}


@router.post("/games/{game_id}/finish")
async def finish_game_endpoint(
    game_id: str,
    req: FinishGameRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    if game.get("status") in GATHERING:
        raise HTTPException(409, "Сначала подтвердите встречу.")
    if game.get("status") in {"cancelled", "closed", "payment_collection"}:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot finish game in status {game.get('status')}",
        )

    db = _get_db()
    game_repo = GameRepository(db)

    if game.get("live", {}).get("state") in LOCKED:
        raise HTTPException(409, "Сначала подтвердите итог в LIVE.")
    if req.score is not None and game.get("kind") in ("training", "practice"):
        raise HTTPException(422, "Счёт доступен только для игры")
    score = {"score": list(req.score)} if req.score is not None else {}
    if not await game_repo.finish_game(game_id, finish_note=req.finish_note, **score):
        raise HTTPException(status_code=409, detail="Статус игры изменился")
    trigger_sync(game_id)

    return {"status": "finished", "finish_note": req.finish_note, **score}


@router.post("/games/{game_id}/close")
async def close_game_endpoint(
    game_id: str,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    if game.get("status") not in {"payment_collection", "finished"}:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot close game in status {game.get('status')}",
        )

    db = _get_db()
    game_repo = GameRepository(db)

    if not await game_repo.close_game(game_id):
        raise HTTPException(status_code=409, detail="Статус игры изменился")
    trigger_sync(game_id)

    return {"status": "closed"}


@router.post("/games/{game_id}/payment/start")
async def start_payment(
    game_id: str,
    req: StartPaymentRequest,
    user: dict = Depends(get_current_user),
):
    async with roster_lock(game_id):
        return await _start_payment_locked(game_id, req, user)


async def _start_payment_locked(game_id: str, req: StartPaymentRequest, user: dict):
    user, game = await require_game_manager(game_id, user)

    db = _get_db()
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)
    settings_repo = SettingsRepository(db)

    if game.get("status") != "finished":
        raise HTTPException(
            status_code=400,
            detail="Сбор оплат доступен только после завершения игры",
        )

    participants = await part_repo.list_by_game(game_id)
    try:
        roster = await payment_roster(
            db, game_id, participants, req.excluded_participant_ids,
            req.expected_roster, req.expected_not_played_ids, game.get("live"),
        )
    except CollectionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    uid = user["_id"]
    super_admin = is_super_admin(user)
    card_number = (req.card_number or "").strip()
    card_recipient = (req.card_recipient or "").strip()
    if not card_number:
        personal_details = await _get_personal_payment_details(db, uid)
        card_number = (personal_details.get("card_number") or "").strip()
        if not card_recipient:
            card_recipient = (personal_details.get("recipient") or "").strip()
        if not card_number and super_admin:
            default_details = await settings_repo.get_default_payment_details()
            card_number = (default_details.get("card_number") or "").strip()
            if not card_recipient:
                card_recipient = (default_details.get("recipient") or "").strip()
    try:
        calculation = await start_collection(
            db, game, roster, pay_repo,
            minutes=req.duration_minutes,
            hourly_rate=req.hourly_rate if req.hourly_rate is not None else game.get("hourly_rate", 600),
            card_number=card_number, recipient=card_recipient, actor_id=uid,
        )
    except CollectionConflict as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    trigger_sync(game_id)
    if (req.card_number or "").strip():
        await _set_personal_payment_details(db, uid, card_number, card_recipient)
        if super_admin:
            await settings_repo.set_default_payment_details(card_number, card_recipient)
    return calculation


async def _add_collection_participant(db, game: dict, participant: dict, user: dict) -> dict:
    if game.get("status") != "payment_collection":
        return {}
    game_id = str(game["_id"])
    pid = str(participant["_id"])
    query = {"game_id": game["_id"], "participant_id": participant["_id"]}
    existing = await db.payments.find_one(query)
    if existing and existing["status"] == "paid":
        trigger_all_paid_check(game_id)
        return {pid: existing}
    status = "pending" if participant.get("status") == "confirmed" else "not_played"
    await PaymentRepository(db).mark_by_participant_id(
        game_id=game_id, participant_id=pid, status=status,
        actor_user_id=user["_id"], is_admin=True, updated_by_user_id=user["_id"],
    )
    if status == "pending":
        await GameRepository(db).reset_all_paid_notified(game_id)
    return {pid: await db.payments.find_one(query)}


@router.post("/games/{game_id}/participants/guest")
async def add_guest_participant(
    game_id: str,
    req: AddGuestRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    user, game = auth
    if game.get("status") in {"closed", "cancelled"}:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot add guest in status {game.get('status')}",
        )

    if not req.display_name.strip():
        raise HTTPException(status_code=400, detail="Display name cannot be empty")

    db = _get_db()
    part_repo = ParticipantRepository(db)

    guest = await part_repo.add_guest(
        game=game,
        display_name=req.display_name,
        added_by_user_id=user["_id"],
        status=req.status or "confirmed",
    )

    payments = await _add_collection_participant(db, game, guest, user)
    trigger_sync(game_id)
    return _attach_payment_fields([_serialize_guest_participant(guest)], payments)[0]


@router.post("/games/{game_id}/participants")
async def add_player_participant(
    game_id: str,
    req: AddPlayerRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    user, game = auth
    if not ObjectId.is_valid(req.user_id):
        raise HTTPException(status_code=400, detail="Invalid user_id")
    if game.get("status") in {"closed", "cancelled"}:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot add participant in status {game.get('status')}",
        )

    db = _get_db()
    target_user = await UserRepository(db).get_by_id(req.user_id)
    if target_user is None or not bool(target_user.get("is_active", True)):
        raise HTTPException(status_code=404, detail="User not found")

    part_repo = ParticipantRepository(db)
    existing = await part_repo.get_player(game_id, target_user["_id"])
    if existing and existing.get("status") in {"confirmed", "reserve"}:
        raise HTTPException(status_code=409, detail="Игрок уже в составе")
    participant = await part_repo.admin_add_player(
        game,
        target_user,
        status=req.status,
    )

    payments = await _add_collection_participant(db, game, participant, user)
    trigger_sync(game_id)
    serialized = await serialize_roster_for_viewer(db, [participant], user)
    return _attach_payment_fields(serialized, payments)[0]


@router.delete("/games/{game_id}/participants/{participant_id}")
async def remove_participant(
    game_id: str,
    participant_id: str,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    if not ObjectId.is_valid(participant_id):
        raise HTTPException(status_code=400, detail="Invalid participant_id")
    if game.get("status") in {"closed", "cancelled"}:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot modify roster in status {game.get('status')}",
        )

    db = _get_db()
    part_repo = ParticipantRepository(db)
    removed = await part_repo.admin_remove_participant(game, participant_id)
    if not removed:
        raise HTTPException(status_code=404, detail="Participant not found")

    if game.get("status") == "payment_collection":
        trigger_all_paid_check(game_id)
    trigger_sync(game_id)
    return {"status": "removed"}


@router.patch("/games/{game_id}/participants/{participant_id}")
async def update_participant_status(
    game_id: str,
    participant_id: str,
    req: ParticipantStatusRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    user, game = auth
    if not ObjectId.is_valid(participant_id):
        raise HTTPException(status_code=400, detail="Invalid ID")

    if req.status == "removed" and req.payment_status:
        raise HTTPException(status_code=400, detail="Нельзя одновременно удалить участника и изменить оплату")
    if req.payment_status and game.get("status") not in {"finished", "payment_collection"}:
        raise HTTPException(status_code=400, detail="В этом статусе нельзя менять отметки оплаты")
    if req.status and game.get("status") in {"closed", "cancelled"}:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot modify roster in status {game.get('status')}",
        )

    db = _get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)

    part = await part_repo.get(participant_id)
    if not part or str(part.get("game_id")) != game_id:
        raise HTTPException(status_code=404, detail="Participant not found")

    if req.status:
        if req.status == "confirmed":
            changed = await part_repo.move_to_confirmed(game_id, participant_id)
        elif req.status == "reserve":
            changed = await part_repo.move_to_reserve(game_id, participant_id)
        else:
            changed = await part_repo.admin_remove_participant(game, participant_id)
        if not changed:
            raise HTTPException(status_code=409, detail="Участник уже выбыл из состава")

    if req.payment_status:
        mark_kwargs = {
            "game_id": game_id,
            "participant_id": participant_id,
            "status": req.payment_status,
            "actor_user_id": user["_id"],
            "is_admin": True,
            "updated_by_user_id": user["_id"],
        }
        if req.payment_method is not None:
            mark_kwargs["payment_method"] = req.payment_method
        ok = await pay_repo.mark_by_participant_id(**mark_kwargs)
        if not ok:
            raise HTTPException(status_code=400, detail="Failed to update payment status")
        if req.payment_status == "pending":
            await game_repo.reset_all_paid_notified(game_id)
        elif req.payment_status in {"paid", "not_played"}:
            trigger_all_paid_check(game_id)
    elif req.status == "removed" and game.get("status") == "payment_collection":
        trigger_all_paid_check(game_id)

    trigger_sync(game_id)
    return {"status": "updated"}


@router.get("/chats")
async def list_chats(user: dict = Depends(get_current_user)):
    db = _get_db()
    bot = get_bot()
    chats = await list_accessible_chats(bot, db, user)
    return [
        {
            "chat_id": c["chat_id"],
            "title": c["title"],
            "type": c.get("type", "group"),
            "club_id": str(c["club_id"]) if c.get("club_id") is not None else None,
        }
        for c in chats
    ]


@router.post("/games/{game_id}/publish")
async def publish_game(
    game_id: str,
    req: PublishGameRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    user, game = auth
    if game.get("status") == "cancelled":
        raise HTTPException(status_code=400, detail="Cannot publish a cancelled game")

    bot = get_bot()
    if not bot:
        raise HTTPException(status_code=503, detail="Telegram bot is not connected")

    unique_chat_ids = list(dict.fromkeys(req.chat_ids))
    db = _get_db()
    for chat_id in unique_chat_ids:
        allowed = await verify_user_can_publish_to_chat(bot, db, user, chat_id)
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Not authorized to publish to chat {chat_id}",
            )

    # Telegram membership checks can outlive the initial game and role snapshot.
    sync_if_changed = watch_publication(game_id, bot, db)
    _, game = await require_game_manager(game_id, user)
    if game.get("status") == "cancelled":
        raise HTTPException(status_code=400, detail="Cannot publish a cancelled game")

    game_repo = GameRepository(db)

    from app.bot.publication import link_group_card
    from app.bot.cards import get_game_link_preview_options
    from app.bot.keyboards import game_keyboard
    from app.services.rich_message import send_game_message
    from app.services.game_photo import group_photo

    participants = await ParticipantRepository(db).list_by_game(game_id)
    payments = (
        await PaymentRepository(db).list_by_game(game_id)
        if game.get("status") in ("payment_collection", "closed")
        else []
    )

    keyboard = game_keyboard(
        game_id,
        game.get("friends_allowed", False),
        game.get("status"),
        game=game, location=game.get("location"),
        participants=participants,
    )
    link_preview = get_game_link_preview_options(game)

    linked_ids = {card["chat_id"] for card in game.get("messages", [])}
    photo = await group_photo(db, game, participants)
    published_chat_ids: list[int] = []
    failed_chat_ids: list[int] = []
    for chat_id in unique_chat_ids:
        try:
            sent = await send_game_message(
                bot,
                chat_id,
                game,
                participants,
                payments=payments,
                reply_markup=keyboard,
                link_preview_options=link_preview,
                photo=photo,
            )
            chat_doc = await db.chats.find_one({"chat_id": chat_id})
            chat_title = chat_doc.get("title", f"Чат {chat_id}") if chat_doc else f"Чат {chat_id}"
            repost = chat_id in linked_ids
            await link_group_card(bot, game_repo, game, chat_id, sent.message_id, chat_title, repost=repost,
                                  photo=bool(getattr(sent, "photo", None)))
            published_chat_ids.append(chat_id)
        except Exception as exc:
            logger.warning("Failed to publish game %s to chat %s: %s", game_id, chat_id, exc)
            failed_chat_ids.append(chat_id)

    if published_chat_ids:
        sync_if_changed()
    if not published_chat_ids and failed_chat_ids:
        raise HTTPException(status_code=502, detail="Failed to publish game to selected chats")

    if game.get("club_id") is not None and any(cid not in linked_ids for cid in published_chat_ids):
        trigger_dm_broadcast(game_id)

    return {
        "status": "published",
        "published_chat_ids": published_chat_ids,
        "failed_chat_ids": failed_chat_ids,
    }


@router.post("/games/{game_id}/co-organizers")
async def add_co_organizer(
    game_id: str,
    req: CoOrganizerRequest,
    auth: tuple[dict, dict] = Depends(require_game_owner),
    settings: Settings = Depends(get_settings),
):
    _, game = auth
    if not ObjectId.is_valid(req.user_id):
        raise HTTPException(status_code=400, detail="Invalid user_id")
    target_oid = ObjectId(req.user_id)

    created_by_oid = _to_object_id(game.get("created_by"))
    if created_by_oid is not None and target_oid == created_by_oid:
        raise HTTPException(status_code=400, detail="Cannot add game owner as co-organizer")

    db = _get_db()
    target_user = await UserRepository(db).get_by_id(target_oid)
    if target_user is None or not bool(target_user.get("is_active", True)):
        raise HTTPException(status_code=404, detail="User not found")

    co_organizers = [
        oid
        for oid in (_to_object_id(raw) for raw in (game.get("co_organizers") or []))
        if oid is not None
    ]
    max_co = settings.max_co_organizers_per_game
    if target_oid not in co_organizers and len(co_organizers) >= max_co:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {max_co} co-organizers allowed per game",
        )

    game_repo = GameRepository(db)
    ok = await game_repo.add_co_organizer(game_id, target_oid, max_co_organizers=max_co)
    if not ok:
        raise HTTPException(status_code=400, detail="Failed to add co-organizer")

    updated = await game_repo.get(game_id)
    trigger_sync(game_id)
    return {
        "status": "added",
        "co_organizers": [str(uid) for uid in (updated or {}).get("co_organizers", [])],
    }


@router.delete("/games/{game_id}/co-organizers/{user_id}")
async def remove_co_organizer(
    game_id: str,
    user_id: str,
    auth: tuple[dict, dict] = Depends(require_game_owner),
):
    if not ObjectId.is_valid(user_id):
        raise HTTPException(status_code=400, detail="Invalid user_id")
    target_oid = ObjectId(user_id)

    db = _get_db()
    game_repo = GameRepository(db)
    await game_repo.remove_co_organizer(game_id, target_oid)
    updated = await game_repo.get(game_id)
    trigger_sync(game_id)
    return {
        "status": "removed",
        "co_organizers": [str(uid) for uid in (updated or {}).get("co_organizers", [])],
    }


@router.post("/games/{game_id}/transfer-ownership")
async def transfer_ownership(
    game_id: str,
    req: TransferOwnershipRequest,
    auth: tuple[dict, dict] = Depends(require_game_owner),
    settings: Settings = Depends(get_settings),
):
    _, game = auth
    if not ObjectId.is_valid(req.new_owner_user_id):
        raise HTTPException(status_code=400, detail="Invalid new_owner_user_id")
    new_owner_oid = ObjectId(req.new_owner_user_id)

    created_by_oid = _to_object_id(game.get("created_by"))
    if created_by_oid is not None and new_owner_oid == created_by_oid:
        raise HTTPException(status_code=400, detail="User is already the game owner")

    db = _get_db()
    target_user = await UserRepository(db).get_by_id(new_owner_oid)
    if target_user is None or not bool(target_user.get("is_active", True)):
        raise HTTPException(status_code=404, detail="User not found")

    game_repo = GameRepository(db)

    limit = None if is_super_admin(target_user) else settings.max_active_games_per_user
    try:
        async with active_game_slot(game_repo, new_owner_oid, limit):
            updated = await game_repo.transfer_ownership(
                game_id, new_owner_oid, max_co_organizers=settings.max_co_organizers_per_game,
            )
    except ActiveGameLimit as exc:
        raise HTTPException(
            status_code=400,
            detail=f"У нового владельца достигнут лимит активных игр ({limit})",
        ) from exc
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found")

    trigger_sync(game_id)
    updated_owner = _to_object_id(updated.get("created_by"))
    return {
        "status": "transferred",
        "created_by": str(updated_owner) if updated_owner is not None else None,
        "co_organizers": [str(uid) for uid in updated.get("co_organizers", [])],
    }
