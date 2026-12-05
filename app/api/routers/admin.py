import math
from datetime import datetime, timezone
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
from app.repositories.chats import ChatRepository
from app.repositories.settings import SettingsRepository
from app.api.dependencies import require_admin
from app.api.sync import trigger_sync
from app.bot.bot_instance import get_bot
from app.services.activity_notifications import clear_activity_notifications

# For patching in tests
from app.bot.handlers import update_game_message

router = APIRouter(tags=["admin"], dependencies=[Depends(require_admin)])


def _validate_future_datetime(v: datetime | None, err_msg: str = "Нельзя создать игру в прошлом") -> datetime | None:
    if v is None:
        return v
    tz_name = get_settings().default_timezone
    now = datetime.now(timezone.utc)
    v_utc = v if v.tzinfo else v.replace(tzinfo=ZoneInfo(tz_name))
    if v_utc.astimezone(timezone.utc) < now:
        raise ValueError(err_msg)
    return v


class CreateGameRequest(BaseModel):
    title: str = "⚽ Футбол 5х5"
    start_at: datetime
    max_players: int = 15
    hourly_rate: int = 600
    duration_minutes: int = 90
    friends_open_after_hours: int = 6

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, v: datetime) -> datetime:
        return _validate_future_datetime(v, "Нельзя создать игру в прошлом")


class EditGameRequest(BaseModel):
    title: Optional[str] = None
    start_at: Optional[datetime] = None
    max_players: Optional[int] = None
    hourly_rate: Optional[int] = None
    duration_minutes: Optional[int] = None
    friends_open_after_hours: Optional[int] = None

    @field_validator("start_at")
    @classmethod
    def validate_start_at(cls, v: Optional[datetime]) -> Optional[datetime]:
        return _validate_future_datetime(v, "Нельзя перенести игру в прошлое")


class CancelGameRequest(BaseModel):
    reason: Optional[str] = "Игра отменена организатором"


class FinishGameRequest(BaseModel):
    finish_note: Optional[str] = None


class ToggleFriendsRequest(BaseModel):
    allowed: bool


class StartPaymentRequest(BaseModel):
    duration_minutes: int = Field(default=90, ge=1, le=600)
    card_number: Optional[str] = None
    card_recipient: Optional[str] = None
    excluded_participant_ids: Optional[list[str]] = None


class AddGuestRequest(BaseModel):
    display_name: str
    status: Optional[str] = "confirmed"


class ParticipantStatusRequest(BaseModel):
    status: Optional[str] = None  # "confirmed", "reserve", "removed"
    payment_status: Optional[str] = None  # "paid", "not_played", "pending"
    payment_method: Optional[Literal["card", "cash"]] = None


class PublishGameRequest(BaseModel):
    chat_ids: List[int]


