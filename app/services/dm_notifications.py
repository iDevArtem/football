"""DM game card delivery, live updates, and direct user notifications via Telegram bot."""

import asyncio
from collections import OrderedDict
from dataclasses import dataclass
from html import escape
import inspect
import logging

from aiogram.exceptions import TelegramAPIError, TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup, LinkPreviewOptions, WebAppInfo
from aiogram.utils.link import create_telegram_link
from bson import ObjectId

from app.bot.keyboards import game_keyboard
from app.config.settings import get_settings
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.repositories.payments import PaymentRepository
from app.repositories.users import UserRepository
from app.services.render import format_game_message

logger = logging.getLogger(__name__)

_DM_SEMAPHORE_LIMIT = 5
_DM_PACE_DELAY_SECONDS = 0.05
_MAX_DM_BROADCAST_LOCKS = 512
_dm_broadcast_locks: OrderedDict[str, asyncio.Lock] = OrderedDict()


def _get_dm_broadcast_lock(game_id: str) -> asyncio.Lock:
    lock = _dm_broadcast_locks.get(game_id)
    try:
        running_loop = asyncio.get_running_loop()
    except RuntimeError:
        running_loop = None

    if lock is not None and running_loop is not None:
        bound_loop = getattr(lock, "_loop", None)
        if bound_loop is not None and bound_loop is not running_loop:
            lock = None

    if lock is None:
        lock = asyncio.Lock()
        _dm_broadcast_locks[game_id] = lock
        if len(_dm_broadcast_locks) > _MAX_DM_BROADCAST_LOCKS:
            for key, existing in list(_dm_broadcast_locks.items()):
                if not existing.locked():
                    _dm_broadcast_locks.pop(key, None)
                    break
    else:
        _dm_broadcast_locks.move_to_end(game_id)
    return lock

_PRUNE_BAD_REQUEST_MARKERS = (
    "message to edit not found",
    "message can't be edited",
    "chat not found",
    "message_id_invalid",
)


async def _maybe_await(value):
    if inspect.isawaitable(value):
        return await value
    return value


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _is_valid_telegram_id(value) -> bool:
    return isinstance(value, int) and not isinstance(value, bool)


def _should_prune_bad_request(exc: TelegramBadRequest) -> bool:
    err = str(exc).lower()
    return any(marker in err for marker in _PRUNE_BAD_REQUEST_MARKERS)


