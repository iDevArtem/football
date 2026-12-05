import inspect
from fastapi import APIRouter, HTTPException, Depends, status
from pydantic import BaseModel
from typing import Literal, Optional
from bson import ObjectId

from app.config.settings import get_settings, Settings
from app.db.mongo import get_db
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.repositories.users import UserRepository
from app.repositories.settings import SettingsRepository
from app.api.dependencies import get_current_user, get_optional_user
from app.api.sync import trigger_sync, trigger_activity_notification
from app.services.activity_notifications import (
    find_promoted_participants,
    get_group_card_entries,
)
from app.services.render import dynamic_format_text, status_text
from app.bot.bot_instance import get_bot

# For patching in tests
from app.bot.handlers import update_game_message

router = APIRouter(tags=["games"])


class UserProxy:
    def __init__(
        self,
        telegram_id: int,
        first_name: str,
        username: str | None = None,
        last_name: str | None = None,
    ):
        self.id = telegram_id
        self.first_name = first_name
        self.username = username
        self.last_name = last_name

    @property
    def full_name(self) -> str:
        parts = [p.strip() for p in (self.first_name, self.last_name) if p and p.strip()]
        return " ".join(parts)


class FriendRequest(BaseModel):
    friend_name: str


class PaymentStatusRequest(BaseModel):
    participant_id: Optional[str] = None
    payment_method: Optional[Literal["card", "cash"]] = None
    status: Optional[str] = None  # backward-compatible: "paid" or "not_played"


async def _safe_list_participants(part_repo, game_id: str) -> list[dict] | None:
    list_fn = getattr(part_repo, "list_by_game", None)
    if not callable(list_fn):
        return None
    res = list_fn(game_id)
    if inspect.isawaitable(res):
        res = await res
    return res if isinstance(res, list) else None


def _user_display_name(user: dict, fallback_proxy: UserProxy | None = None) -> str:
    if fallback_proxy and fallback_proxy.full_name:
        return fallback_proxy.full_name
    first = (user.get("first_name") or "").strip()
    last = (user.get("last_name") or "").strip()
    full = " ".join(part for part in (first, last) if part)
    if full:
        return full
    username = (fallback_proxy.username if fallback_proxy else None) or user.get("username")
    if username:
        return str(username)
    return str(user.get("telegram_id", ""))


def serialize_game(game: dict, confirmed_count: int, reserve_count: int = 0) -> dict:
    g_id = str(game["_id"])
    return {
        "id": g_id,
        "title": game.get("title", "⚽ Футбол 5х5"),
        "start_at": game.get("start_at"),
        "status": game.get("status", "registration_open"),
        "status_label": status_text(game.get("status", "registration_open")),
        "max_players": game.get("max_players", 15),
        "confirmed_count": confirmed_count,
        "reserve_count": reserve_count,
        "format_description": dynamic_format_text(confirmed_count, game.get("max_players", 15)),
        "friends_allowed": bool(game.get("friends_allowed", False)),
        "friends_allowed_after": game.get("friends_allowed_after"),
        "duration_minutes": game.get("duration_minutes", 90),
        "hourly_rate": game.get("hourly_rate", 600),
        "price": game.get("price", 0),
        "total_cost": game.get("total_cost"),
        "finish_note": game.get("finish_note"),
        "cancel_reason": game.get("cancel_reason"),
        "location": game.get("location"),
        "linked_chats": [
            {"chat_id": m.get("chat_id"), "title": m.get("chat_title", "Чат")}
            for m in game.get("messages", [])
        ],
    }


def serialize_participant(p: dict, payment: dict | None = None) -> dict:
    return {
        "id": str(p["_id"]),
        "telegram_id": p.get("telegram_id"),
        "display_name": p.get("display_name", ""),
        "type": p.get("type", "player"),
        "status": p.get("status", "confirmed"),
        "position": p.get("position", 0),
        "added_by_telegram_id": p.get("added_by_telegram_id"),
        "payment_status": payment.get("status", "unpaid") if payment else "unpaid",
        "payment_method": payment.get("payment_method") if payment else None,
        "payment_amount": payment.get("amount") if payment else None,
        "confirmed_by_user": payment.get("confirmed_by_user", False) if payment else False,
        "confirmed_by_admin": payment.get("confirmed_by_admin", False) if payment else False,
    }


@router.get("")
async def list_games():
    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    games = await game_repo.list_active_games()
    result = []
    for g in games:
        g_id = str(g["_id"])
        confirmed = await part_repo.count_confirmed(g_id)
        parts = await part_repo.list_by_game(g_id)
        reserve = sum(1 for p in parts if p.get("status") == "reserve")
        result.append(serialize_game(g, confirmed, reserve))
    return result


