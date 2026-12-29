import asyncio
import logging
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError, TelegramRetryAfter
from aiogram.types import (
    CallbackQuery, ChosenInlineResult, InlineKeyboardButton, InlineKeyboardMarkup, InlineQuery,
    InlineQueryResultArticle, InlineQueryResultPhoto, InputMediaPhoto, InputTextMessageContent, LinkPreviewOptions,
)
from bson import ObjectId

from app.api.sync import sync_game_message
from app.bot import access
from app.bot.bot_instance import get_bot
from app.bot.keyboards import game_keyboard
from app.config import settings as config
from app.db import mongo
from app.services.game_registration import GATHERING
from app.repositories import (
    chats as chat_store,
    games as game_store,
    participants as participant_store,
    payments as payment_store,
)
from app.services import activity_notifications
from app.services.activity_notifications import TERMINAL_ACTIVITY_STATUSES
from app.services.dm_notifications import update_dm_game_cards
from app.services.privacy import inline_identities
from app.services.render import format_game_message, game_url, inline_game_text, photo_caption
from app.services.game_photo import group_photo, inline_photo_url
from app.services.rich_message import edit_game_message, rejected_photo


logger = logging.getLogger(__name__)


_INACTIVE_CHAT_ERROR_MARKERS = (
    "chat not found",
    "bot was kicked",
    "bot is not a member",
    "group chat was deactivated",
    "chat_write_forbidden",
)


def is_chat_deactivated_error(exc: Exception) -> bool:
    if isinstance(exc, TelegramForbiddenError):
        return True
    if isinstance(exc, TelegramBadRequest):
        msg = str(exc).lower()
        return any(marker in msg for marker in _INACTIVE_CHAT_ERROR_MARKERS)
    return False


def safe_trigger_sync(game_id: str) -> None:
    try:
        from app.api.sync import trigger_sync
        trigger_sync(game_id)
    except Exception:
        pass


def safe_trigger_dm_broadcast(game_id: str, bot=None) -> None:
    try:
        from app.api import sync as sync_mod
        if bot is not None and get_bot() is None:
            sync_mod.trigger_dm_broadcast(game_id, bot=bot)
        else:
            sync_mod.trigger_dm_broadcast(game_id)
    except Exception:
        pass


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
    photo: bytes | None = None,
    is_photo: bool = False,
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
                photo=photo,
                is_photo=is_photo,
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
    media: InputMediaPhoto | None = None,
    reply_markup=None,
    link_preview_options: LinkPreviewOptions | None = None,
) -> float | None:
    """Edit an inline-shared game card and prune stale inline_message_id entries."""
    try:
        if media:
            try:
                await bot.edit_message_media(inline_message_id=inline_message_id, media=media,
                                             reply_markup=reply_markup)
            except TelegramBadRequest as error:
                if not rejected_photo(error):
                    raise
                logger.warning("Updating only the inline caption for game %s", game_id)
                await bot.edit_message_caption(inline_message_id=inline_message_id, caption=media.caption,
                                               parse_mode="HTML", reply_markup=reply_markup)
            return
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


async def capture_inline_message_if_present(
    game_id: str,
    callback: CallbackQuery,
    db_user: dict | None = None,
) -> None:
    """Record callback.inline_message_id on the game if the callback came from an inline card."""
    inline_message_id = getattr(callback, "inline_message_id", None)
    if not isinstance(inline_message_id, str) or not inline_message_id:
        return
    db = mongo.get_db()
    shared_by = None
    if isinstance(db_user, dict) and "_id" in db_user:
        shared_by = db_user["_id"]
    elif getattr(callback, "from_user", None):
        resolved = await access.resolve_user(db, callback.from_user)
        shared_by = resolved["_id"]
    await game_store.GameRepository(db).add_inline_message(
        game_id,
        inline_message_id,
        shared_by=shared_by,
    )


