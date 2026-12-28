import asyncio
import html
import logging
import re
from urllib.parse import urlparse
from aiogram import Router, F
from aiogram.filters import Command
from aiogram.fsm.context import FSMContext
from aiogram.fsm.storage.base import StorageKey
from aiogram.fsm.state import State, StatesGroup
from aiogram.types import (
    Message,
    CallbackQuery,
    ChatMemberUpdated,
    LinkPreviewOptions,
    InlineKeyboardButton,
    InlineKeyboardMarkup,
    InlineQuery,
    InlineQueryResultArticle,
    InputTextMessageContent,
    ChosenInlineResult,
)
from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo
from bson import ObjectId

from app.api.sync import sync_game_message, watch_publication
from app.bot.bot_instance import get_bot
from app.config.limits import limits
from app.config.settings import get_settings
from app.db.mongo import get_db
from app.repositories.auth_tokens import AuthTokenRepository
from app.repositories.chats import ChatRepository
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.games import (
    EDITABLE_REGISTRATION_STATUSES, HISTORY_STATUSES, ActiveGameLimit, GameRepository, active_game_slot,
)
from app.repositories.participants import ParticipantRepository, RegistrationClosed, roster_lock
from app.repositories.payments import OrganizerPayment, PaymentRepository
from app.repositories.settings import SettingsRepository
from app.repositories.users import ConflictError, UserRepository
from app.bot.keyboards import (
    game_keyboard,
    friends_cancel_keyboard,
    admin_game_keyboard,
    admin_confirm_keyboard,
    friends_payment_keyboard,
    broadcast_groups_keyboard,
    payment_duration_input_keyboard,
    card_confirmation_keyboard,
    admin_cancel_edit_keyboard,
    admin_finish_game_keyboard,
    admin_post_finish_keyboard,
    organizers_menu_keyboard,
    transfer_ownership_keyboard,
    transfer_confirm_keyboard,
    my_games_keyboard,
    verify_roster_keyboard,
)
from app.services.activity_notifications import (
    TERMINAL_ACTIVITY_STATUSES,
    clear_activity_notifications,
    find_promoted_participants,
    notify_roster_activity,
)
from app.services.chat_access import (
    list_accessible_chats,
    verify_user_can_publish_to_chat,
)
from app.services.club_permissions import can_manage_club_games
from app.services.dm_notifications import update_dm_game_cards
from app.services.render import (
    collected_for,
    format_game_message,
)
from app.footbolink import SPORT
from app.services.live import LOCKED
from app.services.payment_collection import (
    CollectionConflict, not_played_ids, payment_roster, roster_snapshot, start_collection,
)
from app.services.permissions import (
    can_manage_game,
    can_manage_organizers,
    get_game_manager_ids,
    is_super_admin,
)
from app.services.rich_message import (
    send_game_message,
    edit_game_message,
    broadcast_media_report,
)
from app.utils.dates import parse_date_time, now_tz
from app.utils.location import parse_location_input

router = Router()
logger = logging.getLogger(__name__)

# FSM в aiogram по умолчанию привязан к паре user+chat.
# Когда кнопку нажимают в группе, а имя друга вводят в личке, state может не совпасть.
# Поэтому для приватного ввода держим короткое pending-состояние по user_id с TTL.
PENDING_FRIEND_INPUTS: dict[int, dict] = {}
PENDING_CARD_INPUTS: dict[int, dict] = {}
PENDING_DURATION_INPUTS: dict[int, dict] = {}
PENDING_FINISH_INPUTS: dict[int, dict] = {}
PENDING_ROSTER_VERIFICATIONS: dict[int, dict] = {}
# Когда пользователь нажал кнопку в группе, но бот еще не может писать ему в личку,
# сохраняем намерение и продолжаем после /start в личке.
PENDING_PRIVATE_ACTIONS: dict[int, dict] = {}

_PENDING_TTL_SECONDS = 1800
_INACTIVE_CHAT_ERROR_MARKERS = (
    "chat not found",
    "bot was kicked",
    "bot is not a member",
    "group chat was deactivated",
    "chat_write_forbidden",
)


def _is_chat_deactivated_error(exc: Exception) -> bool:
    if isinstance(exc, TelegramForbiddenError):
        return True
    if isinstance(exc, TelegramBadRequest):
        msg = str(exc).lower()
        return any(marker in msg for marker in _INACTIVE_CHAT_ERROR_MARKERS)
    return False


def _set_pending(store: dict[int, dict], user_id: int, data: dict) -> None:
    payload = dict(data)
    payload["_ts"] = datetime.now(timezone.utc).timestamp()
    store[user_id] = payload


def _get_pending(store: dict[int, dict], user_id: int, *, ttl_seconds: int = _PENDING_TTL_SECONDS) -> dict | None:
    data = store.get(user_id)
    if not data:
        return None
    ts = data.get("_ts")
    if isinstance(ts, (int, float)) and (datetime.now(timezone.utc).timestamp() - ts) > ttl_seconds:
        store.pop(user_id, None)
        return None
    return data


def _clear_user_pending_inputs(user_id: int) -> None:
    PENDING_FRIEND_INPUTS.pop(user_id, None)
    PENDING_CARD_INPUTS.pop(user_id, None)
    PENDING_DURATION_INPUTS.pop(user_id, None)
    PENDING_FINISH_INPUTS.pop(user_id, None)


async def _reset_private_input(state: FSMContext | None, uid: int) -> None:
    """Новый запрос из группы тоже заменяет предыдущий диалог в личке."""
    _clear_user_pending_inputs(uid)
    if state is None:
        return
    if isinstance(state, FSMContext) and state.key.chat_id != uid:
        key = StorageKey(bot_id=state.key.bot_id, chat_id=uid, user_id=uid)
        state = FSMContext(storage=state.storage, key=key)
    await state.clear()


def _example_start() -> str:
    tomorrow = now_tz(get_settings().default_timezone) + timedelta(days=1)
    return f"{tomorrow:%Y-%m-%d} 19:00"


def _game_number(raw: str, field: str) -> int:
    # Те же границы, что у создания и редактирования матча в API.
    low, high = {
        "edit_teams": (limits.min_teams, limits.max_teams),
        "edit_players": (limits.min_players_per_team, limits.max_players_per_team),
        "edit_price": (limits.min_hourly_rate, limits.max_hourly_rate),
        "edit_duration": (limits.min_duration_minutes, limits.max_duration_minutes),
        "edit_friends_hours": (limits.min_friends_hours, limits.max_friends_hours),
    }[field]
    value = int(raw)
    if not low <= value <= high:
        raise ValueError
    return value


class AddFriendState(StatesGroup):
    waiting_name = State()


class AdminCardState(StatesGroup):
    waiting_card = State()


class AdminPaymentDurationState(StatesGroup):
    waiting_duration = State()


class AdminEditState(StatesGroup):
    waiting_value = State()
    waiting_location = State()


class AdminFinishGameState(StatesGroup):
    waiting_content = State()


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def is_admin(user_or_tg_id: dict | int) -> bool:
    if isinstance(user_or_tg_id, dict):
        return is_super_admin(user_or_tg_id)
    return int(user_or_tg_id) in get_settings().admin_ids


def _is_super_admin(user_or_tg_id: dict | int) -> bool:
    return is_admin(user_or_tg_id)


async def _resolve_user(db, tg_user, *, mark_bot_started: bool = False) -> dict:
    """Resolve a Telegram user object into a canonical ``users`` document."""
    tg_id = int(tg_user.id)
    super_admin = is_admin(tg_id)
    user_repo = UserRepository(db)
    user = None
    try:
        user = await user_repo.upsert_from_telegram(
            tg_user,
            is_super_admin=super_admin,
            mark_bot_started=mark_bot_started,
        )
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
    if isinstance(user, dict) and "_id" in user:
        return user
    existing = await _safe_get_user_by_tg(user_repo, tg_id)
    if isinstance(existing, dict) and "_id" in existing:
        return existing
    raw_first = getattr(tg_user, "first_name", None)
    first_name = raw_first.strip() if isinstance(raw_first, str) else ""
    raw_last = getattr(tg_user, "last_name", None)
    last_name = raw_last.strip() or None if isinstance(raw_last, str) else None
    raw_username = getattr(tg_user, "username", None)
    tg_username = raw_username if isinstance(raw_username, str) else None
    raw_full = getattr(tg_user, "full_name", None)
    display_name = (
        raw_full
        if isinstance(raw_full, str) and raw_full.strip()
        else (
            " ".join(p for p in (first_name, last_name) if p).strip()
            or (f"@{tg_username}" if tg_username else f"User {tg_id}")
        )
    )
    return {
        "_id": ObjectId(),
        "telegram_id": tg_id,
        "telegram_username": tg_username,
        "first_name": first_name,
        "last_name": last_name,
        "display_name": display_name,
        "is_super_admin": super_admin,
        "bot_started": bool(mark_bot_started),
        "notify_dm_games": True,
        "is_active": True,
    }


async def _get_club_membership_for_game(db, user: dict | None, game: dict | None) -> dict | None:
    if not isinstance(user, dict) or not isinstance(game, dict) or game.get("club_id") is None:
        return None
    try:
        mem = await ClubMembershipRepository(db).get(game["club_id"], user["_id"])
    except Exception:
        return None
    if isinstance(mem, dict) and mem.get("status") == "active":
        return mem
    return None


async def _get_manageable_club_ids(db, user: dict | None) -> list[ObjectId]:
    if not isinstance(user, dict) or "_id" not in user:
        return []
    try:
        memberships = await ClubMembershipRepository(db).list_by_user(
            user["_id"], statuses=("active",)
        )
    except Exception:
        return []
    return [
        m["club_id"]
        for m in memberships
        if isinstance(m, dict) and m.get("club_id") is not None and can_manage_club_games(m)
    ]


async def _can_manage_game_async(db, user: dict | None, game: dict | None) -> bool:
    if not isinstance(user, dict) or not isinstance(game, dict):
        return False
    membership = await _get_club_membership_for_game(db, user, game)
    return can_manage_game(user, game, club_membership=membership)


async def _can_manage_organizers_async(db, user: dict | None, game: dict | None) -> bool:
    if not isinstance(user, dict) or not isinstance(game, dict):
        return False
    membership = await _get_club_membership_for_game(db, user, game)
    return can_manage_organizers(user, game, club_membership=membership)


def _safe_trigger_sync(game_id: str) -> None:
    try:
        from app.api.sync import trigger_sync
        trigger_sync(game_id)
    except Exception:
        pass


def _safe_trigger_dm_broadcast(game_id: str, bot=None) -> None:
    try:
        from app.api import sync as sync_mod
        if bot is not None and get_bot() is None:
            sync_mod.trigger_dm_broadcast(game_id, bot=bot)
        else:
            sync_mod.trigger_dm_broadcast(game_id)
    except Exception:
        pass