async def broadcast_club_game_cards(bot, db, game: dict) -> dict:
    """Send interactive game cards in DM to eligible active members of the game's club.

    Serialized per ``game_id`` and idempotent: skips any ``user_id`` already recorded in ``game.dm_messages``.
    """
    if bot is None or not game or game.get("club_id") is None:
        return {"sent": 0, "skipped": 0, "failed": 0}

    game_id = str(game["_id"])
    async with _get_dm_broadcast_lock(game_id):
        game_repo = GameRepository(db)
        user_repo = UserRepository(db)
        mem_repo = ClubMembershipRepository(db)

        fresh_game = await _maybe_await(game_repo.get(game_id))
        target_game = fresh_game if isinstance(fresh_game, dict) else game

        club_oid = _to_object_id(target_game.get("club_id"))
        if club_oid is None:
            return {"sent": 0, "skipped": 0, "failed": 0}

        already_sent_ids: set[ObjectId] = set()
        for entry in target_game.get("dm_messages") or []:
            if isinstance(entry, dict):
                uid = _to_object_id(entry.get("user_id"))
                if uid is not None:
                    already_sent_ids.add(uid)

        memberships = await _maybe_await(mem_repo.list_by_club(club_oid, status="active"))
        if not memberships:
            return {"sent": 0, "skipped": 0, "failed": 0}

        member_user_ids = [
            uid
            for uid in (_to_object_id(m.get("user_id")) for m in memberships)
            if uid is not None
        ]
        users = await _maybe_await(user_repo.list_by_ids(member_user_ids))

        eligible: list[dict] = []
        skipped = 0
        for user in users:
            uid = _to_object_id(user.get("_id"))
            if uid is None:
                skipped += 1
                continue
            if uid in already_sent_ids:
                skipped += 1
                continue
            if not bool(user.get("is_active", True)):
                skipped += 1
                continue
            if not _is_valid_telegram_id(user.get("telegram_id")):
                skipped += 1
                continue
            if not bool(user.get("bot_started")):
                skipped += 1
                continue
            if not bool(user.get("notify_dm_games", True)):
                skipped += 1
                continue
            eligible.append(user)

        if not eligible:
            return {"sent": 0, "skipped": skipped, "failed": 0}

        participants = await _maybe_await(ParticipantRepository(db).list_by_game(game_id)) or []
        payments = (
            await _maybe_await(PaymentRepository(db).list_by_game(game_id))
            if target_game.get("status") in ("payment_collection", "closed")
            else []
        ) or []
        text = format_game_message(target_game, participants, payments)
        reply_markup = game_keyboard(
            game_id,
            bool(target_game.get("friends_allowed", False)),
            target_game.get("status") or "registration_open",
            game=target_game, location=target_game.get("location"),
            participants=participants, private=True,
        )
        link_preview = LinkPreviewOptions(is_disabled=True)

        sem = asyncio.Semaphore(_DM_SEMAPHORE_LIMIT)
        sent_count = 0
        failed_count = 0

        async def _send_to_member(user: dict) -> None:
            nonlocal sent_count, failed_count
            uid = user["_id"]
            tg_id = int(user["telegram_id"])

            async def _attempt():
                return await _maybe_await(
                    bot.send_message(
                        chat_id=tg_id,
                        text=text,
                        reply_markup=reply_markup,
                        parse_mode="HTML",
                        link_preview_options=link_preview,
                    )
                )

            async with sem:
                try:
                    sent_msg = None
                    try:
                        sent_msg = await _attempt()
                    except TelegramRetryAfter as exc:
                        retry_after = float(getattr(exc, "retry_after", 0) or 0)
                        logger.warning(
                            "TelegramRetryAfter sending DM game card (game=%s, user=%s): retrying after %.2fs",
                            game_id,
                            uid,
                            retry_after,
                        )
                        await asyncio.sleep(retry_after)
                        sent_msg = await _attempt()

                    msg_id = getattr(sent_msg, "message_id", None) if sent_msg is not None else None
                    if msg_id is not None:
                        await _maybe_await(game_repo.add_dm_message(game_id, uid, tg_id, int(msg_id)))
                    sent_count += 1
                except TelegramForbiddenError:
                    logger.info(
                        "User %s (tg_id=%s) blocked bot during DM broadcast for game %s",
                        uid,
                        tg_id,
                        game_id,
                    )
                    await _maybe_await(user_repo.set_bot_started(uid, False))
                    failed_count += 1
                except (TelegramBadRequest, TelegramRetryAfter, Exception) as exc:
                    logger.warning(
                        "Failed to send DM game card (game=%s, user=%s, tg_id=%s): %s",
                        game_id,
                        uid,
                        tg_id,
                        exc,
                    )
                    failed_count += 1
                finally:
                    await asyncio.sleep(_DM_PACE_DELAY_SECONDS)

        await asyncio.gather(*(_send_to_member(u) for u in eligible), return_exceptions=True)
        return {"sent": sent_count, "skipped": skipped, "failed": failed_count}


