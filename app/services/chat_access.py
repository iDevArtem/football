"""Chat access isolation service backed by live Telegram getChatMember checks."""

import asyncio
import logging

from aiogram.exceptions import TelegramBadRequest, TelegramForbiddenError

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


async def _verify_membership_and_prune(
    bot,
    chat_repo: ChatRepository,
    chat_id: int,
    user_id: int,
    *,
    require_can_send: bool = True,
) -> bool:
    """Verify user's membership via Telegram and prune stale chat/member records."""
    try:
        member = await asyncio.wait_for(bot.get_chat_member(chat_id, user_id), timeout=5.0)
    except TelegramForbiddenError:
        await chat_repo.set_active_status(chat_id, False)
        return False
    except TelegramBadRequest as exc:
        msg = str(exc).lower()
        if any(marker in msg for marker in _INACTIVE_CHAT_ERROR_MARKERS):
            await chat_repo.set_active_status(chat_id, False)
            return False
        if any(marker in msg for marker in _MISSING_USER_ERROR_MARKERS):
            await chat_repo.remove_member(chat_id, user_id)
            return False
        logger.warning(
            "Unexpected TelegramBadRequest verifying membership (chat_id=%s, user_id=%s): %s",
            chat_id,
            user_id,
            exc,
        )
        return False
    except Exception as exc:
        logger.warning(
            "Failed to verify chat membership (chat_id=%s, user_id=%s): %s",
            chat_id,
            user_id,
            exc,
        )
        return False

    status = getattr(member, "status", None)
    if status in ALLOWED_MEMBER_STATUSES:
        return True
    if status == "restricted":
        if not getattr(member, "is_member", False):
            await chat_repo.remove_member(chat_id, user_id)
            return False
        if require_can_send and getattr(member, "can_send_messages", True) is False:
            return False
        return True
    if status in _PRUNE_MEMBER_STATUSES:
        await chat_repo.remove_member(chat_id, user_id)
        return False
    return False


async def list_accessible_chats(
    bot,
    db,
    user_id: int,
    *,
    user_role: str | None = None,
) -> list[dict]:
    """Return active chats accessible to user, verifying non-admin membership via Telegram."""
    chat_repo = ChatRepository(db)
    if is_super_admin(user_id, user_role=user_role):
        return await chat_repo.list_active_chats()
    if bot is None:
        return []

    candidates = await chat_repo.list_candidate_chats_for_user(user_id)
    valid_candidates = [chat for chat in candidates if chat.get("chat_id") is not None]
    if not valid_candidates:
        return []

    checks = await asyncio.gather(
        *(
            _verify_membership_and_prune(bot, chat_repo, chat["chat_id"], user_id, require_can_send=True)
            for chat in valid_candidates
        ),
        return_exceptions=True,
    )
    return [
        chat
        for chat, allowed in zip(valid_candidates, checks)
        if allowed is True
    ]


async def verify_user_can_publish_to_chat(
    bot,
    db,
    user_id: int,
    chat_id: int,
    *,
    user_role: str | None = None,
) -> bool:
    """Verify the chat is active and the user is permitted to publish to it."""
    chat = await db.chats.find_one({"chat_id": chat_id, "is_active": True})
    if not chat:
        return False
    if is_super_admin(user_id, user_role=user_role):
        return True
    if bot is None:
        return False
    return await _verify_membership_and_prune(
        bot, ChatRepository(db), chat_id, user_id, require_can_send=True
    )
