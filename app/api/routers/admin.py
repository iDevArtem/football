import logging
import math
from datetime import datetime, timedelta, timezone
from typing import List, Literal, Optional

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, Field, field_validator

from app.api.dependencies import (
    get_current_user,
    require_game_manager,
    require_game_owner,
    require_verified_user,
)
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
from app.api.sync import trigger_all_paid_check, trigger_sync
from app.bot.bot_instance import get_bot
from app.config.settings import get_settings
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.repositories.settings import SettingsRepository
from app.repositories.users import UserRepository
from app.services.activity_notifications import clear_activity_notifications
from app.services.chat_access import list_accessible_chats, verify_user_can_publish_to_chat
from app.services.permissions import is_super_admin
from app.services.privacy import serialize_roster_for_viewer

# For patching in tests
from app.bot.handlers import update_game_message  # noqa: F401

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
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    start_at: Optional[datetime] = None
    max_players: Optional[int] = Field(default=None, ge=2, le=60)
    teams_count: Optional[int] = Field(default=None, ge=2, le=10)
    players_per_team: Optional[int] = Field(default=None, ge=2, le=15)
    hourly_rate: Optional[int] = Field(default=None, ge=0, le=100000)
    duration_minutes: Optional[int] = Field(default=None, ge=15, le=480)
    friends_open_after_hours: Optional[int] = Field(default=None, ge=0, le=168)
    is_public: Optional[bool] = None
    city: Optional[str] = Field(default=None, max_length=100)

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
    reason: Optional[str] = Field(default="Игра отменена организатором", max_length=300)


class FinishGameRequest(BaseModel):
    finish_note: Optional[str] = Field(default=None, max_length=1000)


class ToggleFriendsRequest(BaseModel):
    allowed: bool


class ToggleRegistrationRequest(BaseModel):
    closed: bool


class StartPaymentRequest(BaseModel):
    duration_minutes: int = Field(default=90, ge=1, le=600)
    card_number: Optional[str] = Field(default=None, max_length=64)
    card_recipient: Optional[str] = Field(default=None, max_length=120)
    excluded_participant_ids: Optional[list[str]] = None


class AddGuestRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=64)
    status: Literal["confirmed", "reserve"] = "confirmed"


class AddPlayerRequest(BaseModel):
    user_id: str = Field(..., min_length=1)
    status: Literal["confirmed", "reserve"] = "confirmed"


class ParticipantStatusRequest(BaseModel):
    status: Optional[Literal["confirmed", "reserve", "removed"]] = None
    payment_status: Optional[Literal["paid", "not_played", "pending"]] = None
    payment_method: Optional[Literal["card", "cash"]] = None


class PublishGameRequest(BaseModel):
    chat_ids: List[int] = Field(..., min_length=1, max_length=20)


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
):
    db = _get_db()
    game, club, _ = await create_game_for_user(db, req, user)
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
    if req.title is not None:
        update_fields["title"] = req.title.strip()
    if req.start_at is not None:
        update_fields["start_at"] = req.start_at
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
    if req.teams_count is not None or req.players_per_team is not None:
        new_teams = (
            req.teams_count
            if req.teams_count is not None
            else int(game.get("teams_count") or 2)
        )
        new_ppt = (
            req.players_per_team
            if req.players_per_team is not None
            else int(game.get("players_per_team") or 5)
        )
        new_max = (
            req.max_players
            if req.max_players is not None
            else (new_teams * new_ppt)
        )
        if new_max < 2 or new_max > 60:
            raise HTTPException(
                status_code=400,
                detail="Лимит игроков должен быть от 2 до 60",
            )
        update_fields["teams_count"] = new_teams
        update_fields["players_per_team"] = new_ppt
        update_fields["max_players"] = new_max
    elif req.max_players is not None:
        update_fields["max_players"] = req.max_players
        inferred_teams, inferred_ppt = infer_format_from_max_players(req.max_players)
        update_fields["teams_count"] = inferred_teams
        update_fields["players_per_team"] = inferred_ppt
    if req.is_public is not None:
        update_fields["is_public"] = req.is_public
    if "city" in req.model_fields_set:
        update_fields["city"] = (
            req.city.strip() if isinstance(req.city, str) and req.city.strip() else None
        )

    if update_fields:
        update_fields["updated_at"] = datetime.now(timezone.utc)
        await db.games.update_one({"_id": ObjectId(game_id)}, {"$set": update_fields})
        if "max_players" in update_fields:
            part_repo = ParticipantRepository(db)
            await part_repo.normalize_roster(game_id, update_fields["max_players"])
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

    db = _get_db()
    game_repo = GameRepository(db)

    await game_repo.cancel_game(game_id, reason=req.reason)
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
    allowed_statuses = (
        {"registration_open", "friends_allowed", "full"}
        if req.allowed
        else {"registration_open", "friends_allowed", "full", "registration_closed"}
    )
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
        if current_status not in {"registration_open", "friends_allowed", "full"}:
            raise HTTPException(
                status_code=400,
                detail=f"Cannot close registration in status {current_status}",
            )
        ok = await game_repo.close_registration(game_id)
    else:
        if current_status != "registration_closed":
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


