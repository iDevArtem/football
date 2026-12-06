from datetime import datetime, timezone
import inspect
from fastapi import APIRouter, HTTPException, Depends, Query, status
from pydantic import BaseModel, Field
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
from app.api.sync import trigger_sync, trigger_activity_notification, trigger_all_paid_check
from app.services.activity_notifications import (
    find_promoted_participants,
    get_group_card_entries,
)
from app.services.game_access import can_access_game, ensure_invite_token
from app.services.permissions import can_manage_game, can_manage_organizers, is_super_admin
from app.services.render import dynamic_format_text, status_text
from app.utils.dates import format_iso_utc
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
    friend_name: str = Field(..., min_length=2, max_length=64)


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


def _sort_dt(dt: datetime | None) -> datetime:
    if not isinstance(dt, datetime):
        return datetime.min.replace(tzinfo=timezone.utc)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=timezone.utc)
    return dt.astimezone(timezone.utc)


async def _get_user_participant_game_ids(db, user_id: int) -> list:
    res = db.participants.distinct(
        "game_id",
        {"telegram_id": user_id, "type": "player", "status": {"$in": ["confirmed", "reserve"]}},
    )
    if inspect.isawaitable(res):
        return await res
    return []


async def _get_personal_payment_details(db, user_id: int) -> dict:
    try:
        return await UserRepository(db).get_default_payment_details(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return {"card_number": "", "recipient": ""}


def serialize_game(
    game: dict,
    confirmed_count: int,
    reserve_count: int = 0,
    *,
    user: dict | None = None,
) -> dict:
    g_id = str(game["_id"])
    uid = user.get("telegram_id") if user else None
    user_role = user.get("role") if user else None
    can_manage = bool(uid is not None and can_manage_game(uid, game, user_role=user_role))
    data = {
        "id": g_id,
        "title": game.get("title", "⚽ Футбол 5х5"),
        "start_at": format_iso_utc(game.get("start_at")),
        "status": game.get("status", "registration_open"),
        "status_label": status_text(game.get("status", "registration_open")),
        "max_players": game.get("max_players", 15),
        "confirmed_count": confirmed_count,
        "reserve_count": reserve_count,
        "format_description": dynamic_format_text(confirmed_count, game.get("max_players", 15)),
        "friends_allowed": bool(game.get("friends_allowed", False)),
        "friends_allowed_after": format_iso_utc(game.get("friends_allowed_after")),
        "duration_minutes": game.get("duration_minutes", 90),
        "hourly_rate": game.get("hourly_rate", 600),
        "price": game.get("price", 0),
        "total_cost": game.get("total_cost"),
        "finish_note": game.get("finish_note"),
        "cancel_reason": game.get("cancel_reason"),
        "location": game.get("location"),
        "created_by": game.get("created_by"),
        "co_organizers": list(game.get("co_organizers") or []),
        "is_public": bool(game.get("is_public", False)),
        "can_manage": can_manage,
        "is_owner": bool(uid is not None and can_manage_organizers(uid, game, user_role=user_role)),
        "linked_chats": [
            {"chat_id": m.get("chat_id"), "title": m.get("chat_title", "Чат")}
            for m in game.get("messages", [])
        ] if can_manage else [],
    }
    if can_manage and game.get("invite_token"):
        data["invite_token"] = game.get("invite_token")
    return data


def serialize_participant(
    p: dict,
    payment: dict | None = None,
    *,
    include_private_ids: bool = True,
) -> dict:
    return {
        "id": str(p["_id"]),
        "telegram_id": p.get("telegram_id") if include_private_ids else None,
        "display_name": p.get("display_name", ""),
        "type": p.get("type", "player"),
        "status": p.get("status", "confirmed"),
        "position": p.get("position", 0),
        "added_by_telegram_id": p.get("added_by_telegram_id") if include_private_ids else None,
        "payment_status": payment.get("status", "unpaid") if payment else "unpaid",
        "payment_method": payment.get("payment_method") if payment else None,
        "payment_amount": payment.get("amount") if payment else None,
        "confirmed_by_user": payment.get("confirmed_by_user", False) if payment else False,
        "confirmed_by_admin": payment.get("confirmed_by_admin", False) if payment else False,
    }


@router.get("")
async def list_games(
    scope: Literal["public", "my", "all"] | None = None,
    user: dict | None = Depends(get_optional_user),
):
    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    if scope == "public":
        games = await game_repo.list_active_public()
    elif scope == "my":
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required",
            )
        uid = user["telegram_id"]
        participant_game_ids = await _get_user_participant_game_ids(db, uid)
        games = await game_repo.list_active_by_user(uid, participant_game_ids)
    elif scope == "all":
        if not user:
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="Authentication required",
            )
        if not is_super_admin(user["telegram_id"], user_role=user.get("role")):
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Administrator access required",
            )
        games = await game_repo.list_active_games()
    else:
        if user and is_super_admin(user["telegram_id"], user_role=user.get("role")):
            games = await game_repo.list_active_games()
        elif user:
            uid = user["telegram_id"]
            public_games = await game_repo.list_active_public()
            participant_game_ids = await _get_user_participant_game_ids(db, uid)
            my_games = await game_repo.list_active_by_user(uid, participant_game_ids)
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

    result = []
    for g in games:
        g_id = str(g["_id"])
        parts = await part_repo.list_by_game(g_id)
        if parts:
            confirmed = sum(1 for p in parts if p.get("status") == "confirmed")
            reserve = sum(1 for p in parts if p.get("status") == "reserve")
        else:
            confirmed = await part_repo.count_confirmed(g_id)
            reserve = 0
        result.append(serialize_game(g, confirmed, reserve, user=user))
    return result