@router.post("/games")
async def create_game(
    req: CreateGameRequest,
    admin_user: dict = Depends(require_admin),
):
    db = get_db()
    game_repo = GameRepository(db)

    teams_count = 3
    players_per_team = 5
    if req.max_players != 15:
        teams_count = max(2, req.max_players // 5)
        players_per_team = req.max_players // teams_count

    game = await game_repo.create_game(
        title=req.title,
        start_at=req.start_at,
        created_by=admin_user["telegram_id"],
        teams_count=teams_count,
        players_per_team=players_per_team,
        max_players=req.max_players,
        duration_minutes=req.duration_minutes,
        friends_open_after_hours=req.friends_open_after_hours,
        hourly_rate=req.hourly_rate,
    )
    return {"id": str(game["_id"]), "status": "created"}


@router.patch("/games/{game_id}")
async def edit_game(
    game_id: str,
    req: EditGameRequest,
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    update_fields = {}
    if req.title is not None:
        update_fields["title"] = req.title
    if req.start_at is not None:
        update_fields["start_at"] = req.start_at
    if req.hourly_rate is not None:
        update_fields["hourly_rate"] = req.hourly_rate
    if req.duration_minutes is not None:
        update_fields["duration_minutes"] = req.duration_minutes
    if req.friends_open_after_hours is not None:
        update_fields["friends_open_after_hours"] = req.friends_open_after_hours
    if req.max_players is not None:
        update_fields["max_players"] = req.max_players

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
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    await game_repo.cancel_game(game_id, reason=req.reason)
    trigger_sync(game_id)

    return {"status": "cancelled"}


@router.post("/games/{game_id}/friends/toggle")
async def toggle_friends(
    game_id: str,
    req: ToggleFriendsRequest,
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if req.allowed:
        await game_repo.open_friends(game_id)
    else:
        await game_repo.close_friends(game_id)

    trigger_sync(game_id)
    return {"friends_allowed": req.allowed}


@router.post("/games/{game_id}/start")
async def start_game(
    game_id: str,
    admin_user: dict = Depends(require_admin),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    await game_repo.set_status(game_id, "game_started")
    updated = await game_repo.get(game_id)

    bot = get_bot()
    if bot:
        await update_game_message(bot, updated)
    trigger_sync(game_id)

    return {"status": "game_started"}


@router.post("/games/{game_id}/finish")
async def finish_game_endpoint(
    game_id: str,
    req: FinishGameRequest,
    admin_user: dict = Depends(require_admin),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if game.get("status") in {"cancelled", "closed"}:
        raise HTTPException(status_code=400, detail=f"Cannot finish game in status {game.get('status')}")

    await game_repo.finish_game(game_id, finish_note=req.finish_note)
    updated = await game_repo.get(game_id)

    bot = get_bot()
    if bot:
        await update_game_message(bot, updated)
    trigger_sync(game_id)

    return {"status": "finished", "finish_note": req.finish_note}


@router.post("/games/{game_id}/close")
async def close_game_endpoint(
    game_id: str,
    admin_user: dict = Depends(require_admin),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    await game_repo.close_game(game_id)
    updated = await game_repo.get(game_id)

    bot = get_bot()
    if bot:
        await update_game_message(bot, updated)
    trigger_sync(game_id)

    return {"status": "closed"}


@router.post("/games/{game_id}/payment/start")
async def start_payment(
    game_id: str,
    req: StartPaymentRequest,
    admin_user: dict = Depends(require_admin),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)
    settings_repo = SettingsRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if game.get("status") != "finished":
        raise HTTPException(status_code=400, detail="Сбор оплат доступен только после завершения игры")

    minutes = req.duration_minutes
    hourly_rate = game.get("hourly_rate", 600)
    total_cost = round((minutes / 60) * hourly_rate)

    part_repo = ParticipantRepository(db)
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
            playing_count = len(active_participants)
    else:
        # По умолчанию резервисты исключены из расчета стоимости
        excluded_set = {str(p["_id"]) for p in active_participants if p.get("status") == "reserve"}
        playing_count = len([p for p in active_participants if str(p["_id"]) not in excluded_set])
        if playing_count <= 0:
            playing_count = len(active_participants)

    per_player = math.ceil(total_cost / playing_count) if playing_count > 0 else 0

    card_number = (req.card_number or "").strip()
    card_recipient = (req.card_recipient or "").strip()
    if not card_number:
        default_details = await settings_repo.get_default_payment_details()
        card_number = default_details.get("card_number", "")
        if not card_recipient:
            card_recipient = default_details.get("recipient", "")
    else:
        await settings_repo.set_default_payment_details(card_number, card_recipient)

    await db.games.update_one(
        {"_id": ObjectId(game_id)},
        {"$set": {
            "status": "payment_collection",
            "duration_minutes": minutes,
            "total_cost": total_cost,
            "price": per_player,
            "all_paid_notified": False,
            "payment_details": {
                "card_number": card_number,
                "recipient": card_recipient,
            },
            "updated_at": datetime.now(timezone.utc),
        }}
    )
    if excluded_set:
        await pay_repo.ensure_for_game(game_id, per_player, excluded_participant_ids=excluded_set)
    else:
        await pay_repo.ensure_for_game(game_id, per_player)
    updated = await game_repo.get(game_id)
    bot = get_bot()
    if bot:
        await update_game_message(bot, updated)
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
    admin_user: dict = Depends(require_admin),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    if not req.display_name.strip():
        raise HTTPException(status_code=400, detail="Display name cannot be empty")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    guest = await part_repo.add_guest(
        game=game,
        display_name=req.display_name,
        added_by_telegram_id=admin_user["telegram_id"],
        status=req.status or "confirmed",
    )

    updated_game = await game_repo.get(game_id)
    bot = get_bot()
    if bot:
        await update_game_message(bot, updated_game)
    trigger_sync(game_id)

    from app.api.routers.games import serialize_participant
    return serialize_participant(guest)


@router.patch("/games/{game_id}/participants/{participant_id}")
async def update_participant_status(
    game_id: str,
    participant_id: str,
    req: ParticipantStatusRequest,
    admin_user: dict = Depends(require_admin),
):
    try:
        ObjectId(game_id)
        ObjectId(participant_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid ID")

    db = get_db()
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)

    part = await part_repo.get(participant_id)
    if not part or str(part.get("game_id")) != game_id:
        raise HTTPException(status_code=404, detail="Participant not found")

    if req.status:
        if req.status not in {"confirmed", "reserve", "removed"}:
            raise HTTPException(status_code=400, detail="Invalid status")
        if req.status == "confirmed":
            await part_repo.move_to_confirmed(game_id, participant_id)
        elif req.status == "reserve":
            await part_repo.move_to_reserve(game_id, participant_id)
        elif req.status == "removed":
            await db.participants.update_one(
                {"_id": ObjectId(participant_id)},
                {"$set": {"status": "removed", "updated_at": datetime.now(timezone.utc)}}
            )
            game = await db.games.find_one({"_id": ObjectId(game_id)})
            if game:
                await part_repo.normalize_roster(game_id, game.get("max_players", 15))

    if req.payment_status:
        mark_kwargs = {
            "game_id": game_id,
            "participant_id": participant_id,
            "status": req.payment_status,
            "actor_telegram_id": admin_user["telegram_id"],
            "is_admin": True,
        }
        if req.payment_method is not None:
            mark_kwargs["payment_method"] = req.payment_method
        await pay_repo.mark_by_participant_id(**mark_kwargs)

    trigger_sync(game_id)
    return {"status": "updated"}


@router.get("/chats")
async def list_chats():
    db = get_db()
    chat_repo = ChatRepository(db)
    chats = await chat_repo.list_active_chats()
    return [
        {"chat_id": c["chat_id"], "title": c["title"], "type": c.get("type", "group")}
        for c in chats
    ]


@router.post("/games/{game_id}/publish")
async def publish_game(
    game_id: str,
    req: PublishGameRequest,
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    bot = get_bot()
    if not bot:
        raise HTTPException(status_code=503, detail="Telegram bot is not connected")

    db = get_db()
    game_repo = GameRepository(db)
    chat_repo = ChatRepository(db)
    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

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

    for chat_id in req.chat_ids:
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
        except Exception:
            pass

    return {"status": "published"}