async def load_game_card(
    db, game: dict
) -> tuple[list[dict], list[dict], InlineKeyboardMarkup | None, LinkPreviewOptions]:
    game_id = str(game["_id"])
    participants = await participant_store.ParticipantRepository(db).list_by_game(game_id)
    payments = []
    if game.get("status") in ("payment_collection", "closed"):
        payments = await payment_store.PaymentRepository(db).list_by_game(game_id)
    reply_markup = game_keyboard(
        game_id,
        game.get("friends_allowed", False),
        game.get("status") or "registration_open",
        game=game, location=game.get("location"),
        participants=participants,
    )
    return participants, payments, reply_markup, get_game_link_preview_options(game)


async def render_game_card_payload(
    db, game: dict
) -> tuple[list[dict], list[dict], str, InlineKeyboardMarkup | None, LinkPreviewOptions]:
    participants, payments, reply_markup, link_preview = await load_game_card(db, game)
    text = format_game_message(game, participants, payments)
    return participants, payments, text, reply_markup, link_preview


async def update_game_message(bot, game: dict) -> None:
    # HTTP, callbacks and scheduler must not overwrite a newer card with an older snapshot.
    await sync_game_message(str(game["_id"]), bot=bot, db=mongo.get_db())


async def deliver_game_message(bot, db, game: dict) -> float | None:
    game_id = str(game["_id"])
    participants, payments, text, reply_markup, link_preview = await render_game_card_payload(db, game)

    messages = list(game.get("messages") or [])
    if not messages and game.get("chat_id") and game.get("message_id"):
        messages.append({"chat_id": game["chat_id"], "message_id": game["message_id"]})
    inline_messages = list(game.get("inline_messages") or [])
    dm_messages = list(game.get("dm_messages") or [])

    if not messages and not inline_messages and not dm_messages:
        if game.get("status") in TERMINAL_ACTIVITY_STATUSES and game.get("activity_messages"):
            await activity_notifications.clear_activity_notifications(bot, game)
        return

    game_repo = game_store.GameRepository(db)
    chat_repo = chat_store.ChatRepository(db)
    photo = await group_photo(db, game, participants) if any(m.get("photo") for m in messages) else None
    if inline_messages:
        identities = await inline_identities(db, participants)
        inline_text = inline_game_text(game, participants, identities)
        url = inline_photo_url(game, participants)
        inline_media = InputMediaPhoto(media=url, parse_mode="HTML", caption=photo_caption(
            game, participants, identities=identities,
        )) if url else None
    private_markup = None
    if dm_messages or any(m["chat_id"] > 0 for m in messages):
        private_markup = game_keyboard(
            game_id, game.get("friends_allowed", False), game.get("status", "registration_open"),
            game=game, participants=participants, private=True,
        )
    tasks = [
        _update_single_message(
            bot,
            game_repo,
            chat_repo,
            game_id,
            m["chat_id"],
            m["message_id"],
            text=text,
            reply_markup=private_markup if m["chat_id"] > 0 else reply_markup,
            link_preview_options=link_preview,
            game=game,
            participants=participants,
            payments=payments,
            is_photo=bool(m.get("photo")),
            photo=photo,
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
                    text=inline_text,
                    media=inline_media,
                    reply_markup=reply_markup,
                    link_preview_options=link_preview,
                )
            )
    results = await asyncio.gather(*tasks, return_exceptions=True)
    for result in results:
        if isinstance(result, Exception):
            logger.error("Game card sync failed for %s", game_id, exc_info=result)
    if dm_messages:
        await update_dm_game_cards(bot, db, game, text, private_markup)
    if game.get("status") in TERMINAL_ACTIVITY_STATUSES and game.get("activity_messages"):
        await activity_notifications.clear_activity_notifications(bot, game)
    return max((r for r in results if isinstance(r, float)), default=None)


def format_inline_start_at(start_at) -> str:
    """Format game start_at in configured default timezone for inline query result titles."""
    if isinstance(start_at, datetime):
        aware = start_at.replace(tzinfo=timezone.utc) if start_at.tzinfo is None else start_at
        tz = ZoneInfo(config.get_settings().default_timezone)
        return aware.astimezone(tz).strftime("%d.%m %H:%M")
    if hasattr(start_at, "strftime"):
        return start_at.strftime("%d.%m %H:%M")
    return ""