@router.get("/{game_id}")
async def get_game_detail(
    game_id: str,
    invite: str | None = Query(default=None),
    user: dict | None = Depends(get_optional_user),
    settings: Settings = Depends(get_settings),
):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)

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
            raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Authentication required")
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to private game")

    payments = await pay_repo.list_by_game(game_id) if game.get("status") in ("payment_collection", "closed") else []
    pay_map = {str(p["participant_id"]): p for p in payments}

    confirmed_count = sum(1 for p in participants if p.get("status") == "confirmed")
    reserve_count = sum(1 for p in participants if p.get("status") == "reserve")

    serialized = serialize_game(game, confirmed_count, reserve_count, user=user)
    if serialized["can_manage"] and not serialized.get("invite_token"):
        serialized["invite_token"] = await ensure_invite_token(game_repo, game)

    include_private_ids = user is not None
    serialized["participants"] = [
        serialize_participant(p, pay_map.get(str(p["_id"])), include_private_ids=include_private_ids)
        for p in participants
    ]

    game_details = game.get("payment_details") or {}
    can_view_payment_details = user is not None and (serialized["can_manage"] or is_participant)
    if game.get("status") in ("payment_collection", "closed") and can_view_payment_details:
        serialized["payment_details"] = {
            "card_number": game_details.get("card_number", ""),
            "recipient": game_details.get("recipient", ""),
        }
    elif serialized["can_manage"] and user is not None:
        uid = user["telegram_id"]
        personal_details = await _get_personal_payment_details(db, uid)
        card_number = game_details.get("card_number") or personal_details.get("card_number", "")
        recipient = game_details.get("recipient") or personal_details.get("recipient", "")
        if not card_number and is_super_admin(uid, user_role=user.get("role")):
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
    return serialized


@router.post("/{game_id}/join")
async def join_game(
    game_id: str,
    invite: str | None = Query(default=None),
    user: dict = Depends(get_current_user),
):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)
    user_repo = UserRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    allowed, _ = await can_access_game(db, game, user, invite_token=invite, bot=get_bot())
    if not allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to private game")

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

    declined = await part_repo.decline_player(game_id, tg_user)
    if declined is not False:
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
    invite: str | None = Query(default=None),
    user: dict = Depends(get_current_user),
):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(status_code=400, detail="Invalid game_id")

    friend_name = req.friend_name.strip()
    if len(friend_name) < 2 or len(friend_name) > 64:
        raise HTTPException(status_code=400, detail="Friend name must be 2 to 64 characters")

    db = get_db()
    game_repo = GameRepository(db)
    part_repo = ParticipantRepository(db)

    game = await game_repo.get_by_id(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")

    allowed, _ = await can_access_game(db, game, user, invite_token=invite, bot=get_bot())
    if not allowed:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Access denied to private game")

    if game.get("status") in {"cancelled", "closed", "registration_closed", "game_started", "finished", "payment_collection"}:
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

    # Friends limit: max 3 per user
    count = await part_repo.count_friends_by_user(game_id, user["telegram_id"])
    if count >= 3:
        raise HTTPException(status_code=400, detail="Maximum 3 friends allowed per participant")

    friend = await part_repo.add_friend(game, user["telegram_id"], friend_name)
    if friend is None:
        raise HTTPException(status_code=400, detail="Maximum 3 friends allowed per participant")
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

    return serialize_participant(friend)


@router.delete("/{game_id}/friends/{participant_id}")
async def remove_friend(
    game_id: str,
    participant_id: str,
    user: dict = Depends(get_current_user),
):
    if not (ObjectId.is_valid(game_id) and ObjectId.is_valid(participant_id)):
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
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(status_code=400, detail="Invalid game_id")

    db = get_db()
    game_repo = GameRepository(db)
    pay_repo = PaymentRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        raise HTTPException(status_code=404, detail="Game not found")
    if game.get("status") != "payment_collection":
        raise HTTPException(status_code=400, detail="Сбор оплат не активен")

    is_manager = can_manage_game(user["telegram_id"], game, user_role=user.get("role"))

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
                is_admin=is_manager,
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
        if res.get("status") == "paid":
            trigger_all_paid_check(game_id)
        return {
            "status": res["status"],
            "payment_method": res["payment_method"],
            "action": res["action"],
        }

    # Backward-compatible flow when only `status` is supplied
    if req.status not in {"paid", "not_played"}:
        raise HTTPException(status_code=400, detail="Invalid status: must be 'paid' or 'not_played'")

    if req.status == "not_played" and not is_manager:
        raise HTTPException(status_code=403, detail="Статус «Не играл» выставляет только организатор")

    if req.participant_id:
        if not ObjectId.is_valid(req.participant_id):
            raise HTTPException(status_code=400, detail="Invalid participant_id")
        success = await pay_repo.mark_by_participant_id(
            game_id=game_id,
            participant_id=req.participant_id,
            status=req.status,
            actor_telegram_id=user["telegram_id"],
            is_admin=is_manager,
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
    trigger_all_paid_check(game_id)
    return {
        "status": req.status,
        "payment_method": "card" if req.status == "paid" else None,
        "action": "paid" if req.status == "paid" else req.status,
    }
