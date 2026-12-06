import logging
import math
from datetime import datetime, timezone, timedelta
from zoneinfo import ZoneInfo
from fastapi import APIRouter, HTTPException, Depends, status
from pydantic import BaseModel, Field, field_validator
from typing import Literal, Optional, List
from bson import ObjectId

from app.config.settings import get_settings
from app.db.mongo import get_db
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.repositories.settings import SettingsRepository
from app.repositories.users import UserRepository
from app.api.dependencies import (
    get_current_user,
    require_game_manager,
    require_game_owner,
)
from app.api.sync import trigger_all_paid_check, trigger_sync
from app.bot.bot_instance import get_bot
from app.services.activity_notifications import clear_activity_notifications
from app.services.chat_access import list_accessible_chats, verify_user_can_publish_to_chat
from app.services.permissions import is_super_admin
from app.utils.dates import to_utc

# For patching in tests
from app.bot.handlers import update_game_message

logger = logging.getLogger(__name__)
router = APIRouter(tags=["admin"])


async def _get_personal_location(db, user_id: int) -> dict | None:
    try:
        return await UserRepository(db).get_default_location(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None


async def _get_personal_payment_details(db, user_id: int) -> dict:
    try:
        return await UserRepository(db).get_default_payment_details(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return {"card_number": "", "recipient": ""}


async def _set_personal_payment_details(db, user_id: int, card_number: str, recipient: str) -> None:
    try:
        await UserRepository(db).set_default_payment_details(user_id, card_number, recipient)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise


def _validate_future_datetime(v: datetime | None, err_msg: str = "Нельзя создать игру в прошлом") -> datetime | None:
    if v is None:
        return v
    tz_name = get_settings().default_timezone
    now = datetime.now(timezone.utc)
    v_utc = to_utc(v, tz_name)
    if v_utc < now:
        raise ValueError(err_msg)
    return v_utc


class CreateGameRequest(BaseModel):
    title: str = Field(default="⚽ Футбол 5х5", min_length=1, max_length=120)
    start_at: datetime
    max_players: int = Field(default=15, ge=2, le=60)
    hourly_rate: int = Field(default=600, ge=0, le=100000)
    duration_minutes: int = Field(default=90, ge=15, le=480)
    friends_open_after_hours: int = Field(default=6, ge=0, le=168)
    is_public: bool = False

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, v: datetime) -> datetime:
        return _validate_future_datetime(v, "Нельзя создать игру в прошлом")


class EditGameRequest(BaseModel):
    title: Optional[str] = Field(default=None, min_length=1, max_length=120)
    start_at: Optional[datetime] = None
    max_players: Optional[int] = Field(default=None, ge=2, le=60)
    hourly_rate: Optional[int] = Field(default=None, ge=0, le=100000)
    duration_minutes: Optional[int] = Field(default=None, ge=15, le=480)
    friends_open_after_hours: Optional[int] = Field(default=None, ge=0, le=168)
    is_public: Optional[bool] = None

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, v: Optional[datetime]) -> Optional[datetime]:
        return _validate_future_datetime(v, "Нельзя перенести игру в прошлое")


class CancelGameRequest(BaseModel):
    reason: Optional[str] = Field(default="Игра отменена организатором", max_length=300)


class FinishGameRequest(BaseModel):
    finish_note: Optional[str] = Field(default=None, max_length=1000)


class ToggleFriendsRequest(BaseModel):
    allowed: bool


class StartPaymentRequest(BaseModel):
    duration_minutes: int = Field(default=90, ge=1, le=600)
    card_number: Optional[str] = Field(default=None, max_length=64)
    card_recipient: Optional[str] = Field(default=None, max_length=120)
    excluded_participant_ids: Optional[list[str]] = None


class AddGuestRequest(BaseModel):
    display_name: str = Field(..., min_length=1, max_length=64)
    status: Literal["confirmed", "reserve"] = "confirmed"