async def _build_inline_game_article(db, game: dict) -> InlineQueryResultArticle | InlineQueryResultPhoto:
    """Inline photos require an HTTPS JPEG. Keep text available for local installations."""
    game_id = str(game["_id"])
    participants, _, reply_markup, link_preview = await load_game_card(db, game)
    confirmed_count = sum(1 for p in participants if p.get("status") == "confirmed")
    max_players = game.get("max_players", 15)
    title_text = game.get("title") or "Матч"
    dt_label = format_inline_start_at(game.get("start_at"))
    article_title = f"⚽ {title_text} ({dt_label})" if dt_label else f"⚽ {title_text}"
    desc_parts = [f"👥 {confirmed_count}/{max_players}"]
    if game.get("status") in GATHERING:
        desc_parts.insert(0, "Сбор игроков")
    loc = game.get("location")
    if isinstance(loc, dict) and loc.get("title"):
        desc_parts.append(f"📍 {loc['title']}")
    identities = await inline_identities(db, participants)
    url = inline_photo_url(game, participants)
    if url:
        # Telegram only returns inline_message_id for results with a keyboard.
        if not reply_markup:
            reply_markup = InlineKeyboardMarkup(inline_keyboard=[[
                InlineKeyboardButton(text="Открыть встречу", url=game_url(game)),
            ]])
        return InlineQueryResultPhoto(
            id=f"game_{game_id}", title=article_title, description=" • ".join(desc_parts),
            photo_url=url, thumbnail_url=url, parse_mode="HTML",
            caption=photo_caption(game, participants, identities=identities), reply_markup=reply_markup,
        )
    return InlineQueryResultArticle(
        id=f"game_{game_id}",
        title=article_title,
        description=" • ".join(desc_parts),
        input_message_content=InputTextMessageContent(
            message_text=inline_game_text(game, participants, identities),
            parse_mode="HTML",
            link_preview_options=link_preview,
        ),
        reply_markup=reply_markup,
    )


async def handle_inline_query(inline_query: InlineQuery) -> None:
    """Serve shareable game cards via inline mode for a specific game_id or manager search."""
    query = (inline_query.query or "").strip()
    db = mongo.get_db()
    db_user = await access.resolve_user(db, inline_query.from_user)
    user_oid = db_user["_id"]
    game_repo = game_store.GameRepository(db)
    participants_repo = participant_store.ParticipantRepository(db)
    results: list[InlineQueryResultArticle | InlineQueryResultPhoto] = []

    if query.startswith("game_"):
        game_id = query[len("game_"):].strip()
        if ObjectId.is_valid(game_id):
            game = await game_repo.get(game_id)
            if game and game.get("status") not in ("cancelled", "closed"):
                authorized = await access.can_manage_match(db, db_user, game) or bool(game.get("is_public"))
                if not authorized:
                    player = await participants_repo.get_player(game_id, user_oid)
                    authorized = bool(player and player.get("status") in ("confirmed", "reserve"))
                if not authorized and game.get("club_id") is not None:
                    mem = await access.get_club_membership_for_game(db, db_user, game)
                    authorized = bool(mem and mem.get("status") == "active")
                if authorized:
                    results.append(await _build_inline_game_article(db, game))
    else:
        club_ids = await access.get_manageable_club_ids(db, db_user)
        games = await game_repo.list_active_by_manager(user_oid, limit=10, club_ids=club_ids)
        if query:
            q_lower = query.lower()
            games = [g for g in games if q_lower in (g.get("title") or "").lower()]
        for game in games:
            results.append(await _build_inline_game_article(db, game))

    await inline_query.answer(results, cache_time=0, is_personal=True)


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
    db = mongo.get_db()
    db_user = await access.resolve_user(db, chosen.from_user)
    await game_store.GameRepository(db).add_inline_message(
        game_id,
        inline_message_id,
        shared_by=db_user["_id"],
    )
    safe_trigger_sync(game_id)