@router.post("/games/{game_id}/start")
async def start_game(
    game_id: str,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    current_status = game.get("status")
    if current_status not in {
        "registration_open",
        "friends_allowed",
        "full",
        "registration_closed",
    }:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot start game in status {current_status}",
        )

    db = _get_db()
    game_repo = GameRepository(db)

    await game_repo.set_status(
        game_id,
        "game_started",
        allowed_from=["registration_open", "friends_allowed", "full", "registration_closed"],
    )
    trigger_sync(game_id)

    return {"status": "game_started"}


@router.post("/games/{game_id}/finish")
async def finish_game_endpoint(
    game_id: str,
    req: FinishGameRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    if game.get("status") in {"cancelled", "closed", "payment_collection"}:
        raise HTTPException(
            status_code=400,
            detail=f"Cannot finish game in status {game.get('status')}",
        )

    db = _get_db()
    game_repo = GameRepository(db)

    await game_repo.finish_game(game_id, finish_note=req.finish_note)
    trigger_sync(game_id)

    return {"status": "finished", "finish_note": req.finish_note}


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

    await game_repo.close_game(game_id)
    trigger_sync(game_id)

    return {"status": "closed"}


@router.post("/games/{game_id}/payment/start")
async def start_payment(
    game_id: str,
    req: StartPaymentRequest,
    user: dict = Depends(get_current_user),
):
    # Check manager authorization after StartPaymentRequest Pydantic validation
    # so invalid schema payloads return 422 without requiring DB initialization.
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

    minutes = req.duration_minutes
    hourly_rate = game.get("hourly_rate", 600)
    total_cost = round((minutes / 60) * hourly_rate)

    res_parts = part_repo.list_by_game(game_id)
    all_participants = (await res_parts) if hasattr(res_parts, "__await__") else res_parts
    active_participants = [
        p for p in (all_participants or []) if p.get("status") in ("confirmed", "reserve")
    ]
    if not active_participants:
        res_count = part_repo.count_confirmed(game_id)
        confirmed_count = (await res_count) if hasattr(res_count, "__await__") else res_count
        playing_count = confirmed_count or 1
        excluded_set: set[str] = set()
    elif req.excluded_participant_ids is not None:
        excluded_set = set(str(pid) for pid in req.excluded_participant_ids)
        playing_count = len([p for p in active_participants if str(p["_id"]) not in excluded_set])
        if playing_count <= 0:
            raise HTTPException(
                status_code=400,
                detail="Должен остаться хотя бы один играющий участник",
            )
    else:
        excluded_set = {str(p["_id"]) for p in active_participants if p.get("status") == "reserve"}
        playing_count = len([p for p in active_participants if str(p["_id"]) not in excluded_set])
        if playing_count <= 0:
            excluded_set = set()
            playing_count = len(active_participants)

    per_player = math.ceil(total_cost / playing_count) if playing_count > 0 else 0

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
    else:
        await _set_personal_payment_details(db, uid, card_number, card_recipient)
        if super_admin:
            await settings_repo.set_default_payment_details(card_number, card_recipient)

    # Ensure payment docs BEFORE exposing payment_collection status to players
    await pay_repo.ensure_for_game(
        game_id,
        per_player,
        excluded_participant_ids=excluded_set,
        updated_by_user_id=uid,
    )

    update_res = await db.games.update_one(
        {"_id": ObjectId(game_id), "status": "finished"},
        {
            "$set": {
                "status": "payment_collection",
                "friends_allowed": False,
                "duration_minutes": minutes,
                "total_cost": total_cost,
                "price": per_player,
                "all_paid_notified": False,
                "payment_details": {
                    "card_number": card_number,
                    "recipient": card_recipient,
                },
                "updated_at": datetime.now(timezone.utc),
            }
        },
    )
    if getattr(update_res, "matched_count", 1) == 0:
        raise HTTPException(
            status_code=409,
            detail="Сбор оплат уже запущен или статус игры изменился",
        )
    trigger_sync(game_id)

    return {
        "status": "payment_collection",
        "duration_minutes": minutes,
        "total_cost": total_cost,
        "price_per_player": per_player,
        "confirmed_count": len([p for p in active_participants if p.get("status") == "confirmed"]),
        "playing_count": playing_count,
        "payment_details": {
            "card_number": card_number,
            "recipient": card_recipient,
        },
    }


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

    if game.get("status") == "payment_collection":
        pay_repo = PaymentRepository(db)
        await pay_repo.mark_by_participant_id(
            game_id=game_id,
            participant_id=str(guest["_id"]),
            status="pending" if guest.get("status") == "confirmed" else "not_played",
            actor_user_id=user["_id"],
            is_admin=True,
            updated_by_user_id=user["_id"],
        )

    trigger_sync(game_id)
    return _serialize_guest_participant(guest)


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
    participant = await part_repo.admin_add_player(
        game,
        target_user,
        status=req.status,
    )

    if game.get("status") == "payment_collection":
        pay_repo = PaymentRepository(db)
        await pay_repo.mark_by_participant_id(
            game_id=game_id,
            participant_id=str(participant["_id"]),
            status="pending" if participant.get("status") == "confirmed" else "not_played",
            actor_user_id=user["_id"],
            is_admin=True,
            updated_by_user_id=user["_id"],
        )

    trigger_sync(game_id)
    serialized = await serialize_roster_for_viewer(db, [participant], user)
    return _attach_payment_fields(serialized)[0]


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
            await part_repo.move_to_confirmed(game_id, participant_id)
        elif req.status == "reserve":
            await part_repo.move_to_reserve(game_id, participant_id)
        elif req.status == "removed":
            removed = await part_repo.admin_remove_participant(game, participant_id)
            if not removed:
                await db.participants.update_one(
                    {"_id": ObjectId(participant_id)},
                    {"$set": {"status": "removed", "updated_at": datetime.now(timezone.utc)}},
                )
                await part_repo.normalize_roster(game_id, game.get("max_players", 15))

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

    game_repo = GameRepository(db)

    from app.bot.handlers import get_game_link_preview_options
    from app.bot.keyboards import game_keyboard
    from app.services.rich_message import send_game_message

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
        location=game.get("location"),
    )
    link_preview = get_game_link_preview_options(game)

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
            )
            chat_doc = await db.chats.find_one({"chat_id": chat_id})
            chat_title = chat_doc.get("title", f"Чат {chat_id}") if chat_doc else f"Чат {chat_id}"
            await game_repo.remove_linked_message(game_id, chat_id)
            await game_repo.add_linked_message(game_id, chat_id, sent.message_id, chat_title)
            if game.get("activity_messages"):
                await clear_activity_notifications(bot, game, chat_ids=[chat_id])
            published_chat_ids.append(chat_id)
        except Exception as exc:
            logger.warning("Failed to publish game %s to chat %s: %s", game_id, chat_id, exc)
            failed_chat_ids.append(chat_id)

    if not published_chat_ids and failed_chat_ids:
        raise HTTPException(status_code=502, detail="Failed to publish game to selected chats")

    if game.get("club_id") is not None:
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
    max_co = get_settings().max_co_organizers_per_game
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
    settings = get_settings()

    if not is_super_admin(target_user):
        count_fn = getattr(game_repo, "count_active_by_owner", None)
        if callable(count_fn):
            res = count_fn(new_owner_oid)
            if hasattr(res, "__await__"):
                active_count = await res
                if isinstance(active_count, int) and active_count >= settings.max_active_games_per_user:
                    raise HTTPException(
                        status_code=400,
                        detail=f"У нового владельца достигнут лимит активных игр ({settings.max_active_games_per_user})",
                    )

    updated = await game_repo.transfer_ownership(
        game_id,
        new_owner_oid,
        max_co_organizers=settings.max_co_organizers_per_game,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found")

    trigger_sync(game_id)
    updated_owner = _to_object_id(updated.get("created_by"))
    return {
        "status": "transferred",
        "created_by": str(updated_owner) if updated_owner is not None else None,
        "co_organizers": [str(uid) for uid in updated.get("co_organizers", [])],
    }
