"""Chat access isolation service backed by live Telegram getChatMember checks."""

import asyncio
import logging

from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError
from bson import ObjectId

from app.repositories.chats import ChatRepository
from app.services.permissions import is_super_admin

logger = logging.getLogger(__name__)

ALLOWED_MEMBER_STATUSES = {"creator", "administrator", "member"}

_INACTIVE_CHAT_ERROR_MARKERS = (
    "chat not found",
    "bot was kicked",
    "bot is not a member",
)
_MISSING_USER_ERROR_MARKERS = (
    "user not found",
    "participant_id_invalid",
)
_PRUNE_MEMBER_STATUSES = {"left", "kicked"}


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _extract_user_and_tg_id(
    user_or_id: dict | ObjectId | str | None,
    telegram_id: int | None = None,
) -> tuple[ObjectId | None, int | None]:
    if isinstance(user_or_id, dict):
        user_oid = _to_object_id(user_or_id.get("_id") or user_or_id.get("id"))
        raw_tg = telegram_id if telegram_id is not None else user_or_id.get("telegram_id")
    else:
        user_oid = _to_object_id(user_or_id)
        raw_tg = telegram_id

    if isinstance(raw_tg, int) and not isinstance(raw_tg, bool):
        return user_oid, raw_tg
    return user_oid, None


async def _verify_membership_and_prune(
    bot,
    chat_repo: ChatRepository,
    chat_id: int,
    user: dict | ObjectId | str,
    *,
    telegram_id: int | None = None,
    require_can_send: bool = True,
) -> bool:
    """Verify user's Telegram membership via getChatMember and prune stale canonical user_id records."""
    user_oid, tg_id = _extract_user_and_tg_id(user, telegram_id=telegram_id)
    if tg_id is None or bot is None:
        return False

    try:
        member = await asyncio.wait_for(bot.get_chat_member(chat_id, tg_id), timeout=5.0)
    except TelegramForbiddenError:
        await chat_repo.set_active_status(chat_id, False)
        return False
    except TelegramBadRequest as exc:
        msg = str(exc).lower()
        if any(marker in msg for marker in _INACTIVE_CHAT_ERROR_MARKERS):
            await chat_repo.set_active_status(chat_id, False)
            return False
        if any(marker in msg for marker in _MISSING_USER_ERROR_MARKERS):
            if user_oid is not None:
                await chat_repo.remove_member(chat_id, user_oid)
            return False
        logger.warning(
            "Unexpected TelegramBadRequest verifying membership (chat_id=%s, user_id=%s, tg_id=%s): %s",
            chat_id,
            user_oid,
            tg_id,
            exc,
        )
        return False
    except Exception as exc:
        logger.warning(
            "Failed to verify chat membership (chat_id=%s, user_id=%s, tg_id=%s): %s",
            chat_id,
            user_oid,
            tg_id,
            exc,
        )
        return False

    status = getattr(member, "status", None)
    if status in ALLOWED_MEMBER_STATUSES:
        return True
    if status == "restricted":
        if not getattr(member, "is_member", False):
            if user_oid is not None:
                await chat_repo.remove_member(chat_id, user_oid)
            return False
        if require_can_send and getattr(member, "can_send_messages", True) is False:
            return False
        return True
    if status in _PRUNE_MEMBER_STATUSES:
        if user_oid is not None:
            await chat_repo.remove_member(chat_id, user_oid)
        return False
    return False


async def list_accessible_chats(
    bot,
    db,
    user: dict | None,
) -> list[dict]:
    """Return active Telegram chats accessible to canonical user, verifying non-admin membership."""
    if not isinstance(user, dict) or not bool(user.get("is_active", True)):
        return []
    chat_repo = ChatRepository(db)
    if is_super_admin(user):
        return await chat_repo.list_active_chats()

    user_oid, tg_id = _extract_user_and_tg_id(user)
    if bot is None or user_oid is None or tg_id is None:
        return []

    candidates = await chat_repo.list_candidate_chats_for_user(user_oid)
    valid_candidates = [chat for chat in candidates if chat.get("chat_id") is not None]
    if not valid_candidates:
        return []

    checks = await asyncio.gather(
        *(
            _verify_membership_and_prune(
                bot,
                chat_repo,
                chat["chat_id"],
                user,
                require_can_send=True,
            )
            for chat in valid_candidates
        ),
        return_exceptions=True,
    )
    return [
        chat
        for chat, allowed in zip(valid_candidates, checks)
        if allowed is True
    ]


get_user_manageable_chats = list_accessible_chats


async def verify_user_can_publish_to_chat(
    bot,
    db,
    user: dict | None,
    chat_id: int,
) -> bool:
    """Verify the chat is active and the canonical user is permitted to publish to it."""
    if not isinstance(user, dict) or not bool(user.get("is_active", True)):
        return False
    chat = await db.chats.find_one({"chat_id": chat_id, "is_active": True})
    if not chat:
        return False
    if is_super_admin(user):
        return True
    _, tg_id = _extract_user_and_tg_id(user)
    if bot is None or tg_id is None:
        return False
    return await _verify_membership_and_prune(
        bot,
        ChatRepository(db),
        chat_id,
        user,
        require_can_send=True,
    )