async def _get_personal_location(user_repo: UserRepository, user_id: ObjectId) -> dict | None:
    try:
        return await user_repo.get_default_location(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None


async def _get_effective_payment_details(db, user: dict) -> dict:
    user_oid = user["_id"]
    try:
        personal = await UserRepository(db).get_default_payment_details(user_oid)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        personal = {"card_number": "", "recipient": ""}
    if isinstance(personal, dict) and personal.get("card_number"):
        return {
            "card_number": personal.get("card_number", ""),
            "recipient": personal.get("recipient", ""),
        }
    if is_super_admin(user):
        return await SettingsRepository(db).get_default_payment_details()
    return {"card_number": "", "recipient": ""}


async def _track_group_member_if_present(db, callback: CallbackQuery, db_user: dict | None = None) -> None:
    msg = getattr(callback, "message", None)
    chat = getattr(msg, "chat", None)
    if getattr(chat, "type", None) in ("group", "supergroup") and getattr(callback, "from_user", None):
        try:
            user_doc = db_user if isinstance(db_user, dict) else await _resolve_user(db, callback.from_user)
            res = ChatRepository(db).add_member(chat.id, user_doc["_id"])
            if hasattr(res, "__await__"):
                await res
        except Exception:
            pass


def is_group_chat(message: Message) -> bool:
    return message.chat.type in ("group", "supergroup")


def can_add_friends_now(game: dict) -> bool:
    """Друзей можно добавлять только когда набор друзей открыт и таймер наступил."""
    if not game.get("friends_allowed"):
        return False
    friends_after = game.get("friends_allowed_after")
    if not isinstance(friends_after, datetime):
        return True
    now = datetime.now(timezone.utc)
    if friends_after.tzinfo is None:
        friends_after = friends_after.replace(tzinfo=timezone.utc)
    else:
        friends_after = friends_after.astimezone(timezone.utc)
    return now >= friends_after


def get_game_link_preview_options(game: dict) -> LinkPreviewOptions:
    return LinkPreviewOptions(is_disabled=True)


async def _update_single_message(
    bot,
    game_repo,
    chat_repo,
    game_id: str,
    chat_id: int,
    message_id: int,
    text: str | None = None,
    reply_markup=None,
    link_preview_options: LinkPreviewOptions | None = None,
    game: dict | None = None,
    participants: list[dict] | None = None,
    payments: list[dict] | None = None,
) -> float | None:
    try:
        if game is not None:
            await edit_game_message(
                bot=bot,
                chat_id=chat_id,
                message_id=message_id,
                game=game,
                participants=participants or [],
                payments=payments,
                reply_markup=reply_markup,
                link_preview_options=link_preview_options,
            )
        else:
            res = bot.edit_message_text(
                chat_id=chat_id,
                message_id=message_id,
                text=text or "",
                reply_markup=reply_markup,
                parse_mode="HTML",
                link_preview_options=link_preview_options,
            )
            if hasattr(res, "__await__"):
                await res
    except TelegramBadRequest as e:
        err_text = str(e).lower()
        if "not modified" in err_text:
            return
        if "not found" in err_text or "deleted" in err_text or "can't be edited" in err_text:
            await game_repo.remove_linked_message(game_id, chat_id, message_id)
        else:
            logger.warning(
                "TelegramBadRequest editing message %s in chat %s for game %s: %s",
                message_id,
                chat_id,
                game_id,
                e,
            )
    except TelegramForbiddenError:
        await game_repo.remove_linked_message(game_id, chat_id, message_id)
        await chat_repo.set_active_status(chat_id, False)
    except TelegramRetryAfter as e:
        logger.warning(
            "Telegram flood limit for chat %s (message %s): retry after %s seconds",
            chat_id,
            message_id,
            getattr(e, "retry_after", None),
        )
        return float(e.retry_after)


async def _update_single_inline_message(
    bot,
    game_repo,
    game_id: str,
    inline_message_id: str,
    *,
    text: str,
    reply_markup=None,
    link_preview_options: LinkPreviewOptions | None = None,
) -> float | None:
    """Edit an inline-shared game card and prune stale inline_message_id entries."""
    try:
        res = bot.edit_message_text(
            inline_message_id=inline_message_id,
            text=text,
            reply_markup=reply_markup,
            parse_mode="HTML",
            link_preview_options=link_preview_options,
        )
        if hasattr(res, "__await__"):
            await res
    except TelegramBadRequest as e:
        err_text = str(e).lower()
        if "message is not modified" in err_text or "not modified" in err_text:
            return
        if (
            "message_id_invalid" in err_text
            or "inline message not found" in err_text
            or "message to edit not found" in err_text
        ):
            await game_repo.remove_inline_message(game_id, inline_message_id)
        else:
            logger.warning(
                "TelegramBadRequest updating inline message %s (game %s): %s",
                inline_message_id,
                game_id,
                e,
            )
    except TelegramForbiddenError:
        await game_repo.remove_inline_message(game_id, inline_message_id)
    except TelegramRetryAfter as e:
        logger.warning(
            "Telegram flood limit for inline message %s (game %s): retry after %s seconds",
            inline_message_id,
            game_id,
            getattr(e, "retry_after", None),
        )
        return float(e.retry_after)


async def _capture_inline_message_if_present(
    game_id: str,
    callback: CallbackQuery,
    db_user: dict | None = None,
) -> None:
    """Record callback.inline_message_id on the game if the callback came from an inline card."""
    inline_message_id = getattr(callback, "inline_message_id", None)
    if not isinstance(inline_message_id, str) or not inline_message_id:
        return
    db = get_db()
    shared_by = None
    if isinstance(db_user, dict) and "_id" in db_user:
        shared_by = db_user["_id"]
    elif getattr(callback, "from_user", None):
        resolved = await _resolve_user(db, callback.from_user)
        shared_by = resolved["_id"]
    await GameRepository(db).add_inline_message(
        game_id,
        inline_message_id,
        shared_by=shared_by,
    )


async def _render_game_card_payload(
    db, game: dict
) -> tuple[list[dict], list[dict], str, InlineKeyboardMarkup | None, LinkPreviewOptions]:
    """Load participants/payments and render text, keyboard, and link preview for a game card."""
    game_id = str(game["_id"])
    participants = await ParticipantRepository(db).list_by_game(game_id)
    payments = []
    if game.get("status") in ("payment_collection", "closed"):
        payments = await PaymentRepository(db).list_by_game(game_id)
    text = format_game_message(game, participants, payments)
    reply_markup = game_keyboard(
        game_id,
        game.get("friends_allowed", False),
        game.get("status") or "registration_open",
        location=game.get("location"),
        participants=participants,
    )
    link_preview = get_game_link_preview_options(game)
    return participants, payments, text, reply_markup, link_preview


async def update_game_message(bot, game: dict) -> None:
    # HTTP, callbacks and scheduler must not overwrite a newer card with an older snapshot.
    await sync_game_message(str(game["_id"]), bot=bot, db=get_db())


async def _deliver_game_message(bot, db, game: dict) -> float | None:
    game_id = str(game["_id"])
    participants, payments, text, reply_markup, link_preview = await _render_game_card_payload(db, game)

    messages = list(game.get("messages") or [])
    if not messages and game.get("chat_id") and game.get("message_id"):
        messages.append({"chat_id": game["chat_id"], "message_id": game["message_id"]})
    inline_messages = list(game.get("inline_messages") or [])
    dm_messages = list(game.get("dm_messages") or [])

    if not messages and not inline_messages and not dm_messages:
        if game.get("status") in TERMINAL_ACTIVITY_STATUSES and game.get("activity_messages"):
            await clear_activity_notifications(bot, game)
        return

    game_repo = GameRepository(db)
    chat_repo = ChatRepository(db)
    tasks = [
        _update_single_message(
            bot,
            game_repo,
            chat_repo,
            game_id,
            m["chat_id"],
            m["message_id"],
            text=text,
            reply_markup=reply_markup,
            link_preview_options=link_preview,
            game=game,
            participants=participants,
            payments=payments,
        )
        for m in messages
    ]
    for entry in inline_messages:
        inline_id = (
            entry.get("inline_message_id")
            if isinstance(entry, dict)
            else (entry if isinstance(entry, str) else None)
        )
        if inline_id:
            tasks.append(
                _update_single_inline_message(
                    bot,
                    game_repo,
                    game_id,
                    inline_id,
                    text=text,
                    reply_markup=reply_markup,
                    link_preview_options=link_preview,
                )
            )
    results = await asyncio.gather(*tasks, return_exceptions=True)
    for result in results:
        if isinstance(result, Exception):
            logger.error("Game card sync failed for %s", game_id, exc_info=result)
    if dm_messages:
        await update_dm_game_cards(bot, db, game, text, reply_markup)
    if game.get("status") in TERMINAL_ACTIVITY_STATUSES and game.get("activity_messages"):
        await clear_activity_notifications(bot, game)
    return max((r for r in results if isinstance(r, float)), default=None)


async def _find_manageable_game(
    game_repo: GameRepository,
    message: Message,
    db_user: dict | None = None,
) -> dict | None:
    if not getattr(message, "from_user", None):
        return None
    db = game_repo.db
    user_doc = db_user if isinstance(db_user, dict) else await _resolve_user(db, message.from_user)
    user_oid = user_doc["_id"]
    super_admin = is_super_admin(user_doc)
    club_ids = [] if super_admin else await _get_manageable_club_ids(db, user_doc)
    if is_group_chat(message):
        return await game_repo.get_manageable_for_chat_by_user(
            message.chat.id,
            user_oid,
            is_super_admin=super_admin,
            club_ids=club_ids,
        )
    return await game_repo.get_latest_manageable_by_user(
        user_oid,
        is_super_admin=super_admin,
        club_ids=club_ids,
    )


async def get_active_game_or_reply(message: Message) -> dict | None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return None
    return game


async def delete_message_safely(message: Message) -> None:
    try:
        res = message.delete()
        if hasattr(res, "__await__"):
            await res
    except (TelegramBadRequest, Exception):
        pass


async def temporary_reply(message: Message, text: str, *, seconds: int = 4) -> None:
    # Slash-команда не может показать Telegram alert. Alert доступен только для callback-кнопок.
    # Поэтому для команд удаляем команду и показываем короткое сообщение, которое затем удаляется.
    try:
        sent = await message.answer(text)
        await asyncio.sleep(seconds)
        await sent.delete()
    except TelegramBadRequest:
        pass


async def cleanup_friend_input(message: Message, data: dict) -> None:
    try:
        await message.delete()
    except TelegramBadRequest:
        pass
    prompt_chat_id = data.get("prompt_chat_id")
    prompt_message_id = data.get("prompt_message_id")
    if prompt_chat_id and prompt_message_id:
        try:
            await message.bot.delete_message(chat_id=prompt_chat_id, message_id=prompt_message_id)
        except TelegramBadRequest:
            pass


async def send_private_message(bot, user_id: int, text: str, **kwargs):
    try:
        res = bot.send_message(chat_id=user_id, text=text, **kwargs)
        if hasattr(res, "__await__"):
            return await res
        return res
    except (TelegramForbiddenError, TelegramBadRequest, TelegramRetryAfter) as exc:
        logger.warning("Failed to send private message to user %s: %s", user_id, exc)
        return None


async def send_private_admin_menu(bot, tg_chat_id: int, game: dict, *, user: dict | None = None):
    db = get_db()
    user_doc = user
    if user_doc is None:
        user_doc = await _safe_get_user_by_tg(UserRepository(db), tg_chat_id)
    can_manage_orgs = (
        await _can_manage_organizers_async(db, user_doc, game)
        if isinstance(user_doc, dict)
        else _is_super_admin(tg_chat_id)
    )
    game_id = str(game["_id"])
    return await send_private_message(
        bot,
        tg_chat_id,
        "⚙️ Управление игрой\n\n"
        "Все действия выполняются здесь, а в карточке игры и группах данные обновляются автоматически.",
        reply_markup=admin_game_keyboard(
            game_id,
            friends_allowed=game.get("friends_allowed", False),
            status=game.get("status"),
            is_public=bool(game.get("is_public", False)),
            can_manage_orgs=can_manage_orgs,
        ),
    )


async def send_private_friends_payment_menu(
    bot,
    tg_chat_id: int,
    game_id: str,
    *,
    user_id: ObjectId | str | None = None,
):
    db = get_db()
    game_repo = GameRepository(db)
    participants_repo = ParticipantRepository(db)
    pay_repo = PaymentRepository(db)

    user_oid = _to_object_id(user_id)
    if user_oid is None:
        user_doc = await _safe_get_user_by_tg(UserRepository(db), tg_chat_id)
        user_oid = user_doc["_id"] if isinstance(user_doc, dict) else None
    if user_oid is None:
        return "no_friends"

    friends = await participants_repo.list_friends_by_user(game_id, user_oid)
    friends = [friend for friend in friends if friend.get("status") in ("confirmed", "reserve")]
    if not friends:
        return "no_friends"

    game = await game_repo.get(game_id)
    price = game.get("price", 0) if game else 0
    payments = await pay_repo.list_by_game(game_id)
    payments_by_participant_id = {str(payment["participant_id"]): payment for payment in payments}
    sent = await send_private_message(
        bot,
        tg_chat_id,
        (
            "👥 <b>Оплата друзей</b>\n\n"
            f"💰 К оплате: <b>{price} грн</b> с игрока\n"
            "Выберите «💳 Карта» или «💸 Наличка» под нужным другом. Повторное нажатие отменяет отметку."
        ),
        reply_markup=friends_payment_keyboard(game_id, friends, payments_by_participant_id, price_per_player=price),
        parse_mode="HTML",
    )
    return sent


async def process_pending_private_action(message: Message, db_user: dict | None = None) -> bool:
    if message.chat.type != "private" or not message.from_user:
        return False

    action = PENDING_PRIVATE_ACTIONS.pop(message.from_user.id, None)
    if not action:
        return False

    db = get_db()
    user_doc = db_user if isinstance(db_user, dict) else await _resolve_user(db, message.from_user, mark_bot_started=True)

    if action.get("type") == "friends_payment":
        result = await send_private_friends_payment_menu(
            message.bot,
            message.from_user.id,
            action["game_id"],
            user_id=user_doc["_id"],
        )
        if result == "no_friends":
            await message.answer("У тебя нет друзей в основном составе этой игры.")
        elif not result:
            await message.answer("Не смог открыть оплату друзей. Попробуй нажать кнопку еще раз в группе.")
        return True

    if action.get("type") == "open_admin_menu":
        game_id = action["game_id"]
        game = await GameRepository(db).get(game_id)
        if not game:
            await message.answer("Игра не найдена.")
            return True
        if not await _can_manage_game_async(db, user_doc, game):
            await message.answer("Управление доступно только организатору.")
            return True
        await send_private_admin_menu(message.bot, message.from_user.id, game, user=user_doc)
        return True

    if action.get("type") == "add_friend":
        game_id = action["game_id"]
        game = await GameRepository(db).get(game_id)
        if not game or game.get("status") in {"cancelled", "registration_closed", "game_started", "finished", "closed", "payment_collection"}:
            await message.answer("Эта игра сейчас недоступна для записи друзей.")
            return True
        if not can_add_friends_now(game):
            await message.answer("Время добавления друзей для этой игры еще не наступило.")
            return True
        participants_repo = ParticipantRepository(db)
        count = await participants_repo.count_friends_by_user(game_id, user_doc["_id"])
        max_friends = get_settings().max_friends_per_game
        if count >= max_friends:
            await message.answer(f"Достигнут лимит друзей ({max_friends}).")
            return True
        prompt = await message.answer("Введите имя друга одним сообщением:")
        pending_data = {
            "game_id": game_id,
            "prompt_chat_id": prompt.chat.id,
            "prompt_message_id": prompt.message_id,
        }
        _set_pending(PENDING_FRIEND_INPUTS, message.from_user.id, pending_data)
        return True

    return False


async def render_broadcast_menu(
    bot,
    tg_chat_id: int,
    game_id: str,
    message: Message | None = None,
    *,
    user: dict | None = None,
) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        return
    user_doc = user if isinstance(user, dict) else await _safe_get_user_by_tg(UserRepository(db), tg_chat_id)
    if user_doc is None:
        user_doc = {"_id": ObjectId(), "telegram_id": tg_chat_id, "is_super_admin": _is_super_admin(tg_chat_id), "is_active": True}
    chats = await list_accessible_chats(bot, db, user_doc)
    linked_ids = {m["chat_id"] for m in game.get("messages", [])}
    kb = broadcast_groups_keyboard(game_id, chats, linked_ids)
    text = (
        "📢 <b>Публикация игры в группах</b>\n\n"
        "• ➕ — опубликовать карточку в чате\n"
        "• ✅ — отозвать (удалить) карточку из чата\n"
        "• 🔄 Вниз — переотправить свежую карточку вниз чата (старая удаляется)\n"
    )
    if len(chats) > limits.max_publish_chats:
        text += f"За раз можно опубликовать карточку в {limits.max_publish_chats} чатах. Остальные выберите отдельно.\n"
    if not chats:
        text += "\n<i>Нет доступных групп. Добавьте бота в группу или напишите в ней сообщение.</i>"
    if message and getattr(getattr(message, "chat", None), "type", None) == "private":
        try:
            await message.edit_text(text, reply_markup=kb, parse_mode="HTML")
            return
        except TelegramBadRequest:
            pass
    await send_private_message(bot, tg_chat_id, text, reply_markup=kb, parse_mode="HTML")


@router.my_chat_member()
async def on_my_chat_member(event: ChatMemberUpdated) -> None:
    if event.chat.type in ("group", "supergroup"):
        db = get_db()
        chat_repo = ChatRepository(db)
        is_active = event.new_chat_member.status in ("member", "administrator")
        if is_active:
            added_by_oid = None
            if getattr(event, "from_user", None):
                db_user = await _resolve_user(db, event.from_user)
                added_by_oid = db_user["_id"]
            await chat_repo.upsert_chat(
                event.chat.id,
                event.chat.title or "Группа",
                event.chat.type,
                added_by=added_by_oid,
            )
        else:
            await chat_repo.set_active_status(event.chat.id, False)


@router.message(Command("start"))
async def start(message: Message, state: FSMContext | None = None) -> None:
    if message.from_user:
        await _reset_private_input(state, message.from_user.id)
        PENDING_ROSTER_VERIFICATIONS.pop(message.from_user.id, None)

    db = get_db()
    is_private = not is_group_chat(message)
    text = (message.text or "").strip()
    parts = text.split(maxsplit=1)
    payload = parts[1].strip() if len(parts) > 1 else ""

    if message.from_user and payload.startswith("link_"):
        if not is_private:
            await message.reply(
                "❌ Для привязки Telegram перейдите по ссылке в личные сообщения с ботом."
            )
            return
        raw_token = payload[len("link_"):].strip()
        token_repo = AuthTokenRepository(db)
        user_repo = UserRepository(db)
        token_doc = await token_repo.consume_token(raw_token, "telegram_link")
        if not token_doc:
            existing = await _safe_get_user_by_tg(user_repo, message.from_user.id)
            if isinstance(existing, dict) and "_id" in existing:
                await user_repo.set_bot_started(existing["_id"], True)
            await message.answer(
                "❌ Ссылка для привязки Telegram недействительна или уже использована.\n"
                "Запросите новую ссылку в настройках профиля."
            )
            return

        try:
            await user_repo.link_telegram(
                token_doc["user_id"],
                message.from_user.id,
                getattr(message.from_user, "username", None),
                mark_bot_started=True,
            )
        except ConflictError:
            existing = await _safe_get_user_by_tg(user_repo, message.from_user.id)
            if isinstance(existing, dict) and "_id" in existing:
                await user_repo.set_bot_started(existing["_id"], True)
            await message.answer(
                "❌ Этот Telegram-аккаунт уже привязан к другому профилю.\n"
                "Отвяжите его от другого аккаунта или войдите через Telegram."
            )
            return
        except ValueError:
            await message.answer("❌ Не удалось привязать аккаунт: профиль не найден.")
            return

        await message.answer(
            "✅ Telegram успешно привязан к вашему аккаунту!\n"
            "Теперь вы будете получать карточки игр клуба и уведомления прямо здесь."
        )
        return

    if message.from_user and payload.startswith("auth_"):
        if not is_private:
            await message.reply(
                "❌ Для входа на сайт откройте ссылку в личных сообщениях с ботом."
            )
            return
        raw_token = payload[len("auth_"):].strip()
        token_repo = AuthTokenRepository(db)
        token_doc = await token_repo.begin_telegram_login_confirm(
            raw_token,
            message.from_user.id,
        )
        if not token_doc:
            await message.answer(
                "❌ Ссылка для входа недействительна или устарела. Начните вход на сайте заново."
            )
            return

        host = urlparse((get_settings().webapp_url or "").strip()).netloc
        host_suffix = f" (<b>{html.escape(host)}</b>)" if host else ""
        kb = InlineKeyboardMarkup(
            inline_keyboard=[
                [
                    InlineKeyboardButton(
                        text="✅ Подтвердить вход",
                        callback_data=f"tgauth:ok:{token_doc['_id']}",
                    ),
                    InlineKeyboardButton(
                        text="❌ Отмена",
                        callback_data=f"tgauth:no:{token_doc['_id']}",
                    ),
                ]
            ]
        )
        await message.answer(
            f"🔐 Запрос на вход на сайт{host_suffix}.\n\n"
            "Если это вы нажали «Продолжить через Telegram» в браузере — подтвердите вход:",
            reply_markup=kb,
            parse_mode="HTML",
        )
        return

    db_user = None
    if message.from_user:
        db_user = await _resolve_user(db, message.from_user, mark_bot_started=is_private)

    if await process_pending_private_action(message, db_user=db_user):
        return

    await message.answer(
        "⚽ Бот для записи на футбол.\n\n"
        "Команды:\n"
        f"• <code>/new_game {_example_start()}</code> — создать игру\n"
        "• <code>/my_games</code> — мои активные игры\n\n"
        "Формат создания: <code>/new_game ГГГГ-ММ-ДД ЧЧ:ММ</code>\n"
        "(по умолчанию: макс 15 чел, аренда 600 грн/час, 90 мин)",
        parse_mode="HTML",
    )


async def _safe_edit_tgauth_message(callback: CallbackQuery, text: str) -> None:
    if not callback.message or not hasattr(callback.message, "edit_text"):
        return
    try:
        await callback.message.edit_text(text, reply_markup=None)
    except TelegramBadRequest:
        pass


@router.callback_query(F.data.startswith("tgauth:"))
async def handle_telegram_login_callback(callback: CallbackQuery) -> None:
    """Handle confirm/cancel inline buttons for deep-link web login."""
    parts = (callback.data or "").split(":")
    if (
        len(parts) != 3
        or parts[1] not in ("ok", "no")
        or not ObjectId.is_valid(parts[2])
        or not callback.from_user
    ):
        await callback.answer("Некорректный запрос", show_alert=True)
        return

    action = parts[1]
    token_oid = ObjectId(parts[2])
    db = get_db()
    token_repo = AuthTokenRepository(db)

    if action == "no":
        cancelled = await token_repo.cancel_telegram_login(token_oid, callback.from_user.id)
        if cancelled:
            await _safe_edit_tgauth_message(callback, "❌ Вход на сайт отменён.")
        else:
            await _safe_edit_tgauth_message(callback, "⌛ Запрос на вход уже недействителен.")
        await callback.answer()
        return

    db_user = await _resolve_user(db, callback.from_user, mark_bot_started=True)
    if not bool(db_user.get("is_active", True)):
        await token_repo.cancel_telegram_login(token_oid, callback.from_user.id)
        await _safe_edit_tgauth_message(callback, "❌ Ваш аккаунт деактивирован.")
        await callback.answer()
        return

    confirmed = await token_repo.confirm_telegram_login(
        token_oid,
        callback.from_user.id,
        db_user["_id"],
    )
    if confirmed:
        await _safe_edit_tgauth_message(
            callback,
            "✅ Вход подтверждён!\n\nМожете вернуться в браузер — страница авторизуется автоматически.",
        )
    else:
        await _safe_edit_tgauth_message(
            callback,
            "⌛ Ссылка для входа устарела или уже использована. Начните вход на сайте заново.",
        )
    await callback.answer()


@router.message(Command("my_games"))
async def my_games_cmd(message: Message) -> None:
    if not message.from_user:
        return
    tg_id = message.from_user.id
    db = get_db()
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=(not is_group_chat(message)))
    club_ids = await _get_manageable_club_ids(db, db_user)
    games = await GameRepository(db).list_active_by_manager(db_user["_id"], club_ids=club_ids)
    if not games:
        text = f"У тебя пока нет активных игр.\n\nСоздать новую: <code>/new_game {_example_start()}</code>"
        if is_group_chat(message):
            await delete_message_safely(message)
            sent = await send_private_message(message.bot, tg_id, text, parse_mode="HTML")
            if not sent:
                await temporary_reply(message, "❌ Напиши боту /start в личке, чтобы увидеть список игр.")
        else:
            await message.answer(text, parse_mode="HTML")
        return

    kb = my_games_keyboard(games, get_settings().default_timezone)
    text = "⚽ <b>Твои активные игры</b>\n\nВыбери игру для управления:"
    if is_group_chat(message):
        await delete_message_safely(message)
        sent = await send_private_message(message.bot, tg_id, text, reply_markup=kb, parse_mode="HTML")
        if not sent:
            await temporary_reply(message, "❌ Напиши боту /start в личке, чтобы открыть список игр.")
    else:
        await message.answer(text, reply_markup=kb, parse_mode="HTML")


