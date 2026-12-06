"""Object-level access control for games (public vs private, invite tokens, chat membership)."""

import hmac
import inspect
import secrets

from app.repositories.chats import ChatRepository
from app.services.chat_access import _verify_membership_and_prune
from app.services.permissions import can_manage_game


def _extract_linked_chat_ids(game: dict) -> list[int]:
    chat_ids: list[int] = []
    for m in game.get("messages") or []:
        cid = m.get("chat_id")
        if isinstance(cid, int) and cid not in chat_ids:
            chat_ids.append(cid)
    legacy_cid = game.get("chat_id")
    if isinstance(legacy_cid, int) and legacy_cid not in chat_ids:
        chat_ids.append(legacy_cid)
    return chat_ids


def is_user_in_participants(user_id: int, participants: list[dict]) -> bool:
    """Return True if user is an active participant or added an active friend in the roster."""
    for p in participants:
        if p.get("status") not in ("confirmed", "reserve"):
            continue
        if p.get("telegram_id") == user_id or p.get("added_by_telegram_id") == user_id:
            return True
    return False


async def _is_user_member_of_linked_chats(db, game: dict, user_id: int, bot=None) -> bool:
    chat_ids = _extract_linked_chat_ids(game)
    if not chat_ids:
        return False

    # Fast check in cached db.chats membership
    try:
        res = db.chats.find_one(
            {
                "chat_id": {"$in": chat_ids},
                "is_active": True,
                "$or": [{"member_ids": user_id}, {"added_by": user_id}],
            }
        )
        if inspect.isawaitable(res):
            cached = await res
            if cached:
                return True
    except Exception:
        pass

    if bot is None:
        return False

    chat_repo = ChatRepository(db)
    for chat_id in chat_ids:
        is_member = await _verify_membership_and_prune(
            bot, chat_repo, chat_id, user_id, require_can_send=False
        )
        if is_member:
            try:
                await chat_repo.add_member(chat_id, user_id)
            except Exception:
                pass
            return True
    return False


async def can_access_game(
    db,
    game: dict,
    user: dict | None,
    *,
    participants: list[dict] | None = None,
    invite_token: str | None = None,
    bot=None,
) -> tuple[bool, bool]:
    """Return (allowed, is_participant) for viewing or joining a game.

    Public games are readable by anyone. Private games require an authenticated
    user who is either a manager, an existing active participant, holds a valid
    invite_token, or is a member of one of the game's linked Telegram chats.
    """
    uid = user.get("telegram_id") if user else None
    is_participant = False

    if uid is not None:
        if participants is not None:
            is_participant = is_user_in_participants(uid, participants)
        else:
            try:
                res = db.participants.find_one(
                    {
                        "game_id": game["_id"],
                        "status": {"$in": ["confirmed", "reserve"]},
                        "$or": [{"telegram_id": uid}, {"added_by_telegram_id": uid}],
                    }
                )
                if inspect.isawaitable(res):
                    is_participant = bool(await res)
            except Exception:
                is_participant = False

    if bool(game.get("is_public", False)):
        return True, is_participant

    if uid is None:
        return False, False

    if can_manage_game(uid, game, user_role=user.get("role")):
        return True, is_participant

    if is_participant:
        return True, True

    stored_token = game.get("invite_token")
    if (
        invite_token
        and stored_token
        and isinstance(stored_token, str)
        and hmac.compare_digest(invite_token.strip(), stored_token)
    ):
        return True, False

    if await _is_user_member_of_linked_chats(db, game, uid, bot=bot):
        return True, False

    return False, False


async def ensure_invite_token(game_repo, game: dict) -> str:
    """Return existing invite_token or lazily create & persist one for legacy games."""
    token = game.get("invite_token")
    if token and isinstance(token, str):
        return token
    token = secrets.token_urlsafe(16)
    game["invite_token"] = token
    setter = getattr(game_repo, "set_invite_token", None)
    if callable(setter):
        try:
            res = setter(str(game["_id"]), token)
            if inspect.isawaitable(res):
                await res
        except Exception:
            pass
    return token