async def update_dm_game_cards(bot, db, game: dict, text: str, reply_markup) -> None:
    """Live-update all delivered DM game cards for ``game``, pruning blocked or deleted ones."""
    if bot is None or not game:
        return

    dm_messages = list(game.get("dm_messages") or [])
    if not dm_messages:
        return

    game_id = str(game["_id"])
    game_repo = GameRepository(db)
    user_repo = UserRepository(db)
    link_preview = LinkPreviewOptions(is_disabled=True)
    sem = asyncio.Semaphore(_DM_SEMAPHORE_LIMIT)

    async def _update_entry(entry: dict) -> None:
        if not isinstance(entry, dict):
            return
        uid = _to_object_id(entry.get("user_id"))
        tg_id = entry.get("telegram_id")
        msg_id = entry.get("message_id")
        if uid is None or not _is_valid_telegram_id(tg_id) or not isinstance(msg_id, int):
            return

        async def _attempt():
            return await _maybe_await(
                bot.edit_message_text(
                    chat_id=tg_id,
                    message_id=msg_id,
                    text=text,
                    reply_markup=reply_markup,
                    parse_mode="HTML",
                    link_preview_options=link_preview,
                )
            )

        async with sem:
            try:
                try:
                    await _attempt()
                except TelegramRetryAfter as exc:
                    retry_after = float(getattr(exc, "retry_after", 0) or 0)
                    logger.warning(
                        "TelegramRetryAfter editing DM game card (game=%s, user=%s): retrying after %.2fs",
                        game_id,
                        uid,
                        retry_after,
                    )
                    await asyncio.sleep(retry_after)
                    await _attempt()
            except TelegramForbiddenError:
                logger.info(
                    "User %s (tg_id=%s) blocked bot during DM card update for game %s",
                    uid,
                    tg_id,
                    game_id,
                )
                await _maybe_await(user_repo.set_bot_started(uid, False))
                await _maybe_await(game_repo.remove_dm_message(game_id, uid))
            except TelegramBadRequest as exc:
                err_lower = str(exc).lower()
                if "message is not modified" in err_lower or "not modified" in err_lower:
                    return
                if _should_prune_bad_request(exc):
                    await _maybe_await(game_repo.remove_dm_message(game_id, uid))
                else:
                    logger.warning(
                        "TelegramBadRequest editing DM card (game=%s, user=%s, msg=%s): %s",
                        game_id,
                        uid,
                        msg_id,
                        exc,
                    )
            except (TelegramRetryAfter, Exception) as exc:
                logger.warning(
                    "Failed to update DM card (game=%s, user=%s, msg=%s): %s",
                    game_id,
                    uid,
                    msg_id,
                    exc,
                )
            finally:
                await asyncio.sleep(_DM_PACE_DELAY_SECONDS)

    await asyncio.gather(*(_update_entry(entry) for entry in dm_messages), return_exceptions=True)


@dataclass(frozen=True)
class MiniAppLink:
    label: str
    start_param: str
    path: str


async def _notification_action(bot, text: str, link: MiniAppLink) -> tuple[str, InlineKeyboardMarkup | None]:
    # aiogram caches the bot profile used by polling. Without a Main Mini App
    # a startapp link would open the bot chat instead of the requested screen.
    try:
        profile = await bot.me()
    except TelegramAPIError:
        profile = None
    if profile and profile.has_main_web_app and profile.username:
        url = create_telegram_link(profile.username, startapp=link.start_param)
    else:
        url = get_settings().webapp_url.rstrip("/") + link.path
        if url.startswith("https://"):
            button = InlineKeyboardButton(text=link.label, web_app=WebAppInfo(url=url))
            return text, InlineKeyboardMarkup(inline_keyboard=[[button]])
    return f'{text} <a href="{escape(url)}">{escape(link.label)}</a>', None


async def notify_user_dm(
    bot, db, user_id: ObjectId | str, text: str, *, link: MiniAppLink | None = None
) -> bool:
    """Send a plain/HTML DM notification to a canonical user if they started the bot."""
    if bot is None or user_id is None:
        return False

    user_repo = UserRepository(db)
    user = await _maybe_await(user_repo.get_by_id(user_id))
    if not isinstance(user, dict) or not bool(user.get("is_active", True)):
        return False
    if not bool(user.get("bot_started")):
        return False

    tg_id = user.get("telegram_id")
    if not _is_valid_telegram_id(tg_id):
        return False

    async def _attempt():
        message, keyboard = await _notification_action(bot, text, link) if link else (text, None)
        return await _maybe_await(
            bot.send_message(
                chat_id=tg_id,
                text=message,
                parse_mode="HTML",
                reply_markup=keyboard,
                link_preview_options=LinkPreviewOptions(is_disabled=True) if link else None,
            )
        )

    try:
        try:
            await _attempt()
        except TelegramRetryAfter as exc:
            retry_after = float(getattr(exc, "retry_after", 0) or 0)
            await asyncio.sleep(retry_after)
            await _attempt()
        return True
    except TelegramForbiddenError:
        logger.info("User %s (tg_id=%s) blocked bot during DM notification", user["_id"], tg_id)
        await _maybe_await(user_repo.set_bot_started(user["_id"], False))
        return False
    except (TelegramBadRequest, TelegramRetryAfter, Exception) as exc:
        logger.warning("Failed to send DM notification to user %s (tg_id=%s): %s", user["_id"], tg_id, exc)
        return False