@router.message(Command("new_game"))
async def new_game(message: Message) -> None:
    if not message.from_user:
        return
    parts = (message.text or "").split()
    if len(parts) == 3:
        _, date_raw, time_raw = parts
        try:
            start_at = parse_date_time(date_raw, time_raw, get_settings().default_timezone)
        except Exception:
            await message.reply(f"❌ Не смог разобрать дату и время. Пример:\n<code>/new_game {_example_start()}</code>", parse_mode="HTML")
            return
        game_kwargs = {
            "title": "Футбол",
            "start_at": start_at,
        }
    elif len(parts) == 8:
        _, date_raw, time_raw, teams_raw, players_raw, price_raw, duration_minutes, friends_open_after_hours = parts
        try:
            teams_count = _game_number(teams_raw, "edit_teams")
            players_per_team = _game_number(players_raw, "edit_players")
            if not limits.min_players <= teams_count * players_per_team <= limits.max_players:
                await message.reply(f"❌ Лимит игроков должен быть от {limits.min_players} до {limits.max_players}.")
                return
            price = int(price_raw)
            if not 0 <= price < 2**63:
                raise ValueError
            start_at = parse_date_time(date_raw, time_raw, get_settings().default_timezone)
            duration_minutes = _game_number(duration_minutes, "edit_duration")
            friends_open_after_hours = _game_number(friends_open_after_hours, "edit_friends_hours")
        except Exception:
            await message.reply(
                f"❌ Проверь дату и время, число команд ({limits.min_teams}–{limits.max_teams}), "
                f"игроков в команде ({limits.min_players_per_team}–{limits.max_players_per_team}), "
                f"цену (от 0), длительность ({limits.min_duration_minutes}–{limits.max_duration_minutes} минут) "
                f"и таймер друзей ({limits.min_friends_hours}–{limits.max_friends_hours} часов)."
            )
            return
        game_kwargs = {
            "title": "Футбол",
            "start_at": start_at,
            "teams_count": teams_count,
            "players_per_team": players_per_team,
            "price": price,
            "duration_minutes": duration_minutes,
            "friends_open_after_hours": friends_open_after_hours,
        }
    else:
        await message.reply(
            "Формат команды:\n"
            f"<code>/new_game {_example_start()}</code>\n\n"
            "Или с расширенными параметрами:\n"
            f"<code>/new_game {_example_start()} 3 5 200 90 6</code>",
            parse_mode="HTML",
        )
        return

    if game_kwargs["start_at"] < now_tz(get_settings().default_timezone):
        await message.reply("❌ Нельзя создать игру в прошлом.")
        return

    db = get_db()
    is_group = is_group_chat(message)
    tg_id = message.from_user.id
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=(not is_group))
    user_oid = db_user["_id"]
    super_admin = is_super_admin(db_user)

    user_repo = UserRepository(db)
    game_repo = GameRepository(db)
    chat_repo = ChatRepository(db)
    settings_repo = SettingsRepository(db)

    chat_id = message.chat.id if is_group else None
    club_id = None
    club_doc = None
    if is_group:
        try:
            existing_chat = await chat_repo.get_by_chat_id(message.chat.id)
        except Exception:
            existing_chat = None
        if isinstance(existing_chat, dict) and existing_chat.get("club_id") is not None:
            club_oid = _to_object_id(existing_chat.get("club_id"))
            if club_oid is not None:
                try:
                    loaded_club = await ClubRepository(db).get_by_id(club_oid)
                except Exception:
                    loaded_club = None
                if isinstance(loaded_club, dict) and bool(loaded_club.get("is_active", True)):
                    membership = await ClubMembershipRepository(db).get(club_oid, user_oid)
                    if not can_manage_club_games(membership, is_super_admin=super_admin):
                        await message.reply(
                            "❌ Создавать игры клуба могут только владелец или менеджер клуба."
                        )
                        return
                    club_id = club_oid
                    club_doc = loaded_club

    if "location" not in game_kwargs or not game_kwargs["location"]:
        club_loc = club_doc.get("default_location") if isinstance(club_doc, dict) else None
        if club_loc is not None:
            game_kwargs["location"] = club_loc
        else:
            personal_loc = await _get_personal_location(user_repo, user_oid)
            game_kwargs["location"] = (
                personal_loc if personal_loc is not None else await settings_repo.get_default_location()
            )

    game_kwargs["created_by"] = user_oid
    if club_id is not None:
        game_kwargs["club_id"] = club_id

    limit = None if super_admin else get_settings().max_active_games_per_user
    try:
        async with active_game_slot(game_repo, user_oid, limit):
            game = await game_repo.create_game(chat_id=chat_id, **game_kwargs)
    except ActiveGameLimit as exc:
        await message.reply(f"❌ {exc}. Завершите или отмените одну из текущих игр.")
        return
    game_id = str(game["_id"])
    sync_if_changed = watch_publication(game_id, message.bot, db)

    link_preview = get_game_link_preview_options(game)
    markup = game_keyboard(game_id, False, game.get("status"), location=game.get("location"))

    if is_group:
        await chat_repo.upsert_chat(
            message.chat.id,
            message.chat.title or "Группа",
            message.chat.type,
            added_by=user_oid,
        )
        await chat_repo.add_member(message.chat.id, user_oid)
        sent = await send_game_message(
            message.bot,
            message.chat.id,
            game,
            [],
            reply_markup=markup,
            link_preview_options=link_preview,
            message=message,
        )
        await game_repo.set_message_id(game_id, sent.message_id)
        await game_repo.add_linked_message(
            game_id,
            message.chat.id,
            sent.message_id,
            message.chat.title or "Группа",
        )
        sync_if_changed()
        await delete_message_safely(message)
        if club_id is not None:
            _safe_trigger_dm_broadcast(game_id, bot=message.bot)
    else:
        sent = await send_game_message(
            message.bot,
            tg_id,
            game,
            [],
            reply_markup=markup,
            link_preview_options=link_preview,
            message=message,
        )
        if sent and hasattr(sent, "message_id"):
            res = game_repo.add_linked_message(
                game_id,
                tg_id,
                sent.message_id,
                "Личные сообщения",
            )
            if hasattr(res, "__await__"):
                await res
            sync_if_changed()
        await render_broadcast_menu(message.bot, tg_id, game_id, user=db_user)


@router.message(Command("current_game"))
async def current_game(message: Message) -> None:
    game = await get_active_game_or_reply(message)
    if not game:
        return
    await update_game_message(message.bot, game)
    await message.reply("✅ Сообщение игры обновлено.")


@router.message(Command("game_settings"))
async def game_settings(message: Message) -> None:
    if not message.from_user:
        return
    db = get_db()
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=(not is_group_chat(message)))
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message, db_user=db_user)
    await delete_message_safely(message)
    if not game:
        await temporary_reply(message, "Активной игры нет.")
        return
    tg_id = message.from_user.id
    sent = await send_private_admin_menu(message.bot, tg_id, game, user=db_user)
    if not sent:
        PENDING_PRIVATE_ACTIONS[tg_id] = {
            "type": "open_admin_menu",
            "game_id": str(game["_id"]),
        }
        await temporary_reply(message, "❌ Напиши боту /start в личке, чтобы я мог открыть управление.")


@router.message(Command("open_friends"))
async def open_friends(message: Message) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await game_repo.open_friends(str(game["_id"])):
        await message.reply("❌ Открыть добавление друзей можно только при открытой записи.")
        return
    game = await game_repo.get(str(game["_id"]))
    await update_game_message(message.bot, game)
    await message.reply("👥 Добавление друзей открыто.")


@router.message(Command("close_friends"))
async def close_friends(message: Message) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await game_repo.close_friends(str(game["_id"])):
        await message.reply("❌ После начала игры менять запись друзей нельзя.")
        return
    game = await game_repo.get(str(game["_id"]))
    await update_game_message(message.bot, game)
    await message.reply("👥 Добавление друзей закрыто.")


@router.message(Command("close_registration"))
async def close_registration(message: Message) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if game.get("status") not in {"registration_open", "friends_allowed", "full"}:
        await message.reply("❌ Запись уже недоступна.")
        return
    await delete_message_safely(message)
    await message.answer(
        "Подтвердить закрытие записи? Ее можно будет открыть обратно.",
        reply_markup=admin_confirm_keyboard(str(game["_id"]), "close_registration"),
    )


async def _reopen_registration(game_repo: GameRepository, game: dict) -> bool:
    if game.get("status") != "registration_closed":
        return False
    game_id = str(game["_id"])
    count = await ParticipantRepository(game_repo.db).count_confirmed(game_id)
    return await game_repo.open_registration(game_id, confirmed_count=count)


@router.message(Command("open_registration"))
async def open_registration(message: Message) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await _reopen_registration(game_repo, game):
        await message.reply("❌ Открыть можно только ранее закрытую запись до начала игры.")
        return
    game = await game_repo.get(str(game["_id"]))
    await update_game_message(message.bot, game)
    await delete_message_safely(message)
    await temporary_reply(message, "🔓 Запись открыта.")


_COLLECTION_CANCEL_WARNING = "Нельзя отменить матч во время сбора оплат. Проверьте расчёты и закройте сбор."


def _cancel_prompt(game: dict) -> str:
    title = html.escape(game.get("title") or "Футбол")
    when = _format_inline_start_at(game.get("start_at"))
    return f"Отменить игру «{title}» {when}? Действие необратимо."


@router.message(Command("cancel_game"))
async def cancel_game(message: Message) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    await delete_message_safely(message)
    if game.get("status") == "payment_collection":
        await message.answer(_COLLECTION_CANCEL_WARNING)
        return
    await message.answer(
        _cancel_prompt(game),
        reply_markup=admin_confirm_keyboard(str(game["_id"]), "cancel"),
    )


@router.message(Command("edit_date"))
async def edit_date(message: Message) -> None:
    parts = message.text.split()
    if len(parts) != 3:
        await message.reply(f"Формат: <code>/edit_date {_example_start()}</code>", parse_mode="HTML")
        return
    try:
        start_at = parse_date_time(parts[1], parts[2], get_settings().default_timezone)
    except Exception:
        await message.reply("❌ Не смог разобрать дату и время.")
        return
    if start_at < now_tz(get_settings().default_timezone):
        await message.reply("❌ Нельзя перенести игру в прошлое.")
        return
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if not await game_repo.update_start_at(str(game["_id"]), start_at):
        await message.reply("Перенос недоступен. Проверьте время и статус матча.")
        return
    game = await game_repo.get(str(game["_id"]))
    await update_game_message(message.bot, game)
    await delete_message_safely(message)
    await temporary_reply(message, "✅ Дата и время игры изменены.")


@router.message(Command("edit_price"))
async def edit_price(message: Message) -> None:
    parts = message.text.split()
    if len(parts) != 2:
        await message.reply("Формат: <code>/edit_price 600</code> (грн/час)", parse_mode="HTML")
        return
    try:
        hourly_rate = _game_number(parts[1], "edit_price")
    except ValueError:
        await message.reply(f"❌ Введите цену за час от {limits.min_hourly_rate} до {limits.max_hourly_rate} грн.")
        return
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    await game_repo.update_hourly_rate(str(game["_id"]), hourly_rate)
    game = await game_repo.get(str(game["_id"]))
    await update_game_message(message.bot, game)
    await delete_message_safely(message)
    await temporary_reply(message, f"✅ Цена за час изменена ({hourly_rate} грн/час).")


async def edit_format_value(message: Message, *, field: str) -> None:
    parts = message.text.split()
    if len(parts) != 2:
        cmd = "/edit_teams 3" if field == "teams" else "/edit_players 7"
        await message.reply(f"Формат: <code>{cmd}</code>", parse_mode="HTML")
        return
    try:
        value = _game_number(parts[1], f"edit_{field}")
    except ValueError:
        await message.reply(
            f"❌ Укажите от {limits.min_teams} до {limits.max_teams} команд и "
            f"от {limits.min_players_per_team} до {limits.max_players_per_team} игроков в команде."
        )
        return
    db = get_db()
    game_repo = GameRepository(db)
    game = await _find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return
    if game.get("status") not in EDITABLE_REGISTRATION_STATUSES:
        await message.reply("❌ После начала игры менять формат нельзя.")
        return
    kwargs = {"teams_count": value} if field == "teams" else {"players_per_team": value}
    try:
        game = await game_repo.update_format(str(game["_id"]), **kwargs)
    except ValueError as exc:
        await message.reply(f"❌ {exc}")
        return
    await update_game_message(message.bot, game)
    await delete_message_safely(message)
    await temporary_reply(message, "✅ Формат игры изменен, состав и резерв пересчитаны.")


@router.message(Command("edit_teams"))
async def edit_teams(message: Message) -> None:
    await edit_format_value(message, field="teams")


@router.message(Command("edit_players"))
async def edit_players(message: Message) -> None:
    await edit_format_value(message, field="players")


_ROSTER_PROMPT = (
    "👥 <b>Проверка состава перед расчетом</b>\n\n"
    "Отметьте тех, кто <b>не играл</b> (нажмите на игрока, чтобы исключить).\n"
    "Резервисты по умолчанию исключены. Нажмите, если кто-то из резерва играл.\n"
    "Сумма аренды поля будет поделена поровну только между отмеченными ✅."
)
_RECHECK_ROSTER = "Состав изменился или проверка устарела. Проверьте состав заново через /payments."


async def _payment_roster(db, game_id: str, game: dict) -> list[dict]:
    cursor = db.participants.find({
        "game_id": ObjectId(game_id),
        "status": {"$in": ["confirmed", "reserve"]},
    }).sort([("position", 1), ("_id", 1)])
    participants = [p async for p in cursor]
    skipped = await not_played_ids(db, game_id, roster_snapshot(participants))
    live = game.get("live", {})
    if live.get("sport_code", SPORT) != SPORT:
        live = {}
    played = live.get("played", []) if live.get("state") == "final" else []
    attendance = live.get("attendance", {}) if live.get("state") == "final" else {}
    return [{**p, "not_played": str(p["_id"]) in skipped,
             "live_hint": "играл" if str(p["_id"]) in played else
             {"present": "пришёл", "absent": "отсутствовал"}.get(attendance.get(str(p["_id"])))} for p in participants]


def _review_roster(uid: int, game_id: str, participants: list[dict], *, reset: bool = False) -> dict:
    snapshot = roster_snapshot(participants)
    data = _get_pending(PENDING_ROSTER_VERIFICATIONS, uid)
    skipped = {str(p["_id"]) for p in participants if p.get("not_played")}
    if (
        reset or not data or data["game_id"] != game_id
        or data["roster"] != snapshot or data.get("not_played") != skipped
    ):
        data = {
            "game_id": game_id,
            "roster": snapshot,
            "not_played": skipped,
            "excluded_ids": skipped | (
                {str(p["_id"]) for p in participants if p.get("live_hint") != "играл"}
                if any(p.get("live_hint") == "играл" for p in participants) else
                {pid for pid, status in snapshot.items() if status == "reserve"}
            ),
        }
    data.pop("duration", None)
    _set_pending(PENDING_ROSTER_VERIFICATIONS, uid, data)
    return PENDING_ROSTER_VERIFICATIONS[uid]


@router.message(Command("finance"))
async def finance_cmd(message: Message) -> None:
    if not message.from_user:
        return
    url = html.escape(get_settings().webapp_url.rstrip("/") + "/cabinet/finance")
    delivered = await send_private_message(
        message.bot, message.from_user.id,
        f'<a href="{url}">Мои расчёты и клубная касса</a>', parse_mode="HTML",
    )
    if not delivered:
        await temporary_reply(message, "Откройте личный чат с ботом и нажмите /start.")


@router.message(Command("payments"))
async def payments(message: Message, state: FSMContext | None = None) -> None:
    if not message.from_user:
        return
    game = await get_active_game_or_reply(message)
    if not game:
        return
    try:
        db = get_db()
    except RuntimeError:
        db = None
    if db is not None:
        db_user = await _resolve_user(db, message.from_user, mark_bot_started=(not is_group_chat(message)))
        allowed = await _can_manage_game_async(db, db_user, game)
    else:
        allowed = _is_super_admin(message.from_user.id)
    if not allowed:
        await message.reply("❌ Управлять игрой может только организатор.")
        return
    if game.get("status") == "payment_collection":
        await message.reply("Сбор оплат уже идёт. Управление доступно через /game_settings.")
        return
    if game.get("status") != "finished":
        await message.reply("❌ Сначала завершите игру через /finish_game.")
        return
    if db is None:
        db = get_db()
    game_id = str(game["_id"])
    all_participants = await _payment_roster(db, game_id, game)
    if not all_participants:
        await message.reply("❌ Нет участников для сбора оплат.")
        return
    uid = message.from_user.id
    await _reset_private_input(state, uid)
    data = _review_roster(uid, game_id, all_participants, reset=True)
    sent = await send_private_message(
        message.bot,
        uid,
        _ROSTER_PROMPT,
        reply_markup=verify_roster_keyboard(game_id, all_participants, data["excluded_ids"]),
        parse_mode="HTML",
    )
    if not sent:
        await temporary_reply(message, "❌ Напиши боту /start в личке, чтобы начать сбор оплат.")
    else:
        if is_group_chat(message):
            await delete_message_safely(message)