@router.get("/{game_id}")
async def get_game_detail(
    game_id: str,
    settings: Settings = Depends(get_settings),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    participants = await part_repo.list_by_game(game_id)
    payments = await pay_repo.list_by_game(game_id) if game.get("status") in ("payment_collection", "closed") else []
    pay_map = {str(p["participant_id"]): p for p in payments}

    confirmed_count = sum(1 for p in participants if p.get("status") == "confirmed")
    reserve_count = sum(1 for p in participants if p.get("status") == "reserve")

    serialized = serialize_game(game, confirmed_count, reserve_count)
    serialized["participants"] = [
        serialize_participant(p, pay_map.get(str(p["_id"])))
        for p in participants
    ]
    settings_repo = SettingsRepository(db)
    default_details = await settings_repo.get_default_payment_details()
    game_details = game.get("payment_details") or {}
    serialized["payment_details"] = {
        "card_number": game_details.get("card_number") or default_details.get("card_number", ""),
        "recipient": game_details.get("recipient") or default_details.get("recipient", ""),
    }
    return serialized


@router.post("/{game_id}/join")
async def join_game(
    game_id: str,
    user: dict = Depends(get_current_user),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    user_repo = UserRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if game.get("status") in {"cancelled", "closed", "registration_closed", "game_started", "finished", "payment_collection"}:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    first_name = user.get("first_name", "")
    last_name = user.get("last_name")
    username = user.get("username")

    if last_name is None:
        try:
            user_doc = await user_repo.get_by_telegram_id(user["telegram_id"])
            if user_doc:
                last_name = user_doc.get("last_name")
                if not first_name:
                    first_name = user_doc.get("first_name", "")
                if not username:
                    username = user_doc.get("username")
        except Exception:
            pass

    tg_user = UserProxy(
        telegram_id=user["telegram_id"],
        first_name=first_name,
        username=username,
        last_name=last_name,
    )

    should_notify = bool(get_bot() and get_group_card_entries(game))
    was_active = False
    if should_notify:
        before_participants = await _safe_list_participants(part_repo, game_id)
        if before_participants is not None:
            existing = next(
                (p for p in before_participants if p.get("type") == "player" and p.get("telegram_id") == user["telegram_id"]),
                None,
            )
            was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))

    participant = await part_repo.join_player(game, tg_user)
    trigger_sync(game_id)
    if not was_active and should_notify:
        actor_name = participant.get("display_name") or _user_display_name(user, tg_user)
        trigger_activity_notification(
            game_id,
            "join",
            actor_name=actor_name,
            result_status=participant.get("status"),
        )

    return {
        "status": participant["status"],
        "position": participant.get("position"),
        "display_name": participant.get("display_name"),
    }


@router.post("/{game_id}/leave")
async def leave_game(
    game_id: str,
    user: dict = Depends(get_current_user),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if game.get("status") in {"cancelled", "closed", "registration_closed", "game_started", "finished", "payment_collection"}:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    first_name = user.get("first_name", "")
    last_name = user.get("last_name")
    username = user.get("username")

    tg_user = UserProxy(
        telegram_id=user["telegram_id"],
        first_name=first_name,
        username=username,
        last_name=last_name,
    )

    should_notify = bool(get_bot() and get_group_card_entries(game))
    before_participants = await _safe_list_participants(part_repo, game_id) if should_notify else None
    existing = None
    was_active = False
    if before_participants is not None:
        existing = next(
            (p for p in before_participants if p.get("type") == "player" and p.get("telegram_id") == user["telegram_id"]),
            None,
        )
        was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))

    await part_repo.decline_player(game_id, tg_user)
    trigger_sync(game_id)

    if was_active and should_notify:
        after_participants = await _safe_list_participants(part_repo, game_id) or []
        promoted = find_promoted_participants(before_participants or [], after_participants)
        actor_name = (existing.get("display_name") if existing else None) or _user_display_name(user, tg_user)
        trigger_activity_notification(
            game_id,
            "decline",
            actor_name=actor_name,
            promoted_names=[p["display_name"] for p in promoted],
        )

    return {"status": "declined"}


@router.post("/{game_id}/friends")
async def add_friend(
    game_id: str,
    req: FriendRequest,
    user: dict = Depends(get_current_user),
):
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    if not req.friend_name.strip():
        raise HTTPException(status_code=400, detail="Friend name cannot be empty")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    if game.get("status") in {"cancelled", "closed", "registration_closed", "game_started", "finished", "payment_collection"}:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    if not game.get("friends_allowed"):
        raise HTTPException(status_code=400, detail="Friends registration is not allowed yet")

    # Friends limit: max 3 per user
    count = await part_repo.count_friends_by_user(game_id, user["telegram_id"])
    if count >= 3:
        raise HTTPException(status_code=400, detail="Maximum 3 friends allowed per participant")

    friend = await part_repo.add_friend(game, user["telegram_id"], req.friend_name)
    updated_game = await game_repo.get(game_id)
    bot = get_bot()
    if bot and updated_game:
        await update_game_message(bot, updated_game)
    trigger_sync(game_id)
    target_game = updated_game or game
    if bot and get_group_card_entries(target_game):
        trigger_activity_notification(
            game_id,
            "add_friend",
            actor_name=_user_display_name(user),
            friend_name=friend.get("display_name") or req.friend_name.strip(),
            result_status=friend.get("status"),
        )

    return serialize_participant(friend)