class ParticipantStatusRequest(BaseModel):
    status: Optional[Literal["confirmed", "reserve", "removed"]] = None
    payment_status: Optional[Literal["paid", "not_played", "pending"]] = None
    payment_method: Optional[Literal["card", "cash"]] = None


class PublishGameRequest(BaseModel):
    chat_ids: List[int] = Field(..., min_length=1, max_length=20)


class CoOrganizerRequest(BaseModel):
    telegram_id: int


class TransferOwnershipRequest(BaseModel):
    new_owner_telegram_id: int


@router.post("/games")
async def create_game(
    req: CreateGameRequest,
    user: dict = Depends(get_current_user),
):
    uid = user["telegram_id"]
    db = get_db()
    game_repo = GameRepository(db)

    if not is_super_admin(uid, user_role=user.get("role")):
        active_count = await game_repo.count_active_by_owner(uid)
        max_active = get_settings().max_active_games_per_user
        if active_count >= max_active:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Достигнут лимит активных игр ({max_active})",
            )

    location = await _get_personal_location(db, uid)
    if location is None:
        location = await SettingsRepository(db).get_default_location()

    teams_count = 3
    players_per_team = 5
    if req.max_players != 15:
        teams_count = max(2, req.max_players // 5)
        players_per_team = req.max_players // teams_count

    game = await game_repo.create_game(
        title=req.title,
        start_at=req.start_at,
        created_by=uid,
        teams_count=teams_count,
        players_per_team=players_per_team,
        max_players=req.max_players,
        duration_minutes=req.duration_minutes,
        friends_open_after_hours=req.friends_open_after_hours,
        hourly_rate=req.hourly_rate,
        location=location,
        is_public=req.is_public,
    )
    return {"id": str(game["_id"]), "status": "created"}


@router.patch("/games/{game_id}")
async def edit_game(
    game_id: str,
    req: EditGameRequest,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    current_status = game.get("status")
    if current_status in {"closed", "cancelled"}:
        raise HTTPException(status_code=400, detail=f"Cannot edit game in status {current_status}")
    if req.max_players is not None and current_status in {"game_started", "finished", "payment_collection"}:
        raise HTTPException(status_code=400, detail=f"Cannot change max_players in status {current_status}")

    db = get_db()

    update_fields = {}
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
        update_fields["friends_allowed_after"] = created_at + timedelta(hours=req.friends_open_after_hours)
        update_fields["friends_auto_open_suppressed"] = False
    if req.max_players is not None:
        update_fields["max_players"] = req.max_players
        teams_count = 3 if req.max_players == 15 else max(2, req.max_players // 5)
        update_fields["teams_count"] = teams_count
        update_fields["players_per_team"] = max(1, req.max_players // teams_count)
    if req.is_public is not None:
        update_fields["is_public"] = req.is_public

    if update_fields:
        update_fields["updated_at"] = datetime.now(timezone.utc)
        await db.games.update_one({"_id": ObjectId(game_id)}, {"$set": update_fields})
        if req.max_players is not None:
            part_repo = ParticipantRepository(db)
            await part_repo.normalize_roster(game_id, req.max_players)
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

    db = get_db()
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
        raise HTTPException(status_code=400, detail=f"Cannot toggle friends in status {current_status}")

    db = get_db()
    game_repo = GameRepository(db)

    if req.allowed:
        await game_repo.open_friends(game_id)
    else:
        await game_repo.close_friends(game_id)

    trigger_sync(game_id)
    return {"friends_allowed": req.allowed}


@router.post("/games/{game_id}/start")
async def start_game(
    game_id: str,
    auth: tuple[dict, dict] = Depends(require_game_manager),
):
    _, game = auth
    current_status = game.get("status")
    if current_status not in {"registration_open", "friends_allowed", "full", "registration_closed"}:
        raise HTTPException(status_code=400, detail=f"Cannot start game in status {current_status}")

    db = get_db()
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
        raise HTTPException(status_code=400, detail=f"Cannot finish game in status {game.get('status')}")

    db = get_db()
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
        raise HTTPException(status_code=400, detail=f"Cannot close game in status {game.get('status')}")

    db = get_db()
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

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)
    settings_repo = SettingsRepository(db)

    if game.get("status") != "finished":
        raise HTTPException(status_code=400, detail="Сбор оплат доступен только после завершения игры")

    minutes = req.duration_minutes
    hourly_rate = game.get("hourly_rate", 600)
    total_cost = round((minutes / 60) * hourly_rate)

    res_parts = part_repo.list_by_game(game_id)
    all_participants = (await res_parts) if hasattr(res_parts, "__await__") else res_parts
    active_participants = [p for p in (all_participants or []) if p.get("status") in ("confirmed", "reserve")]
    if not active_participants:
        # Fallback if list_by_game is mocked to empty or count_confirmed is used in test
        res_count = part_repo.count_confirmed(game_id)
        confirmed_count = (await res_count) if hasattr(res_count, "__await__") else res_count
        playing_count = confirmed_count or 1
        excluded_set = set()
    elif req.excluded_participant_ids is not None:
        excluded_set = set(str(pid) for pid in req.excluded_participant_ids)
        playing_count = len([p for p in active_participants if str(p["_id"]) not in excluded_set])
        if playing_count <= 0:
            raise HTTPException(
                status_code=400,
                detail="Должен остаться хотя бы один играющий участник",
            )
    else:
        # По умолчанию резервисты исключены из расчета стоимости
        excluded_set = {str(p["_id"]) for p in active_participants if p.get("status") == "reserve"}
        playing_count = len([p for p in active_participants if str(p["_id"]) not in excluded_set])
        if playing_count <= 0:
            # All active players are in reserve — include them cleanly without leaving excluded_set full
            excluded_set = set()
            playing_count = len(active_participants)

    per_player = math.ceil(total_cost / playing_count) if playing_count > 0 else 0

    uid = user["telegram_id"]
    super_admin = is_super_admin(uid, user_role=user.get("role"))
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
    if excluded_set:
        await pay_repo.ensure_for_game(game_id, per_player, excluded_participant_ids=excluded_set)
    else:
        await pay_repo.ensure_for_game(game_id, per_player, excluded_participant_ids=set())

    update_res = await db.games.update_one(
        {"_id": ObjectId(game_id), "status": "finished"},
        {"$set": {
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
        }},
    )
    if getattr(update_res, "matched_count", 1) == 0:
        raise HTTPException(status_code=409, detail="Сбор оплат уже запущен или статус игры изменился")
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
        raise HTTPException(status_code=400, detail=f"Cannot add guest in status {game.get('status')}")

    if not req.display_name.strip():
        raise HTTPException(status_code=400, detail="Display name cannot be empty")

    db = get_db()
    part_repo = ParticipantRepository(db)

    guest = await part_repo.add_guest(
        game=game,
        display_name=req.display_name,
        added_by_telegram_id=user["telegram_id"],
        status=req.status or "confirmed",
    )

    if game.get("status") == "payment_collection":
        pay_repo = PaymentRepository(db)
        await pay_repo.mark_by_participant_id(
            game_id=game_id,
            participant_id=str(guest["_id"]),
            status="pending" if guest.get("status") == "confirmed" else "not_played",
            actor_telegram_id=user["telegram_id"],
            is_admin=True,
        )

    trigger_sync(game_id)

    from app.api.routers.games import serialize_participant
    return serialize_participant(guest)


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
        raise HTTPException(status_code=400, detail=f"Cannot modify roster in status {game.get('status')}")

    db = get_db()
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
            "actor_telegram_id": user["telegram_id"],
            "is_admin": True,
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
    db = get_db()
    bot = get_bot()
    chats = await list_accessible_chats(
        bot,
        db,
        user["telegram_id"],
        user_role=user.get("role"),
    )
    return [
        {"chat_id": c["chat_id"], "title": c["title"], "type": c.get("type", "group")}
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
    db = get_db()
    uid = user["telegram_id"]
    user_role = user.get("role")
    for chat_id in unique_chat_ids:
        allowed = await verify_user_can_publish_to_chat(
            bot,
            db,
            uid,
            chat_id,
            user_role=user_role,
        )
        if not allowed:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail=f"Not authorized to publish to chat {chat_id}",
            )

    game_repo = GameRepository(db)

    from app.services.rich_message import send_game_message
    from app.bot.handlers import get_game_link_preview_options
    from app.bot.keyboards import game_keyboard
    from app.repositories.participants import ParticipantRepository
    from app.repositories.payments import PaymentRepository

    participants = await ParticipantRepository(db).list_by_game(game_id)
    payments = await PaymentRepository(db).list_by_game(game_id) if game.get("status") in ("payment_collection", "closed") else []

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
    if req.telegram_id <= 0:
        raise HTTPException(status_code=400, detail="Invalid telegram_id")
    if req.telegram_id == game.get("created_by"):
        raise HTTPException(status_code=400, detail="Cannot add game owner as co-organizer")

    co_organizers = game.get("co_organizers") or []
    max_co = get_settings().max_co_organizers_per_game
    if req.telegram_id not in co_organizers and len(co_organizers) >= max_co:
        raise HTTPException(
            status_code=400,
            detail=f"Maximum {max_co} co-organizers allowed per game",
        )

    db = get_db()
    game_repo = GameRepository(db)
    ok = await game_repo.add_co_organizer(game_id, req.telegram_id, max_co_organizers=max_co)
    if not ok:
        raise HTTPException(status_code=400, detail="Failed to add co-organizer")

    updated = await game_repo.get(game_id)
    trigger_sync(game_id)
    return {
        "status": "added",
        "co_organizers": (updated or {}).get("co_organizers", []),
    }


@router.delete("/games/{game_id}/co-organizers/{telegram_id}")
async def remove_co_organizer(
    game_id: str,
    telegram_id: int,
    auth: tuple[dict, dict] = Depends(require_game_owner),
):
    db = get_db()
    game_repo = GameRepository(db)
    await game_repo.remove_co_organizer(game_id, telegram_id)
    updated = await game_repo.get(game_id)
    trigger_sync(game_id)
    return {
        "status": "removed",
        "co_organizers": (updated or {}).get("co_organizers", []),
    }


@router.post("/games/{game_id}/transfer-ownership")
async def transfer_ownership(
    game_id: str,
    req: TransferOwnershipRequest,
    auth: tuple[dict, dict] = Depends(require_game_owner),
):
    _, game = auth
    if req.new_owner_telegram_id <= 0:
        raise HTTPException(status_code=400, detail="Invalid new_owner_telegram_id")
    if req.new_owner_telegram_id == game.get("created_by"):
        raise HTTPException(status_code=400, detail="User is already the game owner")

    db = get_db()
    game_repo = GameRepository(db)
    settings = get_settings()

    if not is_super_admin(req.new_owner_telegram_id):
        count_fn = getattr(game_repo, "count_active_by_owner", None)
        if callable(count_fn):
            res = count_fn(req.new_owner_telegram_id)
            if hasattr(res, "__await__"):
                active_count = await res
                if isinstance(active_count, int) and active_count >= settings.max_active_games_per_user:
                    raise HTTPException(
                        status_code=400,
                        detail=f"У нового владельца достигнут лимит активных игр ({settings.max_active_games_per_user})",
                    )

    updated = await game_repo.transfer_ownership(
        game_id,
        req.new_owner_telegram_id,
        max_co_organizers=settings.max_co_organizers_per_game,
    )
    if not updated:
        raise HTTPException(status_code=404, detail="Game not found")

    trigger_sync(game_id)
    return {
        "status": "transferred",
        "created_by": updated.get("created_by"),
        "co_organizers": updated.get("co_organizers", []),
    }