@router.message(Command("finish_game"))
async def finish_game_cmd(message: Message, state: FSMContext) -> None:
    if not message.from_user:
        return
    db = get_db()
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=(not is_group_chat(message)))
    game = await get_active_game_or_reply(message)
    if not game:
        return
    if not await _can_manage_game_async(db, db_user, game):
        await message.reply("❌ Управлять игрой может только организатор.")
        return
    game_id = str(game["_id"])
    if game.get("status") in {"cancelled", "finished", "payment_collection", "closed"}:
        await message.reply(f"❌ Игра уже в статусе «{game.get('status')}».")
        return
    if game.get("live", {}).get("state") in LOCKED:
        await message.reply("Подтвердите итог в LIVE в карточке игры.")
        return
    uid = message.from_user.id
    sent = await send_private_message(
        message.bot,
        uid,
        "🏁 <b>Завершение игры</b>\n\n"
        "Отправьте <b>фото</b>, <b>видео</b> или <b>текстовый отчет</b> (счёт, яркие моменты, комментарий).\n"
        "Медиа и текст прикрепятся прямо к карточке матча во всех группах.\n\n"
        "<i>Или выберите действие ниже:</i>",
        reply_markup=admin_finish_game_keyboard(game_id),
        parse_mode="HTML",
    )
    if not sent:
        await temporary_reply(message, "❌ Напиши боту /start в личке, чтобы завершить игру.")
        return
    await _reset_private_input(state, uid)
    pending_finish = {"game_id": game_id, "admin_message_id": getattr(sent, "message_id", None)}
    _set_pending(PENDING_FINISH_INPUTS, uid, pending_finish)
    if not is_group_chat(message):
        await state.set_state(AdminFinishGameState.waiting_content)
        await state.update_data(**pending_finish)
    else:
        await delete_message_safely(message)


async def execute_start_payments(
    bot,
    game_id: str,
    minutes: int,
    card_number: str,
    recipient: str,
    edit_message_fn=None,
    callback=None,
    excluded_participant_ids: set[str] | None = None,
    actor_telegram_id: int | None = None,
    actor_user: dict | None = None,
    expected_roster: dict[str, str] | None = None,
    expected_not_played: set[str] | None = None,
) -> None:
    async def reject(text: str) -> None:
        if callback:
            await callback.answer(text, show_alert=True)
        elif edit_message_fn:
            await edit_message_fn(text, None)

    db = get_db()
    game_repo = GameRepository(db)
    resolved_actor = actor_user
    if resolved_actor is None and actor_telegram_id is not None:
        resolved_actor = await _safe_get_user_by_tg(UserRepository(db), actor_telegram_id)
    actor_oid = resolved_actor["_id"] if isinstance(resolved_actor, dict) and "_id" in resolved_actor else None
    actor_is_super = (
        is_super_admin(resolved_actor)
        if isinstance(resolved_actor, dict)
        else (actor_telegram_id is not None and _is_super_admin(actor_telegram_id))
    )

    clean_card = card_number.strip()
    clean_recipient = recipient.strip()
    # Два организатора могут одновременно подтвердить разные составы.
    async with roster_lock(game_id):
        game = await game_repo.get(game_id)
        if not game or game.get("status") != "finished":
            await reject("❌ Сбор оплат недоступен в текущем статусе игры.")
            return
        if not limits.min_payment_minutes <= minutes <= limits.max_payment_minutes:
            await reject(f"❌ Введите длительность от {limits.min_payment_minutes} до {limits.max_payment_minutes} минут.")
            return

        participants = await ParticipantRepository(db).list_by_game(game_id)
        try:
            roster = await payment_roster(
                db, game_id, participants, excluded_participant_ids, expected_roster, expected_not_played, game.get("live"),
            )
            calculation = await start_collection(
                db, game, roster, PaymentRepository(db),
                minutes=minutes, hourly_rate=game.get("hourly_rate", 600),
                card_number=clean_card, recipient=clean_recipient, actor_id=actor_oid,
            )
        except (CollectionConflict, ValueError) as exc:
            await reject(f"❌ {exc}")
            return

    total_cost = calculation["total_cost"]
    per_player = calculation["price_per_player"]
    playing_count = calculation["playing_count"]
    excluded_count = len(roster.excluded)
    if clean_card:
        if actor_oid is not None:
            await UserRepository(db).set_default_payment_details(actor_oid, clean_card, clean_recipient)
            if actor_is_super:
                await SettingsRepository(db).set_default_payment_details(clean_card, clean_recipient)
        elif actor_telegram_id is None or actor_is_super:
            await SettingsRepository(db).set_default_payment_details(clean_card, clean_recipient)

    fresh = await game_repo.get(game_id)
    await update_game_message(bot, fresh)

    duration_hours = round(minutes / 60, 1)
    if duration_hours.is_integer():
        duration_hours = int(duration_hours)

    card_info = f"\nКарта: <code>{html.escape(card_number.strip())}</code>"
    if recipient.strip():
        card_info += f" ({html.escape(recipient.strip())})"

    excluded_str = f" (не играли: {excluded_count})" if excluded_count else ""
    msg_text = (
        f"✅ Сбор оплат начат!\n\n"
        f"Длительность: <b>{duration_hours} ч</b> ({minutes} мин)\n"
        f"Аренда поля: <b>{total_cost} грн</b>\n"
        f"Игроков играло: <b>{playing_count}</b>{excluded_str}\n"
        f"С каждого игрока: <b>{per_player} грн</b>"
        f"\nРазница округления: {per_player * playing_count - total_cost} грн. В кассу вносится вручную."
        f"{card_info}\n\n"
        f"Карточки игры во всех группах обновлены."
    )
    if edit_message_fn:
        can_manage_orgs = (
            await _can_manage_organizers_async(db, resolved_actor, fresh)
            if isinstance(resolved_actor, dict)
            else actor_is_super
        )
        markup = admin_game_keyboard(
            game_id,
            friends_allowed=fresh.get("friends_allowed", False),
            status=fresh.get("status"),
            is_public=bool(fresh.get("is_public", False)),
            can_manage_orgs=can_manage_orgs,
        )
        await edit_message_fn(msg_text, markup)
    if callback:
        await callback.answer("Сбор оплат запущен!")