@router.delete("/{game_id}/friends/{participant_id}")
async def remove_friend(
    game_id: str,
    participant_id: str,
    user: dict = Depends(get_current_user),
):
    try:
        ObjectId(game_id)
        ObjectId(participant_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid ID")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    if game.get("status") in {"cancelled", "closed", "registration_closed", "game_started", "finished", "payment_collection"}:
        raise HTTPException(status_code=400, detail="Action not permitted in current game status")

    should_notify_pre = bool(get_bot() and get_group_card_entries(game))
    before_participants = await _safe_list_participants(part_repo, game_id) if should_notify_pre else None
    friend_doc = (
        next((p for p in before_participants if str(p["_id"]) == str(participant_id)), None)
        if before_participants is not None
        else None
    )

    success = await part_repo.cancel_friend(game_id, participant_id, user["telegram_id"])
    if not success:
        raise HTTPException(status_code=404, detail="Friend participant not found or not owned by user")

    updated_game = await game_repo.get(game_id)
    bot = get_bot()
    if bot and updated_game:
        await update_game_message(bot, updated_game)
    trigger_sync(game_id)

    target_game = updated_game or game
    if bot and get_group_card_entries(target_game):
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
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    pay_repo = PaymentRepository(db)
    is_admin_user = user.get("role") == "admin"

    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    if game.get("status") != "payment_collection":
        raise HTTPException(status_code=400, detail="Сбор оплат не активен")

    if req.payment_method is not None:
        if req.participant_id:
            try:
                ObjectId(req.participant_id)
            except Exception:
                raise HTTPException(status_code=400, detail="Invalid participant_id")
            res = await pay_repo.toggle_payment_method(
                game_id=game_id,
                participant_id=req.participant_id,
                payment_method=req.payment_method,
                actor_telegram_id=user["telegram_id"],
                is_admin=is_admin_user,
            )
        else:
            res = await pay_repo.toggle_payment_by_user(
                game_id=game_id,
                telegram_id=user["telegram_id"],
                payment_method=req.payment_method,
            )

        if not res.get("ok"):
            reason = res.get("reason")
            if reason == "not_found":
                raise HTTPException(status_code=404, detail="Participant not found")
            if reason == "not_played":
                raise HTTPException(status_code=403, detail="Оплата не требуется: участник отмечен как «Не играл»")
            if reason == "forbidden":
                raise HTTPException(status_code=403, detail="Not authorized")
            raise HTTPException(status_code=400, detail="Invalid payment method")

        if res.get("action") == "cancelled":
            await game_repo.reset_all_paid_notified(game_id)

        trigger_sync(game_id)
        bot = get_bot()
        if bot and res.get("status") == "paid":
            try:
                from app.bot.handlers import check_and_notify_all_paid
                import asyncio
                asyncio.create_task(check_and_notify_all_paid(bot, game_id))
            except Exception:
                pass
        return {
            "status": res["status"],
            "payment_method": res["payment_method"],
            "action": res["action"],
        }

    # Backward-compatible flow when only `status` is supplied
    if req.status not in {"paid", "not_played"}:
        raise HTTPException(status_code=400, detail="Invalid status: must be 'paid' or 'not_played'")

    if req.status == "not_played" and not is_admin_user:
        raise HTTPException(status_code=403, detail="Статус «Не играл» выставляет только организатор")

    if req.participant_id:
        success = await pay_repo.mark_by_participant_id(
            game_id=game_id,
            participant_id=req.participant_id,
            status=req.status,
            actor_telegram_id=user["telegram_id"],
            is_admin=is_admin_user,
        )
        if not success:
            raise HTTPException(status_code=403, detail="Not authorized or participant not found")
    else:
        if req.status == "paid":
            success = await pay_repo.mark_paid_by_user(game_id, user["telegram_id"])
            if not success:
                raise HTTPException(status_code=404, detail="Participant not found")
        else:
            raise HTTPException(status_code=403, detail="Статус «Не играл» выставляет только организатор")

    trigger_sync(game_id)
    bot = get_bot()
    if bot:
        try:
            from app.bot.handlers import check_and_notify_all_paid
            import asyncio
            asyncio.create_task(check_and_notify_all_paid(bot, game_id))
        except Exception:
            pass
    return {
        "status": req.status,
        "payment_method": "card" if req.status == "paid" else None,
        "action": "paid" if req.status == "paid" else req.status,
    }