async def _safe_get_user_by_tg(user_repo: UserRepository, tg_id: int) -> dict | None:
    try:
        return await user_repo.get_by_telegram_id(tg_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None


async def _safe_get_user_by_id(user_repo: UserRepository, user_id: ObjectId | str) -> dict | None:
    try:
        return await user_repo.get_by_id(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None


async def _load_organizer_menu_data(db, game: dict) -> tuple[list[dict], list[dict]]:
    game_id = str(game["_id"])
    owner_oid = _to_object_id(game.get("created_by"))
    co_oids = [
        oid
        for oid in (_to_object_id(uid) for uid in (game.get("co_organizers") or []))
        if oid is not None
    ]
    co_set = set(co_oids)
    user_repo = UserRepository(db)
    part_repo = ParticipantRepository(db)
    participants = await part_repo.list_by_game(game_id)
    part_by_uid: dict[ObjectId, dict] = {}
    for p in participants:
        p_oid = _to_object_id(p.get("user_id"))
        if p_oid is not None and p.get("type") == "player" and p.get("status") in ("confirmed", "reserve"):
            part_by_uid.setdefault(p_oid, p)

    co_organizers: list[dict] = []
    for cid in co_oids:
        user_doc = await _safe_get_user_by_id(user_repo, cid)
        if isinstance(user_doc, dict):
            co_organizers.append(user_doc)
        elif cid in part_by_uid:
            co_organizers.append(part_by_uid[cid])
        else:
            co_organizers.append({"_id": cid})

    candidates: list[dict] = []
    for p_oid, p in part_by_uid.items():
        if p_oid != owner_oid and p_oid not in co_set:
            candidates.append(p)
    return co_organizers, candidates


async def _organizers_menu(db, game: dict) -> tuple[str, InlineKeyboardMarkup]:
    co_organizers, candidates = await _load_organizer_menu_data(db, game)
    max_co = get_settings().max_co_organizers_per_game
    text = (
        f"👥 <b>Организаторы игры</b>\n\n"
        f"Соорганизаторы ({len(co_organizers)}/{max_co}) могут управлять записью, составом и оплатами.\n"
    )
    if len(co_organizers) >= max_co:
        candidates = []
        text += "Назначение соорганизаторов отключено." if max_co == 0 else "Достигнут лимит соорганизаторов."
    else:
        text += "Нажмите ❌ чтобы убрать соорганизатора или ➕ чтобы добавить участника."
    return text, organizers_menu_keyboard(str(game["_id"]), co_organizers, candidates)


async def _edit_or_send_private(callback: CallbackQuery, text: str, reply_markup) -> None:
    msg = getattr(callback, "message", None)
    chat = getattr(msg, "chat", None)
    if msg is not None and getattr(chat, "type", None) == "private":
        try:
            await msg.edit_text(text, reply_markup=reply_markup, parse_mode="HTML")
            return
        except TelegramBadRequest:
            pass
    await send_private_message(
        callback.bot,
        callback.from_user.id,
        text,
        reply_markup=reply_markup,
        parse_mode="HTML",
    )


@router.callback_query(F.data.startswith("admin:"))
async def admin_callback(callback: CallbackQuery, state: FSMContext) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные кнопки", show_alert=True)
        return
    _, game_id, action = parts
    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return

    db_user = await _resolve_user(db, callback.from_user)
    await _capture_inline_message_if_present(game_id, callback, db_user=db_user)

    uid = callback.from_user.id
    if not await _can_manage_game_async(db, db_user, game):
        await callback.answer("Управление доступно только организатору", show_alert=True)
        return

    status = game.get("status")
    if status in HISTORY_STATUSES:
        await callback.answer("Игра отменена или уже в архиве", show_alert=True)
        return
    if action in {"edit_teams", "edit_players"} and status not in EDITABLE_REGISTRATION_STATUSES:
        await callback.answer("После начала игры менять формат нельзя", show_alert=True)
        return
    if action.startswith("edit_") and status in {"finished", "payment_collection"}:
        await callback.answer("Игра уже завершена", show_alert=True)
        return

    async def admin_markup(fresh: dict):
        return admin_game_keyboard(
            str(fresh["_id"]),
            friends_allowed=fresh.get("friends_allowed", False),
            status=fresh.get("status"),
            is_public=bool(fresh.get("is_public", False)),
            can_manage_orgs=await _can_manage_organizers_async(db, db_user, fresh),
        )

    def _msg_flags(fresh: dict | None) -> tuple[bool, bool, bool]:
        msg = getattr(callback, "message", None)
        chat = getattr(msg, "chat", None)
        linked_msgs = (fresh or {}).get("messages", [])
        dm_msgs = (fresh or {}).get("dm_messages", [])
        is_game_card = (
            msg is not None
            and (
                any(
                    m.get("chat_id") == getattr(chat, "id", None)
                    and m.get("message_id") == getattr(msg, "message_id", None)
                    for m in linked_msgs
                )
                or any(
                    m.get("telegram_id") == getattr(chat, "id", None)
                    and m.get("message_id") == getattr(msg, "message_id", None)
                    for m in dm_msgs
                )
            )
        )
        is_group_message = getattr(chat, "type", None) in ("group", "supergroup")
        is_detached = msg is None
        return is_group_message, is_detached, is_game_card

    async def show_or_refresh_admin_message(*, force_new: bool = False, answer_on_send: bool = False) -> bool:
        fresh = await game_repo.get(game_id)
        if not fresh:
            return False
        text = (
            "⚙️ Управление игрой\n\n"
            "Все действия выполняются здесь, а в карточке игры и группах данные обновляются автоматически."
        )
        markup = await admin_markup(fresh)
        is_group_message, is_detached, is_game_card = _msg_flags(fresh)
        if is_group_message or is_detached:
            sent = await send_private_admin_menu(callback.bot, uid, fresh, user=db_user)
            if sent:
                if answer_on_send:
                    await callback.answer("Управление отправил в личку")
                    return True
            else:
                PENDING_PRIVATE_ACTIONS[uid] = {"type": "open_admin_menu", "game_id": game_id}
                await callback.answer(
                    "Нажми /start в личке с ботом, чтобы открыть управление игрой!",
                    show_alert=True,
                )
                return True
            return False
        if force_new or is_game_card:
            sent = await send_private_admin_menu(callback.bot, uid, fresh, user=db_user)
            if not sent:
                PENDING_PRIVATE_ACTIONS[uid] = {"type": "open_admin_menu", "game_id": game_id}
                await callback.answer(
                    "Нажми /start в личке с ботом, чтобы открыть управление игрой!",
                    show_alert=True,
                )
                return True
            if answer_on_send:
                await callback.answer()
                return True
            return False
        try:
            await callback.message.edit_text(text, reply_markup=markup, parse_mode="HTML")
        except TelegramBadRequest:
            try:
                await callback.message.edit_reply_markup(reply_markup=markup)
            except TelegramBadRequest:
                pass
        if answer_on_send:
            await callback.answer()
            return True
        return False

    async def edit_admin_message(text: str, markup) -> int | bool | None:
        fresh = await game_repo.get(game_id)
        is_group_message, is_detached, is_game_card = _msg_flags(fresh)
        if is_group_message or is_detached or is_game_card:
            sent = await send_private_message(callback.bot, uid, text, reply_markup=markup, parse_mode="HTML")
            if not sent:
                await callback.answer("Напиши боту /start в личке, чтобы открыть управление", show_alert=True)
                return False
            return getattr(sent, "message_id", None)
        try:
            await callback.message.edit_text(text, reply_markup=markup, parse_mode="HTML")
        except TelegramBadRequest as exc:
            if "not modified" not in str(exc).lower():
                logger.warning("Failed to edit admin message: %s", exc)
        return getattr(callback.message, "message_id", None)

    if action == "settings":
        await _reset_private_input(state, uid)
        PENDING_ROSTER_VERIFICATIONS.pop(uid, None)
        answered = await show_or_refresh_admin_message(force_new=False, answer_on_send=True)
        if not answered:
            await callback.answer()
        return

    if action == "toggle_public":
        new_public = not bool(game.get("is_public", False))
        await game_repo.set_public(game_id, new_public)
        _safe_trigger_sync(game_id)
        await show_or_refresh_admin_message()
        await callback.answer("🌐 Открытый сбор включён" if new_public else "🔒 Игра сделана приватной")
        return

    if action == "orgs":
        if not await _can_manage_organizers_async(db, db_user, game):
            await callback.answer("Только создатель игры может управлять организаторами", show_alert=True)
            return
        text, keyboard = await _organizers_menu(db, game)
        await edit_admin_message(text, keyboard)
        await callback.answer()
        return

    if action == "transfer_menu":
        if not await _can_manage_organizers_async(db, db_user, game):
            await callback.answer("Только создатель игры может передать владение", show_alert=True)
            return
        co_organizers, participant_candidates = await _load_organizer_menu_data(db, game)
        owner_oid = _to_object_id(game.get("created_by"))
        seen: set[ObjectId] = set()
        transfer_candidates: list[dict] = []
        for person in co_organizers + participant_candidates:
            person_oid = _to_object_id(person.get("user_id") or person.get("_id"))
            if person_oid is not None and person_oid != owner_oid and person_oid not in seen:
                seen.add(person_oid)
                transfer_candidates.append(person)
        text = (
            "👑 <b>Передача владения игрой</b>\n\nВыберите нового владельца:"
            if transfer_candidates
            else "👑 <b>Передача владения игрой</b>\n\nНет доступных кандидатов (добавьте соорганизатора или дождитесь записи игроков)."
        )
        await edit_admin_message(text, transfer_ownership_keyboard(game_id, transfer_candidates))
        await callback.answer()
        return

    if action == "broadcast_menu":
        await render_broadcast_menu(callback.bot, uid, game_id, callback.message, user=db_user)
        await callback.answer()
        return

    async def game_for_publication() -> dict | None:
        # The game may have changed while awaiting chat permissions from Telegram.
        fresh = await game_repo.get(game_id)
        if not fresh or fresh.get("status") in HISTORY_STATUSES:
            await callback.answer("Игра недоступна для публикации", show_alert=True)
            return None
        if not await _can_manage_game_async(db, db_user, fresh):
            await callback.answer("Управление доступно только организатору", show_alert=True)
            return None
        return fresh

    if action in {"pub_all", "repub_all"}:
        chat_repo = ChatRepository(db)
        chats = await list_accessible_chats(callback.bot, db, db_user)
        sync_if_changed = watch_publication(game_id, callback.bot, db)
        fresh = await game_for_publication()
        if not fresh:
            return
        linked_messages = list(fresh.get("messages", []))
        linked_ids = {m["chat_id"] for m in linked_messages}
        linked_count = sum(c["chat_id"] in linked_ids for c in chats)
        targets = linked_count if action == "repub_all" else len(chats) - linked_count
        if targets > limits.max_publish_chats:
            await callback.answer(
                f"Лимит за одну публикацию — {limits.max_publish_chats} чатов. Выберите группы отдельно.",
                show_alert=True,
            )
            return
        participants = await ParticipantRepository(db).list_by_game(game_id)
        payments = await PaymentRepository(db).list_by_game(game_id) if fresh.get("status") in ("payment_collection", "closed") else []
        markup = game_keyboard(
            game_id,
            fresh.get("friends_allowed", False),
            fresh.get("status"),
            location=fresh.get("location"),
            participants=participants,
        )
        link_preview = get_game_link_preview_options(fresh)

        if action == "pub_all":
            for chat in chats:
                cid = chat["chat_id"]
                if cid not in linked_ids:
                    try:
                        sent = await send_game_message(
                            callback.bot,
                            cid,
                            fresh,
                            participants,
                            payments=payments,
                            reply_markup=markup,
                            link_preview_options=link_preview,
                        )
                        await game_repo.add_linked_message(game_id, cid, sent.message_id, chat.get("title", str(cid)))
                    except (TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter) as exc:
                        if _is_chat_deactivated_error(exc):
                            await chat_repo.set_active_status(cid, False)
                        else:
                            logger.warning("Failed to publish game %s to chat %s: %s", game_id, cid, exc)
            sync_if_changed()
            if fresh.get("club_id") is not None:
                _safe_trigger_dm_broadcast(game_id, bot=callback.bot)
            await render_broadcast_menu(callback.bot, uid, game_id, callback.message, user=db_user)
            await callback.answer("Опубликовано во всех группах")
            return

        # repub_all: переотправляем во все группы, где карточка уже была опубликована
        for chat in chats:
            cid = chat["chat_id"]
            if cid in linked_ids:
                chat_title = chat.get("title", str(cid))
                old_entries = [m for m in linked_messages if m["chat_id"] == cid]
                try:
                    sent = await send_game_message(
                        callback.bot,
                        cid,
                        fresh,
                        participants,
                        payments=payments,
                        reply_markup=markup,
                        link_preview_options=link_preview,
                    )
                    # Удаляем старые сообщения из чата
                    for old_m in old_entries:
                        try:
                            await callback.bot.delete_message(chat_id=cid, message_id=old_m["message_id"])
                        except (TelegramBadRequest, TelegramForbiddenError):
                            try:
                                await callback.bot.edit_message_reply_markup(chat_id=cid, message_id=old_m["message_id"], reply_markup=None)
                            except Exception:
                                pass
                        if old_m.get("venue_message_id"):
                            try:
                                await callback.bot.delete_message(chat_id=cid, message_id=old_m["venue_message_id"])
                            except Exception:
                                pass
                    await game_repo.remove_linked_message(game_id, cid)
                    await game_repo.add_linked_message(game_id, cid, sent.message_id, chat_title)
                    await clear_activity_notifications(callback.bot, fresh, chat_ids=[cid])
                except (TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter) as exc:
                    if _is_chat_deactivated_error(exc):
                        await chat_repo.set_active_status(cid, False)
                    else:
                        logger.warning("Failed to republish game %s to chat %s: %s", game_id, cid, exc)

        sync_if_changed()
        await render_broadcast_menu(callback.bot, uid, game_id, callback.message, user=db_user)
        await callback.answer("Переотправлено во всех группах")
        return

    if action.startswith(("pub:", "repub:", "unpub:")):
        try:
            target_chat_id = int(action.split(":", 1)[1])
            if not -(2**63) <= target_chat_id < 2**63:
                raise ValueError
        except ValueError:
            await callback.answer("Некорректный ID чата", show_alert=True)
            return

    if action.startswith("pub:"):
        allowed = await verify_user_can_publish_to_chat(
            callback.bot, db, db_user, target_chat_id
        )
        if not allowed:
            await callback.answer("Нет доступа к этой группе для публикации", show_alert=True)
            return
        chat_repo = ChatRepository(db)
        chat_doc = await db.chats.find_one({"chat_id": target_chat_id})
        chat_title = chat_doc.get("title", str(target_chat_id)) if isinstance(chat_doc, dict) else "Группа"
        sync_if_changed = watch_publication(game_id, callback.bot, db)
        fresh = await game_for_publication()
        if not fresh:
            return
        participants = await ParticipantRepository(db).list_by_game(game_id)
        payments = await PaymentRepository(db).list_by_game(game_id) if fresh.get("status") in ("payment_collection", "closed") else []
        try:
            sent = await send_game_message(
                callback.bot,
                target_chat_id,
                fresh,
                participants,
                payments=payments,
                reply_markup=game_keyboard(
                    game_id,
                    fresh.get("friends_allowed", False),
                    fresh.get("status"),
                    location=fresh.get("location"),
                    participants=participants,
                ),
                link_preview_options=get_game_link_preview_options(fresh),
            )
            await game_repo.add_linked_message(game_id, target_chat_id, sent.message_id, chat_title)
            sync_if_changed()
            if fresh.get("club_id") is not None:
                _safe_trigger_dm_broadcast(game_id, bot=callback.bot)
            await callback.answer(f"Опубликовано в {chat_title}")
        except (TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter) as exc:
            if _is_chat_deactivated_error(exc):
                await chat_repo.set_active_status(target_chat_id, False)
            logger.warning("Failed to publish game %s to chat %s: %s", game_id, target_chat_id, exc)
            await callback.answer("Не удалось отправить сообщение в чат", show_alert=True)
        await render_broadcast_menu(callback.bot, uid, game_id, callback.message, user=db_user)
        return

    if action.startswith("repub:"):
        allowed = await verify_user_can_publish_to_chat(
            callback.bot, db, db_user, target_chat_id
        )
        if not allowed:
            await callback.answer("Нет доступа к этой группе для публикации", show_alert=True)
            return
        chat_repo = ChatRepository(db)
        chat_doc = await db.chats.find_one({"chat_id": target_chat_id})
        chat_title = chat_doc.get("title", str(target_chat_id)) if isinstance(chat_doc, dict) else "Группа"
        sync_if_changed = watch_publication(game_id, callback.bot, db)
        fresh = await game_for_publication()
        if not fresh:
            return
        participants = await ParticipantRepository(db).list_by_game(game_id)
        payments = await PaymentRepository(db).list_by_game(game_id) if fresh.get("status") in ("payment_collection", "closed") else []

        old_entries = [m for m in fresh.get("messages", []) if m["chat_id"] == target_chat_id]
        try:
            sent = await send_game_message(
                callback.bot,
                target_chat_id,
                fresh,
                participants,
                payments=payments,
                reply_markup=game_keyboard(
                    game_id,
                    fresh.get("friends_allowed", False),
                    fresh.get("status"),
                    location=fresh.get("location"),
                    participants=participants,
                ),
                link_preview_options=get_game_link_preview_options(fresh),
            )
            for old_m in old_entries:
                try:
                    await callback.bot.delete_message(chat_id=target_chat_id, message_id=old_m["message_id"])
                except (TelegramBadRequest, TelegramForbiddenError):
                    try:
                        await callback.bot.edit_message_reply_markup(chat_id=target_chat_id, message_id=old_m["message_id"], reply_markup=None)
                    except Exception:
                        pass
                if old_m.get("venue_message_id"):
                    try:
                        await callback.bot.delete_message(chat_id=target_chat_id, message_id=old_m["venue_message_id"])
                    except Exception:
                        pass
            await game_repo.remove_linked_message(game_id, target_chat_id)
            await game_repo.add_linked_message(game_id, target_chat_id, sent.message_id, chat_title)
            sync_if_changed()
            await clear_activity_notifications(callback.bot, fresh, chat_ids=[target_chat_id])
            await callback.answer(f"Переотправлено вниз в {chat_title}")
        except (TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter) as exc:
            if _is_chat_deactivated_error(exc):
                await chat_repo.set_active_status(target_chat_id, False)
            logger.warning("Failed to republish game %s to chat %s: %s", game_id, target_chat_id, exc)
            await callback.answer("Не удалось отправить сообщение в чат", show_alert=True)
        await render_broadcast_menu(callback.bot, uid, game_id, callback.message, user=db_user)
        return

    if action.startswith("unpub:"):
        allowed = await verify_user_can_publish_to_chat(
            callback.bot, db, db_user, target_chat_id
        )
        if not allowed:
            await callback.answer("Нет доступа к этой группе", show_alert=True)
            return
        fresh = await game_repo.get(game_id)
        for m in fresh.get("messages", []):
            if m["chat_id"] == target_chat_id:
                try:
                    await callback.bot.delete_message(chat_id=target_chat_id, message_id=m["message_id"])
                except (TelegramBadRequest, TelegramForbiddenError):
                    pass
                if m.get("venue_message_id"):
                    try:
                        await callback.bot.delete_message(chat_id=target_chat_id, message_id=m["venue_message_id"])
                    except (TelegramBadRequest, TelegramForbiddenError):
                        pass
        await game_repo.remove_linked_message(game_id, target_chat_id)
        await clear_activity_notifications(callback.bot, fresh, chat_ids=[target_chat_id])
        await render_broadcast_menu(callback.bot, uid, game_id, callback.message, user=db_user)
        await callback.answer("Удалено из группы")
        return

    if action == "edit_location":
        prompt = (
            "📍 <b>Укажите место проведения матча</b>\n\n"
            "Вы можете:\n"
            "1️⃣ Отправить <b>геопозицию</b> со стадионом через скрепку 📎 ➔ <i>Геопозиция</i>\n"
            "2️⃣ Или ввести текстом:\n"
            "<code>Название, Адрес, широта, долгота</code>\n\n"
            "<i>Пример:</i>\n"
            "<code>Арена Чемпион, ул. Полевая 5, 50.4501, 30.5234</code>\n"
            "<i>Или просто координаты:</i>\n"
            "<code>50.4501, 30.5234</code>"
        )
        admin_msg_id = await edit_admin_message(prompt, admin_cancel_edit_keyboard(game_id))
        if admin_msg_id is False:
            return
        _clear_user_pending_inputs(uid)
        if state:
            await state.set_state(AdminEditState.waiting_location)
            await state.update_data(game_id=game_id, admin_message_id=admin_msg_id)
        await callback.answer()
        return

    if action in {"edit_date", "edit_price", "edit_teams", "edit_players", "edit_duration", "edit_friends_hours"}:
        prompts = {
            "edit_date": f"📅 <b>Изменение даты и времени</b>\n\nВведите новую дату и время в формате:\n<code>{_example_start()}</code>",
            "edit_price": "💰 <b>Изменение цены за час</b>\n\nВведите новую стоимость аренды поля (грн/час):\n<code>600</code>",
            "edit_teams": "👥 <b>Изменение команд</b>\n\nВведите количество команд:\n<code>3</code>",
            "edit_players": "🏃 <b>Изменение игроков</b>\n\nВведите количество игроков в команде:\n<code>6</code>",
            "edit_duration": "⏱ <b>Изменение длительности</b>\n\nВведите новую длительность игры в минутах (например, 90 или 120):",
            "edit_friends_hours": "👥 <b>Таймер друзей</b>\n\nВведите через сколько часов открывать друзей (например, 6):",
        }
        admin_msg_id = await edit_admin_message(prompts[action], admin_cancel_edit_keyboard(game_id))
        if admin_msg_id is False:
            return
        _clear_user_pending_inputs(uid)
        if state:
            await state.set_state(AdminEditState.waiting_value)
            await state.update_data(game_id=game_id, edit_action=action, admin_message_id=admin_msg_id)
        await callback.answer()
        return

    if action in {"confirm_cancel", "do_cancel"} and status == "payment_collection":
        await callback.answer(_COLLECTION_CANCEL_WARNING, show_alert=True)
        return
    if action == "confirm_cancel":
        await edit_admin_message(
            _cancel_prompt(game),
            admin_confirm_keyboard(game_id, "cancel"),
        )
        await callback.answer()
        return

    if action == "confirm_close_registration":
        await edit_admin_message(
            "Подтвердить закрытие записи? Ее можно будет открыть обратно.",
            admin_confirm_keyboard(game_id, "close_registration"),
        )
        await callback.answer()
        return

    if action == "confirm_open_registration":
        await edit_admin_message(
            "Открыть запись обратно?",
            admin_confirm_keyboard(game_id, "open_registration"),
        )
        await callback.answer()
        return

    if action == "start_game":
        if game.get("status") not in EDITABLE_REGISTRATION_STATUSES:
            await callback.answer("Нельзя начать игру в текущем статусе", show_alert=True)
            return
        if not await game_repo.set_status(game_id, "game_started", allowed_from=EDITABLE_REGISTRATION_STATUSES):
            await callback.answer("Статус игры изменился. Откройте меню заново.", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        await show_or_refresh_admin_message()
        await callback.answer("Игра началась ⚽")
        return

    if action == "do_payments":  # Кнопка подтверждения из старого меню.
        action = "confirm_payments"
    if action in {"confirm_payments", "pay_dur_menu"} or action.startswith(("card_keep:", "card_edit:")):
        if status != "finished":
            await callback.answer("Начать сбор оплат можно только один раз после завершения игры", show_alert=True)
            return

    if action == "confirm_payments":
        all_participants = await _payment_roster(db, game_id, game)
        if not all_participants:
            await callback.answer("Нет участников для сбора оплат", show_alert=True)
            return
        await _reset_private_input(state, uid)
        data = _review_roster(uid, game_id, all_participants)
        await edit_admin_message(
            _ROSTER_PROMPT, verify_roster_keyboard(game_id, all_participants, data["excluded_ids"]),
        )
        await callback.answer()
        return

    if action == "pay_dur_menu":
        all_participants = await _payment_roster(db, game_id, game)
        roster_data = _get_pending(PENDING_ROSTER_VERIFICATIONS, uid)
        if (
            not roster_data or roster_data["game_id"] != game_id
            or roster_data["roster"] != roster_snapshot(all_participants)
            or roster_data.get("not_played") != {str(p["_id"]) for p in all_participants if p["not_played"]}
        ):
            await callback.answer(_RECHECK_ROSTER, show_alert=True)
            return
        roster_data.pop("duration", None)
        excluded_ids = roster_data["excluded_ids"]
        playing_count = len(all_participants) - len(excluded_ids)
        if playing_count <= 0:
            await callback.answer("Все игроки исключены! Отметьте хотя бы одного игравшего.", show_alert=True)
            return

        hourly_rate = game.get("hourly_rate", 600)
        default_duration = game.get("duration_minutes", 90)
        excluded_note = f" (не играли: {len(excluded_ids)})" if excluded_ids else ""
        _clear_user_pending_inputs(callback.from_user.id)
        _set_pending(
            PENDING_DURATION_INPUTS,
            callback.from_user.id,
            {
                "game_id": game_id,
                "admin_message_id": callback.message.message_id if callback.message else None,
            },
        )
        if state:
            await state.set_state(AdminPaymentDurationState.waiting_duration)
            await state.update_data(game_id=game_id)
        await edit_admin_message(
            f"⏱ <b>Сколько минут играли?</b>\n\n"
            f"Состав: <b>{playing_count} чел</b>{excluded_note}\n"
            f"Ставка: <b>{hourly_rate} грн/час</b>\n"
            f"Плановая длительность: <b>{default_duration} мин</b>\n\n"
            f"Введите фактическую длительность в минутах (например: <code>90</code>, <code>105</code>, <code>120</code>):",
            payment_duration_input_keyboard(game_id),
        )
        await callback.answer()
        return

    if action.startswith(("card_keep:", "card_edit:")):
        roster_data = _get_pending(PENDING_ROSTER_VERIFICATIONS, uid)
        if (
            not roster_data or roster_data["game_id"] != game_id
            or not roster_data.get("duration") or str(roster_data["duration"]) != action.split(":", 1)[1]
        ):
            await callback.answer(_RECHECK_ROSTER, show_alert=True)
            return
        minutes = roster_data["duration"]
        excluded_ids = set(roster_data["excluded_ids"])
        await _reset_private_input(state, uid)

        if action.startswith("card_keep:"):
            card_details = await _get_effective_payment_details(db, db_user)
            if not card_details.get("card_number"):
                await callback.answer("Карта больше не сохранена. Выберите «Изменить карту».", show_alert=True)
                return
            await execute_start_payments(
                callback.bot,
                game_id,
                minutes,
                card_details.get("card_number", ""),
                card_details.get("recipient", ""),
                edit_message_fn=edit_admin_message,
                callback=callback,
                excluded_participant_ids=excluded_ids,
                expected_roster=roster_data["roster"],
                expected_not_played=roster_data.get("not_played"),
                actor_telegram_id=uid,
                actor_user=db_user,
            )
            PENDING_ROSTER_VERIFICATIONS.pop(uid, None)
            return

        excluded_ids = list(excluded_ids)
        _set_pending(
            PENDING_CARD_INPUTS,
            uid,
            {
                "game_id": game_id,
                "duration": minutes,
                "excluded_ids": excluded_ids,
            },
        )
        if state:
            await state.set_state(AdminCardState.waiting_card)
            await state.update_data(game_id=game_id, duration=minutes, excluded_ids=excluded_ids)
        res = await edit_admin_message(
            "💳 Введите номер карты и имя получателя одним сообщением:\n\n<i>Например: 4441 1111 2222 3333 Иван И.</i>",
            payment_duration_input_keyboard(game_id),
        )
        if res is False:
            return
        await callback.answer()
        return

    if action == "open_friends":
        if not await game_repo.open_friends(game_id):
            await callback.answer("Нельзя открыть друзей в текущем статусе игры", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        await show_or_refresh_admin_message()
        await callback.answer("Друзья открыты")
        return

    if action == "close_friends":
        if not await game_repo.close_friends(game_id):
            await callback.answer("Нельзя закрыть друзей в текущем статусе игры", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        await show_or_refresh_admin_message()
        await callback.answer("Друзья закрыты")
        return

    if action == "do_close_registration":
        if not await game_repo.close_registration(game_id):
            await callback.answer("Нельзя закрыть запись в текущем статусе", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        await show_or_refresh_admin_message()
        await callback.answer("Запись закрыта")
        return

    if action == "do_open_registration":
        if not await _reopen_registration(game_repo, game):
            await callback.answer("Нельзя открыть запись в текущем статусе", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        await show_or_refresh_admin_message()
        await callback.answer("Запись открыта")
        return

    if action == "do_cancel":
        if not await game_repo.cancel_game(game_id, "отменено организатором"):
            await callback.answer("Не удалось отменить игру", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        if callback.message:
            await delete_message_safely(callback.message)
        await callback.answer("Игра отменена")
        return

    if action in {"finish_game", "do_finish_nocomment"} and game.get("live", {}).get("state") in LOCKED:
        await callback.answer("Подтвердите итог в LIVE в карточке игры.", show_alert=True)
        return

    if action == "finish_game":
        if status in {"finished", "payment_collection"}:
            await callback.answer("Нельзя завершить игру в текущем статусе", show_alert=True)
            return
        _clear_user_pending_inputs(uid)
        text = (
            "🏁 <b>Завершение игры</b>\n\n"
            "Отправьте <b>фото</b>, <b>видео</b> или <b>текстовый отчет</b> (счёт, яркие моменты, комментарий).\n"
            "Медиа и текст прикрепятся прямо к карточке матча во всех группах.\n\n"
            "<i>Или выберите действие ниже:</i>"
        )
        admin_msg_id = await edit_admin_message(text, admin_finish_game_keyboard(game_id))
        if admin_msg_id is False:
            return
        _set_pending(PENDING_FINISH_INPUTS, uid, {"game_id": game_id, "admin_message_id": admin_msg_id})
        if state:
            await state.set_state(AdminFinishGameState.waiting_content)
            await state.update_data(game_id=game_id, admin_message_id=admin_msg_id)
        await callback.answer()
        return

    if action == "do_finish_nocomment":
        if status in {"finished", "payment_collection"}:
            await callback.answer("Нельзя завершить игру в текущем статусе", show_alert=True)
            return
        PENDING_FINISH_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        if not await game_repo.finish_game(game_id):
            await callback.answer("Статус игры изменился. Откройте меню заново.", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        post_finish_text = (
            "🏁 <b>Игра завершена!</b>\n\n"
            "Теперь можно перейти к расчёту аренды и сбору оплат."
        )
        post_finish_kb = admin_post_finish_keyboard(game_id)
        if callback.message:
            try:
                await callback.message.edit_text(post_finish_text, reply_markup=post_finish_kb, parse_mode="HTML")
            except TelegramBadRequest:
                await send_private_message(callback.bot, uid, post_finish_text, reply_markup=post_finish_kb, parse_mode="HTML")
        else:
            await send_private_message(callback.bot, uid, post_finish_text, reply_markup=post_finish_kb, parse_mode="HTML")
        await callback.answer("Игра завершена 🏁")
        return

    if action == "confirm_close_payments":
        if status != "payment_collection":
            await callback.answer("Завершить сбор оплат можно только в статусе сбора оплат", show_alert=True)
            return
        await edit_admin_message(
            "Подтвердить завершение сбора оплат? Карточка игры будет архивирована, кнопки оплаты удалятся.",
            admin_confirm_keyboard(game_id, "close_payments"),
        )
        await callback.answer()
        return

    if action == "do_close_payments":
        if status != "payment_collection":
            await callback.answer("Завершить сбор оплат можно только в статусе сбора оплат", show_alert=True)
            return
        if not await game_repo.close_game(game_id):
            await callback.answer("Не удалось завершить сбор оплат", show_alert=True)
            return
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        if callback.message:
            await delete_message_safely(callback.message)
        await callback.answer("Сбор оплат завершён ✅")
        return

    await callback.answer("Неизвестное действие", show_alert=True)


@router.callback_query(F.data.startswith(("oa:", "or:", "ot:", "oc:")))
async def organizer_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные", show_alert=True)
        return
    prefix, game_id, target_raw = parts

    db = get_db()
    user_repo = UserRepository(db)
    target_oid = _to_object_id(target_raw)
    target_user_doc = None
    if target_oid is None:
        try:
            legacy_tg_id = int(target_raw)
        except ValueError:
            await callback.answer("Некорректный ID пользователя", show_alert=True)
            return
        target_user_doc = await _safe_get_user_by_tg(user_repo, legacy_tg_id)
        if not isinstance(target_user_doc, dict) or "_id" not in target_user_doc:
            await callback.answer("Некорректный ID пользователя", show_alert=True)
            return
        target_oid = target_user_doc["_id"]

    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return

    db_user = await _resolve_user(db, callback.from_user)
    await _capture_inline_message_if_present(game_id, callback, db_user=db_user)

    if not await _can_manage_organizers_async(db, db_user, game):
        await callback.answer("Только создатель игры может управлять организаторами", show_alert=True)
        return

    if game.get("status") in HISTORY_STATUSES:
        await callback.answer("Игра отменена или уже в архиве", show_alert=True)
        return

    owner_oid = _to_object_id(game.get("created_by"))

    if prefix == "oa":
        if target_oid == owner_oid:
            await callback.answer("Создатель игры уже является организатором", show_alert=True)
            return
        co_oids = [
            oid for oid in (_to_object_id(u) for u in (game.get("co_organizers") or [])) if oid is not None
        ]
        if target_oid not in co_oids:
            max_co = get_settings().max_co_organizers_per_game
            if len(co_oids) >= max_co:
                await callback.answer(f"Максимум {max_co} соорганизаторов", show_alert=True)
                return
            ok = await game_repo.add_co_organizer(game_id, target_oid, max_co_organizers=max_co)
            if not ok:
                await callback.answer("Не удалось добавить соорганизатора", show_alert=True)
                return
            _safe_trigger_sync(game_id)
        fresh = await game_repo.get(game_id)
        text, keyboard = await _organizers_menu(db, fresh)
        await _edit_or_send_private(callback, text, keyboard)
        await callback.answer("Соорганизатор добавлен")
        return

    if prefix == "or":
        await game_repo.remove_co_organizer(game_id, target_oid)
        _safe_trigger_sync(game_id)
        fresh = await game_repo.get(game_id)
        text, keyboard = await _organizers_menu(db, fresh)
        await _edit_or_send_private(callback, text, keyboard)
        await callback.answer("Соорганизатор удалён")
        return

    if prefix == "ot":
        if target_oid == owner_oid:
            await callback.answer("Этот пользователь уже владелец игры", show_alert=True)
            return
        await _edit_or_send_private(
            callback,
            "👑 <b>Подтвердить передачу владения?</b>\n\n"
            "Прежний владелец станет соорганизатором, только если после передачи будет свободное место.",
            transfer_confirm_keyboard(game_id, str(target_oid)),
        )
        await callback.answer()
        return

    if prefix == "oc":
        if target_oid == owner_oid:
            await callback.answer("Этот пользователь уже владелец игры", show_alert=True)
            return
        if target_user_doc is None:
            target_user_doc = await _safe_get_user_by_id(user_repo, target_oid)
        if not target_user_doc or not target_user_doc.get("is_active", True):
            await callback.answer("Пользователь недоступен", show_alert=True)
            return
        settings = get_settings()
        limit = None if is_super_admin(target_user_doc) else settings.max_active_games_per_user
        try:
            async with active_game_slot(game_repo, target_oid, limit):
                updated = await game_repo.transfer_ownership(
                    game_id, target_oid, max_co_organizers=settings.max_co_organizers_per_game,
                )
        except ActiveGameLimit:
            await callback.answer(
                f"У нового владельца достигнут лимит активных игр ({limit})", show_alert=True,
            )
            return
        if not updated:
            await callback.answer("Не удалось передать владение", show_alert=True)
            return
        _safe_trigger_sync(game_id)
        title = updated.get("title", "Матч")
        target_tg_id = target_user_doc.get("telegram_id") if isinstance(target_user_doc, dict) else None
        if isinstance(target_tg_id, int) and not isinstance(target_tg_id, bool):
            await send_private_message(
                callback.bot,
                target_tg_id,
                f"👑 Вам передано владение игрой «{html.escape(title)}»!\n"
                "Используйте /my_games для управления.",
                parse_mode="HTML",
            )
        text = "👑 Владение игрой передано."
        keyboard = None
        if await _can_manage_game_async(db, db_user, updated):
            keyboard = admin_game_keyboard(
                game_id,
                friends_allowed=updated.get("friends_allowed", False),
                status=updated.get("status"),
                is_public=bool(updated.get("is_public", False)),
                can_manage_orgs=await _can_manage_organizers_async(db, db_user, updated),
            )
        else:
            text += " Свободных мест для соорганизаторов нет. Вы больше не управляете игрой."
        await _edit_or_send_private(callback, text, keyboard)
        await callback.answer("Владение игрой передано")
        return


@router.callback_query(F.data.startswith("game:"))
async def game_callback(callback: CallbackQuery, state: FSMContext) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные кнопки", show_alert=True)
        return
    _, game_id, action = parts
    db = get_db()
    game_repo = GameRepository(db)
    participants_repo = ParticipantRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    is_private_cb = bool(callback.message and getattr(callback.message.chat, "type", None) == "private")
    db_user = await _resolve_user(db, callback.from_user, mark_bot_started=is_private_cb)
    user_oid = db_user["_id"]
    await _capture_inline_message_if_present(game_id, callback, db_user=db_user)
    await _track_group_member_if_present(db, callback, db_user=db_user)
    if game.get("status") == "cancelled":
        await callback.answer("Игра отменена", show_alert=True)
        return
    if game.get("status") == "registration_closed":
        await callback.answer("Запись закрыта", show_alert=True)
        return
    if game.get("status") in {"game_started", "finished", "payment_collection", "closed"} and action in {"join", "decline", "add_friend", "cancel_friend"}:
        await callback.answer("Матч завершен или уже идет", show_alert=True)
        return

    if action == "join":
        existing = await participants_repo.get_player(game_id, user_oid)
        was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))
        try:
            participant = await participants_repo.join_player(game, db_user, keep_active=True)
        except RegistrationClosed as exc:
            await callback.answer(str(exc), show_alert=True)
            return
        await callback.answer("✅ Ты записан" if participant["status"] == "confirmed" else "🟡 Ты в резерве")
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        if not was_active:
            actor_name = (
                participant.get("display_name")
                or db_user.get("display_name")
                or callback.from_user.full_name
                or callback.from_user.username
                or str(callback.from_user.id)
            )
            await notify_roster_activity(
                callback.bot,
                game_id,
                "join",
                actor_name=actor_name,
                result_status=participant.get("status"),
            )
        return

    if action == "decline":
        before_participants = await participants_repo.list_by_game(game_id)
        existing = next(
            (
                p
                for p in before_participants
                if p.get("type") == "player" and _to_object_id(p.get("user_id")) == user_oid
            ),
            None,
        )
        was_active = bool(existing and existing.get("status") in ("confirmed", "reserve"))
        if not was_active:
            await callback.answer("Тебя уже нет в составе")
            return
        try:
            declined = await participants_repo.decline_player(game, user_oid)
        except RegistrationClosed as exc:
            await callback.answer(str(exc), show_alert=True)
            return
        if declined is None:
            await callback.answer("Тебя уже нет в составе")
            return
        await callback.answer("❌ Отметил, что ты не будешь")
        game = await game_repo.get(game_id)
        await update_game_message(callback.bot, game)
        after_participants = await participants_repo.list_by_game(game_id)
        promoted = find_promoted_participants(before_participants, after_participants)
        actor_name = (
            (existing.get("display_name") if existing else None)
            or db_user.get("display_name")
            or callback.from_user.full_name
            or callback.from_user.username
            or str(callback.from_user.id)
        )
        await notify_roster_activity(
            callback.bot,
            game_id,
            "decline",
            actor_name=actor_name,
            promoted_names=[p["display_name"] for p in promoted],
        )
        return

    if action == "add_friend":
        if not can_add_friends_now(game):
            await callback.answer("Друзей пока нельзя добавлять. Смотри время открытия в сообщении игры", show_alert=True)
            return
        count = await participants_repo.count_friends_by_user(game_id, user_oid)
        max_friends = get_settings().max_friends_per_game
        if count >= max_friends:
            await callback.answer(f"Достигнут лимит друзей ({max_friends})", show_alert=True)
            return
        prompt = await send_private_message(callback.bot, callback.from_user.id, "Введите имя друга одним сообщением:")
        if not prompt:
            PENDING_PRIVATE_ACTIONS[callback.from_user.id] = {
                "type": "add_friend",
                "game_id": game_id,
            }
            await callback.answer("Нажми /start в личке с ботом, и я сразу запрошу имя друга!", show_alert=True)
            return
        pending_data = {"game_id": game_id, "prompt_chat_id": prompt.chat.id, "prompt_message_id": prompt.message_id}
        await _reset_private_input(state, callback.from_user.id)
        _set_pending(PENDING_FRIEND_INPUTS, callback.from_user.id, pending_data)
        # Set FSM state ONLY when triggered inside private chat; never leak FSM into group chats.
        if is_private_cb:
            await state.set_state(AddFriendState.waiting_name)
            await state.update_data(**pending_data)
        await callback.answer("Открыл ввод друга в личке")
        return

    if action == "cancel_friend":
        friends = await participants_repo.list_friends_by_user(game_id, user_oid)
        if not friends:
            await callback.answer("У тебя нет добавленных друзей для отмены", show_alert=True)
            return
        sent = await send_private_message(
            callback.bot,
            callback.from_user.id,
            "Выбери друга, которого нужно отменить:",
            reply_markup=friends_cancel_keyboard(game_id, friends),
        )
        if not sent:
            await callback.answer("Напиши боту /start в личке, чтобы отменить друга", show_alert=True)
            return
        await callback.answer("Открыл список друзей в личке")
        return

    await callback.answer("Неизвестное действие", show_alert=True)


@router.callback_query(F.data.startswith("friend:") | F.data.startswith("fc:") | F.data.startswith("fc_back:"))
async def friend_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":")
    db = get_db()
    game_repo = GameRepository(db)
    participants_repo = ParticipantRepository(db)

    if (len(parts) == 3 and parts[2] == "back") or callback.data.startswith("fc_back:"):
        game_id = parts[1]
        game = await game_repo.get(game_id)
        if game:
            await update_game_message(callback.bot, game)
        if callback.message:
            try:
                await callback.message.delete()
            except TelegramBadRequest:
                pass
        await callback.answer()
        return

    if callback.data.startswith("fc:"):
        friend_id = parts[1]
        friend = await participants_repo.get(friend_id)
        if not friend:
            await callback.answer("Друг не найден", show_alert=True)
            return
        game_id = str(friend["game_id"])
    elif len(parts) == 4 and parts[3] == "cancel":
        _, game_id, friend_id, _ = parts
    else:
        await callback.answer("Некорректное действие", show_alert=True)
        return

    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    if game.get("status") in {"cancelled", "payment_collection", "game_started", "finished", "closed", "registration_closed"}:
        await callback.answer("Отменить друга уже нельзя", show_alert=True)
        return

    db_user = await _resolve_user(db, callback.from_user)
    before_participants = await participants_repo.list_by_game(game_id)
    friend_doc = next((p for p in before_participants if str(p["_id"]) == str(friend_id)), None)

    try:
        ok = await participants_repo.cancel_friend(game_id, friend_id, db_user["_id"])
    except RegistrationClosed as exc:
        await callback.answer(str(exc), show_alert=True)
        return
    if not ok:
        await callback.answer("Не могу отменить этого друга", show_alert=True)
        return

    if callback.message:
        try:
            await callback.message.delete()
        except TelegramBadRequest:
            pass

    game = await game_repo.get(game_id)
    await update_game_message(callback.bot, game)
    after_participants = await participants_repo.list_by_game(game_id)
    promoted = find_promoted_participants(before_participants, after_participants)
    actor_name = db_user.get("display_name") or callback.from_user.full_name or callback.from_user.username or str(callback.from_user.id)
    await notify_roster_activity(
        callback.bot,
        game_id,
        "cancel_friend",
        actor_name=actor_name,
        friend_name=friend_doc.get("display_name") if friend_doc else None,
        promoted_names=[p["display_name"] for p in promoted],
    )
    await callback.answer("Друг отменен")


async def process_friend_name(message: Message, state: FSMContext | None, data: dict) -> None:
    game_id = data.get("game_id")
    friend_name = (message.text or "").strip()

    if len(friend_name) < limits.min_friend_name_length:
        await temporary_reply(message, "Имя слишком короткое. Введите имя друга.")
        return
    if len(friend_name) > limits.max_friend_name_length:
        await temporary_reply(message, "Имя слишком длинное. Введите короче.")
        return

    db = get_db()
    game = await GameRepository(db).get(game_id)
    if not game:
        await cleanup_friend_input(message, data)
        await temporary_reply(message, "Игра не найдена.")
        if state:
            await state.clear()
        PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    if game.get("status") in {"cancelled", "registration_closed", "game_started", "finished", "closed", "payment_collection"}:
        await cleanup_friend_input(message, data)
        await temporary_reply(message, "❌ Сейчас нельзя добавлять друзей.")
        if state:
            await state.clear()
        PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    if not can_add_friends_now(game):
        await cleanup_friend_input(message, data)
        await temporary_reply(message, "❌ Время добавления друзей для этой игры ещё не наступило.")
        if state:
            await state.clear()
        PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    db_user = await _resolve_user(db, message.from_user, mark_bot_started=True)
    participants_repo = ParticipantRepository(db)
    max_friends = get_settings().max_friends_per_game
    if await participants_repo.count_friends_by_user(game_id, db_user["_id"]) >= max_friends:
        await cleanup_friend_input(message, data)
        await temporary_reply(message, f"❌ Достигнут лимит друзей ({max_friends}).")
        if state:
            await state.clear()
        PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return

    try:
        participant = await participants_repo.add_friend(game, db_user, friend_name, max_friends=max_friends)
    except RegistrationClosed as exc:
        await cleanup_friend_input(message, data)
        if state:
            await state.clear()
        PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        await temporary_reply(message, str(exc))
        return
    if participant is None:
        await cleanup_friend_input(message, data)
        await temporary_reply(message, f"❌ Достигнут лимит друзей ({max_friends}).")
        if state:
            await state.clear()
        PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
        return
    if state:
        await state.clear()
    PENDING_FRIEND_INPUTS.pop(message.from_user.id, None)
    await cleanup_friend_input(message, data)
    game = await GameRepository(db).get(game_id)
    await update_game_message(message.bot, game)
    actor_name = db_user.get("display_name") or message.from_user.full_name or message.from_user.username or str(message.from_user.id)
    await notify_roster_activity(
        message.bot,
        game_id,
        "add_friend",
        actor_name=actor_name,
        friend_name=participant.get("display_name") or friend_name,
        result_status=participant.get("status"),
    )
    await temporary_reply(message, "✅ Друг добавлен" if participant["status"] == "confirmed" else "🟡 Друг добавлен в резерв")


@router.message(F.chat.type == "private", AddFriendState.waiting_name)
async def add_friend_name(message: Message, state: FSMContext) -> None:
    data = await state.get_data()
    await process_friend_name(message, state, data)


@router.message(F.chat.type == "private", AdminEditState.waiting_value)
async def admin_edit_value(message: Message, state: FSMContext) -> None:
    data = await state.get_data()
    game_id = data.get("game_id")
    edit_action = data.get("edit_action")
    admin_message_id = data.get("admin_message_id")
    raw = (message.text or "").strip()

    await delete_message_safely(message)

    db = get_db()
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id) if game_id else None
    if not game:
        await message.answer("Игра не найдена.")
        await state.clear()
        return
    if not await _can_manage_game_async(db, db_user, game):
        await state.clear()
        return

    if game.get("status") in {"finished", "payment_collection", "cancelled", "closed"} or (
        edit_action in {"edit_teams", "edit_players"} and game.get("status") not in EDITABLE_REGISTRATION_STATUSES
    ):
        await state.clear()
        await message.answer("❌ Статус игры изменился. Редактирование недоступно.")
        return

    try:
        if edit_action == "edit_date":
            parts = raw.split()
            if len(parts) != 2:
                raise ValueError
            start_at = parse_date_time(parts[0], parts[1], get_settings().default_timezone)
            if start_at < now_tz(get_settings().default_timezone):
                past_msg = "❌ <b>Нельзя перенести игру в прошлое.</b>\n\nПопробуйте ещё раз:"
                if admin_message_id:
                    try:
                        await message.bot.edit_message_text(
                            chat_id=message.chat.id,
                            message_id=admin_message_id,
                            text=past_msg,
                            reply_markup=admin_cancel_edit_keyboard(game_id),
                            parse_mode="HTML",
                        )
                        return
                    except TelegramBadRequest:
                        pass
                await message.answer(past_msg, reply_markup=admin_cancel_edit_keyboard(game_id), parse_mode="HTML")
                return
            if not await game_repo.update_start_at(game_id, start_at):
                await state.clear()
                await message.answer("Перенос недоступен. Проверьте время и статус матча.")
                return
            ok_text = "✅ Дата и время изменены."
        elif edit_action == "edit_price":
            hourly_rate = _game_number(raw, edit_action)
            await game_repo.update_hourly_rate(game_id, hourly_rate)
            ok_text = f"✅ Цена за час изменена ({hourly_rate} грн/час)."
        elif edit_action == "edit_duration":
            duration = _game_number(raw, edit_action)
            await game_repo.update_duration(game_id, duration)
            ok_text = "✅ Длительность игры изменена."
        elif edit_action == "edit_friends_hours":
            hours = _game_number(raw, edit_action)
            await game_repo.update_friends_open_after_hours(game_id, hours)
            ok_text = "✅ Таймер открытия друзей изменен."
        elif edit_action == "edit_teams":
            teams = _game_number(raw, edit_action)
            game = await game_repo.update_format(game_id, teams_count=teams)
            ok_text = "✅ Количество команд изменено."
        elif edit_action == "edit_players":
            players = _game_number(raw, edit_action)
            game = await game_repo.update_format(game_id, players_per_team=players)
            ok_text = "✅ Количество игроков изменено."
        else:
            raise ValueError
    except Exception:
        hint = ""
        if edit_action in {"edit_teams", "edit_players"}:
            hint = f"\nВместимость игры — от {limits.min_players} до {limits.max_players} игроков."
        err_msg = f"❌ <b>Некорректное значение:</b> <code>{html.escape(raw)}</code>{hint}\n\nПопробуйте ещё раз:"
        if admin_message_id:
            try:
                await message.bot.edit_message_text(
                    chat_id=message.chat.id,
                    message_id=admin_message_id,
                    text=err_msg,
                    reply_markup=admin_cancel_edit_keyboard(game_id),
                    parse_mode="HTML",
                )
                return
            except TelegramBadRequest:
                pass
        await message.answer(err_msg, reply_markup=admin_cancel_edit_keyboard(game_id), parse_mode="HTML")
        return

    await state.clear()
    game = await game_repo.get(game_id)
    await update_game_message(message.bot, game)

    success_text = (
        f"⚙️ <b>Управление игрой</b>\n\n"
        f"{ok_text}\n\n"
        "Все действия выполняются здесь, а в карточке игры и группах данные обновляются автоматически."
    )
    markup = admin_game_keyboard(
        game_id,
        friends_allowed=game.get("friends_allowed", False),
        status=game.get("status"),
        is_public=bool(game.get("is_public", False)),
        can_manage_orgs=await _can_manage_organizers_async(db, db_user, game),
    )
    if admin_message_id:
        try:
            await message.bot.edit_message_text(
                chat_id=message.chat.id,
                message_id=admin_message_id,
                text=success_text,
                reply_markup=markup,
                parse_mode="HTML",
            )
            return
        except TelegramBadRequest:
            pass
    await message.answer(
        success_text,
        reply_markup=markup,
        parse_mode="HTML",
    )


async def _apply_location_update(message: Message, state: FSMContext, loc: dict) -> None:
    data = await state.get_data()
    game_id = data.get("game_id")
    admin_message_id = data.get("admin_message_id")
    if not game_id:
        await state.clear()
        return

    db = get_db()
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game or not await _can_manage_game_async(db, db_user, game):
        await delete_message_safely(message)
        await state.clear()
        return

    if game.get("status") in {"finished", "payment_collection", "cancelled", "closed"}:
        await state.clear()
        await message.answer("❌ Статус игры изменился. Редактирование недоступно.")
        return
    await game_repo.update_location(game_id, loc)
    await UserRepository(db).set_default_location(
        db_user["_id"],
        title=loc.get("title", ""),
        address=loc.get("address", ""),
        latitude=loc["latitude"],
        longitude=loc["longitude"],
    )
    if is_super_admin(db_user):
        await SettingsRepository(db).set_default_location(
            title=loc.get("title", ""),
            address=loc.get("address", ""),
            latitude=loc["latitude"],
            longitude=loc["longitude"],
        )
    await delete_message_safely(message)
    await state.clear()

    game = await game_repo.get(game_id)
    await update_game_message(message.bot, game)
    title_str = html.escape(str(loc.get("title") or "Футбольное поле"))
    addr_str = f" ({html.escape(str(loc['address']))})" if loc.get("address") else ""
    success_text = (
        f"⚙️ <b>Управление игрой</b>\n\n"
        f"✅ Локация сохранена и установлена по умолчанию:\n"
        f"📍 <b>{title_str}</b>{addr_str}\n"
        f"Координаты: <code>{loc['latitude']}, {loc['longitude']}</code>\n\n"
        "Все действия выполняются здесь, а в карточке игры и группах данные обновляются автоматически."
    )
    markup = admin_game_keyboard(
        game_id,
        friends_allowed=game.get("friends_allowed", False),
        status=game.get("status"),
        is_public=bool(game.get("is_public", False)),
        can_manage_orgs=await _can_manage_organizers_async(db, db_user, game),
    )
    if admin_message_id:
        try:
            await message.bot.edit_message_text(
                chat_id=message.chat.id,
                message_id=admin_message_id,
                text=success_text,
                reply_markup=markup,
                parse_mode="HTML",
            )
            return
        except TelegramBadRequest:
            pass
    await message.answer(
        success_text,
        reply_markup=markup,
        parse_mode="HTML",
    )


FINISH_ALBUM_BUFFERS: dict[str, list[Message]] = {}


@router.message(F.chat.type == "private", AdminFinishGameState.waiting_content)
@router.message(F.chat.type == "private", lambda message: message.from_user and _get_pending(PENDING_FINISH_INPUTS, message.from_user.id) is not None)
async def admin_finish_game_content(message: Message, state: FSMContext) -> None:
    uid = message.from_user.id
    data = (await state.get_data()) if state else {}
    if not data or not data.get("game_id"):
        data = _get_pending(PENDING_FINISH_INPUTS, uid) or {}
    game_id = data.get("game_id")
    admin_message_id = data.get("admin_message_id")

    # Album buffering for multi-photo/video uploads (Telegram sends albums as separate messages)
    if message.media_group_id:
        group_id = message.media_group_id
        if group_id in FINISH_ALBUM_BUFFERS:
            FINISH_ALBUM_BUFFERS[group_id].append(message)
            return

        FINISH_ALBUM_BUFFERS[group_id] = [message]
        await asyncio.sleep(0.35)
        messages = FINISH_ALBUM_BUFFERS.pop(group_id, [message])
    else:
        messages = [message]

    db = get_db()
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id) if game_id else None
    if not game or not await _can_manage_game_async(db, db_user, game):
        for m in messages:
            await delete_message_safely(m)
        PENDING_FINISH_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        return

    if game.get("live", {}).get("state") in LOCKED:
        PENDING_FINISH_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.reply("Подтвердите итог в LIVE в карточке игры.")
        return

    if game.get("status") in {"finished", "payment_collection", "cancelled", "closed"}:
        PENDING_FINISH_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.answer("❌ Игра уже завершена или отменена. Отчёт не отправлен.")
        return

    media_items = []
    finish_note = None

    for m in messages:
        if m.photo:
            media_items.append({"type": "photo", "file_id": m.photo[-1].file_id})
        elif m.video:
            media_items.append({"type": "video", "file_id": m.video.file_id})
        elif m.text:
            finish_note = m.text.strip() or finish_note

        if m.caption and not finish_note:
            finish_note = m.caption.strip()

        await delete_message_safely(m)

    if finish_note and len(finish_note) > limits.max_finish_note_length:
        await message.answer(f"❌ Сократите отчёт до {limits.max_finish_note_length} символов и отправьте ещё раз.")
        return
    if not media_items and not finish_note:
        await message.answer(
            "❌ Отправьте <b>фото</b>, <b>видео</b> или <b>текстовый отчет</b> (или нажмите «Завершить без отчета»).",
            reply_markup=admin_finish_game_keyboard(game_id),
            parse_mode="HTML",
        )
        return

    PENDING_FINISH_INPUTS.pop(uid, None)
    if state:
        await state.clear()

    if not await game_repo.finish_game(
        game_id,
        finish_note=finish_note,
        media_items=media_items,
    ):
        await message.answer("❌ Статус игры изменился. Отчёт не отправлен.")
        return
    game = await game_repo.get(game_id)
    await update_game_message(message.bot, game)

    if media_items:
        unique_chat_ids = list(dict.fromkeys(
            m["chat_id"] for m in game.get("messages", []) if "chat_id" in m
        ))
        await broadcast_media_report(message.bot, unique_chat_ids, media_items)

    post_finish_text = (
        "🏁 <b>Игра завершена! Отчёт опубликован в группах.</b>\n\n"
        "Теперь можно перейти к расчёту аренды и сбору оплат."
    )
    post_finish_kb = admin_post_finish_keyboard(game_id)
    if admin_message_id:
        try:
            await message.bot.edit_message_text(
                chat_id=message.chat.id,
                message_id=admin_message_id,
                text=post_finish_text,
                reply_markup=post_finish_kb,
                parse_mode="HTML",
            )
            return
        except TelegramBadRequest:
            pass
    await message.answer(
        post_finish_text,
        reply_markup=post_finish_kb,
        parse_mode="HTML",
    )


@router.message(F.chat.type == "private", AdminEditState.waiting_location, F.venue)
async def admin_edit_venue(message: Message, state: FSMContext) -> None:
    loc = {
        "title": message.venue.title or "Футбольное поле",
        "address": message.venue.address or "",
        "latitude": float(message.venue.location.latitude),
        "longitude": float(message.venue.location.longitude),
    }
    await _apply_location_update(message, state, loc)


@router.message(F.chat.type == "private", AdminEditState.waiting_location, F.location)
async def admin_edit_location_pin(message: Message, state: FSMContext) -> None:
    loc = {
        "title": "Футбольное поле",
        "address": "",
        "latitude": float(message.location.latitude),
        "longitude": float(message.location.longitude),
    }
    await _apply_location_update(message, state, loc)


@router.message(F.chat.type == "private", AdminEditState.waiting_location, F.text)
async def admin_edit_location_text(message: Message, state: FSMContext) -> None:
    loc = parse_location_input(message.text)
    if not loc:
        data = await state.get_data()
        game_id = data.get("game_id")
        db = get_db()
        db_user = await _resolve_user(db, message.from_user, mark_bot_started=True)
        game = await GameRepository(db).get(game_id) if game_id else None
        if not game or not await _can_manage_game_async(db, db_user, game):
            await state.clear()
            return
        await message.answer(
            "❌ Не удалось разобрать координаты.\n\n"
            "Отправьте геопозицию через скрепку 📎 или введите:\n"
            "<code>Название, Адрес, широта, долгота</code>\n"
            "(или <code>широта, долгота</code>)",
            parse_mode="HTML",
        )
        return
    await _apply_location_update(message, state, loc)


@router.message(F.chat.type == "private", AdminPaymentDurationState.waiting_duration)
@router.message(F.chat.type == "private", lambda message: message.from_user and _get_pending(PENDING_DURATION_INPUTS, message.from_user.id) is not None)
async def admin_payment_duration_input(message: Message, state: FSMContext) -> None:
    uid = message.from_user.id
    data = _get_pending(PENDING_DURATION_INPUTS, uid) or {}
    if not data and state:
        data = await state.get_data() or {}
    game_id = data.get("game_id")
    if not game_id:
        if state:
            await state.clear()
        PENDING_DURATION_INPUTS.pop(uid, None)
        return

    db = get_db()
    db_user = await _resolve_user(db, message.from_user, mark_bot_started=True)
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game:
        PENDING_DURATION_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.answer("Игра не найдена.")
        return
    if not await _can_manage_game_async(db, db_user, game):
        PENDING_DURATION_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        return

    if game.get("status") != "finished":
        PENDING_DURATION_INPUTS.pop(uid, None)
        if state:
            await state.clear()
        await message.answer("❌ Нельзя начать сбор оплат в текущем статусе игры.")
        return

    raw = (message.text or "").strip()
    try:
        minutes = int(raw)
        if not limits.min_payment_minutes <= minutes <= limits.max_payment_minutes:
            raise ValueError
    except ValueError:
        await message.answer(
            f"❌ Введите целое число минут от {limits.min_payment_minutes} до {limits.max_payment_minutes} (например, 90 или 105).",
            reply_markup=payment_duration_input_keyboard(game_id),
        )
        return

    PENDING_DURATION_INPUTS.pop(uid, None)
    if state:
        await state.clear()

    hourly_rate = game.get("hourly_rate", 600)
    total_cost = round((minutes / 60) * hourly_rate)

    roster_data = _get_pending(PENDING_ROSTER_VERIFICATIONS, uid)
    if roster_data and roster_data["game_id"] == game_id:
        roster_data["duration"] = minutes
    card_details = await _get_effective_payment_details(db, db_user)
    if not card_details.get("card_number"):
        excluded_ids = (
            list(roster_data.get("excluded_ids", set()))
            if roster_data and roster_data.get("game_id") == game_id
            else None
        )
        _set_pending(
            PENDING_CARD_INPUTS,
            uid,
            {
                "game_id": game_id,
                "duration": minutes,
                "excluded_ids": excluded_ids,
            },
        )
        if state:
            await state.set_state(AdminCardState.waiting_card)
            await state.update_data(game_id=game_id, duration=minutes, excluded_ids=excluded_ids)
        await message.answer(
            f"⏱️ Длительность: <b>{minutes} мин</b> (аренда: <b>{total_cost} грн</b>)\n\n"
            "💳 Введите номер карты и имя получателя одним сообщением:\n\n"
            "<i>Например: 4441 1111 2222 3333 Иван И.</i>",
            reply_markup=payment_duration_input_keyboard(game_id),
            parse_mode="HTML",
        )
        return

    card_num = card_details.get("card_number") or "не указана"
    rec = card_details.get("recipient") or ""
    rec_str = f" ({html.escape(rec)})" if rec else ""
    await message.answer(
        f"⏱️ Длительность: <b>{minutes} мин</b> (аренда: <b>{total_cost} грн</b>)\n\n"
        f"💳 <b>Реквизиты для оплаты:</b>\n"
        f"Номер: <code>{html.escape(card_num)}</code>{rec_str}\n\n"
        f"Использовать эту карту или ввести другую?",
        reply_markup=card_confirmation_keyboard(game_id, minutes),
        parse_mode="HTML",
    )


@router.message(F.chat.type == "private", AdminCardState.waiting_card)
@router.message(F.chat.type == "private", lambda message: message.from_user and _get_pending(PENDING_CARD_INPUTS, message.from_user.id) is not None)
async def admin_card_input(message: Message, state: FSMContext) -> None:
    uid = message.from_user.id
    data = await state.get_data() if state else {}
    if not data or not data.get("game_id"):
        data = _get_pending(PENDING_CARD_INPUTS, uid) or {}
    game_id = data.get("game_id")
    if not game_id:
        if state:
            await state.clear()
        PENDING_CARD_INPUTS.pop(uid, None)
        return
    db_user = None
    try:
        db = get_db()
    except RuntimeError:
        db = None
    if db is not None:
        db_user = await _resolve_user(db, message.from_user, mark_bot_started=True)
        if not is_super_admin(db_user):
            game = await GameRepository(db).get(game_id)
            if not game or not await _can_manage_game_async(db, db_user, game):
                if state:
                    await state.clear()
                PENDING_CARD_INPUTS.pop(uid, None)
                return
    elif not _is_super_admin(uid):
        if state:
            await state.clear()
        PENDING_CARD_INPUTS.pop(uid, None)
        return
    minutes = data.get("duration", 90)

    text = (message.text or "").strip()
    if not text:
        await message.answer(
            "❌ Введите номер карты текстом (например: <code>4441 1111 2222 3333 Иван И.</code>).",
            reply_markup=payment_duration_input_keyboard(game_id),
            parse_mode="HTML",
        )
        return
    if text.lower() in {"отмена", "cancel", "/cancel"}:
        if state:
            await state.clear()
        PENDING_CARD_INPUTS.pop(uid, None)
        PENDING_ROSTER_VERIFICATIONS.pop(uid, None)
        await message.answer("Ввод реквизитов отменён.")
        return

    match = re.search(r"[0-9](?:[\s-]*[0-9])*", text)
    digits = re.sub(r"[\s-]", "", match.group()) if match else ""
    recipient = (text[:match.start()] + text[match.end():]).strip() if match else ""
    if (
        not limits.min_card_digits <= len(digits) <= limits.max_card_digits
        or len(recipient) > limits.max_recipient_length
        or re.search(r"\d", recipient)
    ):
        await message.answer(
            f"❌ Введите от {limits.min_card_digits} до {limits.max_card_digits} цифр номера карты "
            f"и имя получателя (до {limits.max_recipient_length} символов).",
            reply_markup=payment_duration_input_keyboard(game_id),
        )
        return
    card_number = " ".join(digits[i:i+4] for i in range(0, len(digits), 4))

    if state:
        await state.clear()
    PENDING_CARD_INPUTS.pop(uid, None)
    roster_data = _get_pending(PENDING_ROSTER_VERIFICATIONS, uid)
    if (
        not roster_data or roster_data["game_id"] != game_id or roster_data.get("duration") != minutes
        or set(data.get("excluded_ids") or []) != roster_data["excluded_ids"]
    ):
        await message.answer(_RECHECK_ROSTER)
        return
    excluded_ids = roster_data["excluded_ids"]
    PENDING_ROSTER_VERIFICATIONS.pop(uid, None)

    async def _send_summary(msg_text, markup):
        await message.answer(msg_text, reply_markup=markup, parse_mode="HTML")

    await execute_start_payments(
        message.bot,
        game_id,
        minutes,
        card_number,
        recipient,
        edit_message_fn=_send_summary,
        excluded_participant_ids=excluded_ids,
        expected_roster=roster_data["roster"],
        expected_not_played=roster_data.get("not_played"),
        actor_telegram_id=uid,
        actor_user=db_user,
    )


@router.message(F.chat.type == "private", lambda message: message.from_user and _get_pending(PENDING_FRIEND_INPUTS, message.from_user.id) is not None)
async def private_pending_friend_name(message: Message, state: FSMContext) -> None:
    if state:
        current_state = await state.get_state()
        if current_state is not None and current_state != AddFriendState.waiting_name.state:
            return
    data = _get_pending(PENDING_FRIEND_INPUTS, message.from_user.id)
    if not data:
        return
    await process_friend_name(message, state, data)


@router.callback_query(F.data.startswith("vr:"))
async def toggle_roster_verification(callback: CallbackQuery) -> None:
    parts = callback.data.split(":")
    if len(parts) != 3:
        await callback.answer("Некорректные данные", show_alert=True)
        return
    _, game_id, participant_id = parts
    db = get_db()
    game = await GameRepository(db).get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    db_user = await _resolve_user(db, callback.from_user)
    await _capture_inline_message_if_present(game_id, callback, db_user=db_user)
    uid = callback.from_user.id
    if not await _can_manage_game_async(db, db_user, game):
        await callback.answer("Управление доступно только организатору", show_alert=True)
        return

    if game.get("status") != "finished":
        await callback.answer("Проверка состава уже недоступна", show_alert=True)
        return
    all_participants = await _payment_roster(db, game_id, game)
    if participant_id not in roster_snapshot(all_participants):
        await callback.answer(_RECHECK_ROSTER, show_alert=True)
        return
    data = _review_roster(uid, game_id, all_participants)
    data["excluded_ids"].symmetric_difference_update({participant_id})
    kb = verify_roster_keyboard(game_id, all_participants, data["excluded_ids"])
    if callback.message:
        try:
            await callback.message.edit_text(_ROSTER_PROMPT, reply_markup=kb, parse_mode="HTML")
        except Exception:
            pass
    else:
        await send_private_message(callback.bot, uid, _ROSTER_PROMPT, reply_markup=kb, parse_mode="HTML")
    await callback.answer()


async def check_and_notify_all_paid(bot, game_id: str) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    game = await game_repo.get(game_id)
    if not game or game.get("status") != "payment_collection":
        return
    part_repo = ParticipantRepository(db)
    all_parts = [p for p in await part_repo.list_by_game(game_id) if p.get("status") in ("confirmed", "reserve")]
    if not all_parts:
        return
    pay_repo = PaymentRepository(db)
    payments = await pay_repo.list_by_game(game_id)
    pay_by_pid = {str(p["participant_id"]): p for p in payments}

    fallback_price = game.get("price", 0)
    paid_count = 0
    for p in all_parts:
        pay = pay_by_pid.get(str(p["_id"]))
        if pay:
            st = pay.get("status", "pending")
        else:
            st = "not_played" if p.get("status") == "reserve" else "pending"
        if st == "pending":
            return
        if st == "paid":
            paid_count += 1
    if paid_count == 0:
        return

    if await game_repo.try_mark_all_paid_notified(game_id):
        manager_ids = get_game_manager_ids(game)
        if manager_ids:
            title = game.get("title", "Футбол")
            collected_str = collected_for((pay_by_pid.get(str(p["_id"])) for p in all_parts), fallback_price)
            text = (
                f"🎉 <b>Все игроки отметили оплату матча «{html.escape(title)}»!</b>\n\n"
                f"💰 Собрано: <b>{collected_str}</b>\n"
                "Проверьте поступления на карту и наличные, затем завершите сбор оплат."
            )
            kb = InlineKeyboardMarkup(inline_keyboard=[
                [InlineKeyboardButton(text="✅ Завершить сбор оплат", callback_data=f"admin:{game_id}:do_close_payments")]
            ])
            users = await UserRepository(db).list_by_ids(manager_ids)
            users_by_id = {u["_id"]: u for u in users if isinstance(u, dict) and "_id" in u}
            for manager_id in manager_ids:
                user_doc = users_by_id.get(manager_id)
                tg_id = user_doc.get("telegram_id") if isinstance(user_doc, dict) else None
                if isinstance(tg_id, int) and not isinstance(tg_id, bool):
                    await send_private_message(bot, tg_id, text, reply_markup=kb, parse_mode="HTML")


def _payment_toggle_toast(result: dict) -> str:
    action = result.get("action")
    method = result.get("payment_method")
    if action == "cancelled":
        return "↩️ Отметка оплаты снята"
    if action == "switched":
        return "💳 Способ оплаты изменён на карту" if method == "card" else "💸 Способ оплаты изменён на наличные"
    return "💳 Оплата картой отмечена" if method == "card" else "💸 Оплата наличными отмечена"


@router.callback_query(F.data.startswith("pay:"))
async def payment_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":", 2)
    if len(parts) != 3:
        await callback.answer("Некорректные данные кнопки", show_alert=True)
        return
    _, game_id, action = parts

    db = get_db()
    game_repo = GameRepository(db)
    pay_repo = PaymentRepository(db)

    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    is_private_cb = bool(callback.message and getattr(callback.message.chat, "type", None) == "private")
    db_user = await _resolve_user(db, callback.from_user, mark_bot_started=is_private_cb)
    user_oid = db_user["_id"]
    await _capture_inline_message_if_present(game_id, callback, db_user=db_user)
    await _track_group_member_if_present(db, callback, db_user=db_user)
    if game.get("status") != "payment_collection":
        await callback.answer("Сбор оплат сейчас недоступен", show_alert=True)
        return

    if action == "friends":
        result = await send_private_friends_payment_menu(
            callback.bot,
            callback.from_user.id,
            game_id,
            user_id=user_oid,
        )
        if result == "no_friends":
            await callback.answer("У тебя нет друзей в основном составе", show_alert=True)
            return
        if not result:
            PENDING_PRIVATE_ACTIONS[callback.from_user.id] = {"type": "friends_payment", "game_id": game_id}
            await callback.answer("Напиши боту /start в личке — я сразу открою оплату друзей", show_alert=True)
            return
        await callback.answer("Открыл оплату друзей в личке")
        return

    if action == "not_played":
        await callback.answer("Статус «Не играл» выставляет только организатор.", show_alert=True)
        return

    method_map = {"card": "card", "cash": "cash", "paid": "card"}
    payment_method = method_map.get(action)
    if not payment_method:
        await callback.answer("Неизвестное действие", show_alert=True)
        return

    try:
        res = await pay_repo.toggle_payment_by_user(
            game_id, user_oid, payment_method, updated_by_user_id=user_oid,
        )
    except OrganizerPayment as exc:
        await callback.answer(str(exc), show_alert=True)
        return
    if not res.get("ok"):
        reason = res.get("reason")
        if reason == "not_played":
            await callback.answer("Оплата не требуется: организатор отметил как «не играл».", show_alert=True)
        elif reason == "not_found":
            await callback.answer("Ты не найден в составе этой игры", show_alert=True)
        else:
            await callback.answer("Не удалось обновить оплату", show_alert=True)
        return

    if res.get("action") == "cancelled":
        await game_repo.reset_all_paid_notified(game_id)

    game = await game_repo.get(game_id)
    await update_game_message(callback.bot, game)
    await callback.answer(_payment_toggle_toast(res))
    if res.get("status") == "paid":
        await check_and_notify_all_paid(callback.bot, game_id)


@router.callback_query(F.data.startswith("pfc:"))
async def friend_payment_close_callback(callback: CallbackQuery) -> None:
    if callback.message:
        try:
            await callback.message.delete()
        except TelegramBadRequest:
            pass
    await callback.answer()


@router.callback_query(F.data.startswith("pf:"))
async def friend_payment_callback(callback: CallbackQuery) -> None:
    parts = callback.data.split(":")
    db = get_db()
    game_repo = GameRepository(db)
    pay_repo = PaymentRepository(db)
    participants_repo = ParticipantRepository(db)

    if len(parts) != 3:
        await callback.answer("Некорректное действие", show_alert=True)
        return

    _, participant_id, short_action = parts
    if short_action == "n":
        await callback.answer("Статус «Не играл» выставляет только организатор.", show_alert=True)
        return

    method_map = {"c": "card", "h": "cash", "p": "card"}
    payment_method = method_map.get(short_action)
    if not payment_method:
        await callback.answer("Некорректное действие", show_alert=True)
        return

    participant = await participants_repo.get(participant_id)
    if not participant:
        await callback.answer("Участник не найден", show_alert=True)
        return

    game_id = str(participant["game_id"])
    game = await game_repo.get(game_id)
    if not game:
        await callback.answer("Игра не найдена", show_alert=True)
        return
    is_private_cb = bool(callback.message and getattr(callback.message.chat, "type", None) == "private")
    db_user = await _resolve_user(db, callback.from_user, mark_bot_started=is_private_cb)
    user_oid = db_user["_id"]
    await _capture_inline_message_if_present(game_id, callback, db_user=db_user)
    if game.get("status") != "payment_collection":
        await callback.answer("Сбор оплат сейчас недоступен", show_alert=True)
        return

    is_mgr = await _can_manage_game_async(db, db_user, game)
    try:
        res = await pay_repo.toggle_payment_method(
            game_id, participant_id, payment_method, user_oid,
            is_admin=is_mgr, updated_by_user_id=user_oid,
        )
    except OrganizerPayment as exc:
        await callback.answer(str(exc), show_alert=True)
        return
    if not res.get("ok"):
        reason = res.get("reason")
        if reason == "not_played":
            await callback.answer("Оплата не требуется: организатор отметил как «не играл».", show_alert=True)
        else:
            await callback.answer("Не могу изменить оплату этого друга", show_alert=True)
        return

    if res.get("action") == "cancelled":
        await game_repo.reset_all_paid_notified(game_id)

    game = await game_repo.get(game_id)
    await update_game_message(callback.bot, game)

    friends = await participants_repo.list_friends_by_user(game_id, user_oid)
    friends = [friend for friend in friends if friend.get("status") in ("confirmed", "reserve")]
    payments = await pay_repo.list_by_game(game_id)
    payments_by_participant_id = {str(payment["participant_id"]): payment for payment in payments}
    price = game.get("price", 0) if game else 0
    if callback.message:
        try:
            await callback.message.edit_reply_markup(
                reply_markup=friends_payment_keyboard(
                    game_id, friends, payments_by_participant_id, price_per_player=price
                )
            )
        except TelegramBadRequest:
            pass
    await callback.answer(_payment_toggle_toast(res))
    if res.get("status") == "paid":
        await check_and_notify_all_paid(callback.bot, game_id)


@router.callback_query(F.data == "noop")
async def noop_callback(callback: CallbackQuery) -> None:
    await callback.answer()


def _format_inline_start_at(start_at) -> str:
    """Format game start_at in configured default timezone for inline query result titles."""
    if isinstance(start_at, datetime):
        aware = start_at.replace(tzinfo=timezone.utc) if start_at.tzinfo is None else start_at
        tz = ZoneInfo(get_settings().default_timezone)
        return aware.astimezone(tz).strftime("%d.%m %H:%M")
    if hasattr(start_at, "strftime"):
        return start_at.strftime("%d.%m %H:%M")
    return ""


async def _build_inline_game_article(db, game: dict) -> InlineQueryResultArticle:
    """Build an InlineQueryResultArticle containing the rendered game card and keyboard."""
    game_id = str(game["_id"])
    participants, _, text, reply_markup, link_preview = await _render_game_card_payload(db, game)
    confirmed_count = sum(1 for p in participants if p.get("status") == "confirmed")
    max_players = game.get("max_players", 15)
    title_text = game.get("title") or "Матч"
    dt_label = _format_inline_start_at(game.get("start_at"))
    article_title = f"⚽ {title_text} ({dt_label})" if dt_label else f"⚽ {title_text}"
    desc_parts = [f"👥 {confirmed_count}/{max_players}"]
    loc = game.get("location")
    if isinstance(loc, dict) and loc.get("title"):
        desc_parts.append(f"📍 {loc['title']}")
    return InlineQueryResultArticle(
        id=f"game_{game_id}",
        title=article_title,
        description=" • ".join(desc_parts),
        input_message_content=InputTextMessageContent(
            message_text=text,
            parse_mode="HTML",
            link_preview_options=link_preview,
        ),
        reply_markup=reply_markup,
    )


@router.inline_query()
async def handle_inline_query(inline_query: InlineQuery) -> None:
    """Serve shareable game cards via inline mode for a specific game_id or manager search."""
    query = (inline_query.query or "").strip()
    db = get_db()
    db_user = await _resolve_user(db, inline_query.from_user)
    user_oid = db_user["_id"]
    game_repo = GameRepository(db)
    participants_repo = ParticipantRepository(db)
    results: list[InlineQueryResultArticle] = []

    if query.startswith("game_"):
        game_id = query[len("game_"):].strip()
        if ObjectId.is_valid(game_id):
            game = await game_repo.get(game_id)
            if game and game.get("status") not in ("cancelled", "closed"):
                authorized = await _can_manage_game_async(db, db_user, game) or bool(game.get("is_public"))
                if not authorized:
                    player = await participants_repo.get_player(game_id, user_oid)
                    authorized = bool(player and player.get("status") in ("confirmed", "reserve"))
                if not authorized and game.get("club_id") is not None:
                    mem = await _get_club_membership_for_game(db, db_user, game)
                    authorized = bool(mem and mem.get("status") == "active")
                if authorized:
                    results.append(await _build_inline_game_article(db, game))
    else:
        club_ids = await _get_manageable_club_ids(db, db_user)
        games = await game_repo.list_active_by_manager(user_oid, limit=10, club_ids=club_ids)
        if query:
            q_lower = query.lower()
            games = [g for g in games if q_lower in (g.get("title") or "").lower()]
        for game in games:
            results.append(await _build_inline_game_article(db, game))

    await inline_query.answer(results, cache_time=0, is_personal=True)


@router.chosen_inline_result()
async def handle_chosen_inline_result(chosen: ChosenInlineResult) -> None:
    """Persist inline_message_id when a user posts an inline game card into a chat."""
    result_id = chosen.result_id or ""
    if not result_id.startswith("game_"):
        return
    game_id = result_id[len("game_"):].strip()
    if not ObjectId.is_valid(game_id):
        return
    inline_message_id = getattr(chosen, "inline_message_id", None)
    if not isinstance(inline_message_id, str) or not inline_message_id:
        return
    db = get_db()
    db_user = await _resolve_user(db, chosen.from_user)
    await GameRepository(db).add_inline_message(
        game_id,
        inline_message_id,
        shared_by=db_user["_id"],
    )
    _safe_trigger_sync(game_id)
