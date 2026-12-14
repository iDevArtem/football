"""Object-level access control for games (public vs private, clubs, invite tokens, chat membership)."""

import hmac
import inspect
import secrets

from bson import ObjectId

from app.repositories.chats import ChatRepository
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.services.chat_access import _verify_membership_and_prune
from app.services.permissions import can_manage_game


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _extract_active_user_id(user: dict | None) -> ObjectId | None:
    if not isinstance(user, dict) or not bool(user.get("is_active", True)):
        return None
    return _to_object_id(user.get("_id") or user.get("id"))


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


def is_user_in_participants(user_id: ObjectId | str, participants: list[dict]) -> bool:
    """Return True if canonical user is an active participant or added an active friend in the roster."""
    user_oid = _to_object_id(user_id)
    if user_oid is None:
        return False
    for p in participants:
        if p.get("status") not in ("confirmed", "reserve"):
            continue
        if (
            _to_object_id(p.get("user_id")) == user_oid
            or _to_object_id(p.get("added_by_user_id")) == user_oid
        ):
            return True
    return False


async def _get_active_club_membership(
    db,
    club_id: ObjectId,
    user_id: ObjectId,
) -> dict | None:
    """Return active membership for ``user_id`` in ``club_id`` only when the club itself is active."""
    try:
        club = await ClubRepository(db).get_by_id(club_id)
        if club is None or not bool(club.get("is_active", True)):
            return None
        membership = await ClubMembershipRepository(db).get(club_id, user_id)
        if membership and membership.get("status") == "active":
            return membership
    except Exception:
        return None
    return None


async def _is_user_member_of_linked_chats(
    db,
    game: dict,
    user: dict,
    bot=None,
) -> bool:
    user_oid = _extract_active_user_id(user)
    if user_oid is None:
        return False
    chat_ids = _extract_linked_chat_ids(game)
    if not chat_ids:
        return False

    # Fast check in cached db.chats membership
    try:
        res = db.chats.find_one(
            {
                "chat_id": {"$in": chat_ids},
                "is_active": True,
                "$or": [{"member_user_ids": user_oid}, {"added_by": user_oid}],
            }
        )
        if inspect.isawaitable(res):
            cached = await res
            if cached:
                return True
    except Exception:
        pass

    tg_id = user.get("telegram_id")
    if bot is None or not isinstance(tg_id, int) or isinstance(tg_id, bool):
        return False

    chat_repo = ChatRepository(db)
    for chat_id in chat_ids:
        is_member = await _verify_membership_and_prune(
            bot,
            chat_repo,
            chat_id,
            user,
            require_can_send=False,
        )
        if is_member:
            try:
                await chat_repo.add_member(chat_id, user_oid)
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
    active user who is a game/club manager, an active member of the game's active
    club, an existing active participant, holds a valid invite_token, or is a
    member of one of the game's linked Telegram chats.
    """
    uid = _extract_active_user_id(user)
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
                        "$or": [{"user_id": uid}, {"added_by_user_id": uid}],
                    }
                )
                if inspect.isawaitable(res):
                    is_participant = bool(await res)
            except Exception:
                is_participant = False

    if bool(game.get("is_public", False)):
        return True, is_participant

    if uid is None or user is None:
        return False, False

    club_oid = _to_object_id(game.get("club_id"))
    club_membership = (
        await _get_active_club_membership(db, club_oid, uid)
        if club_oid is not None
        else None
    )

    if can_manage_game(user, game, club_membership=club_membership):
        return True, is_participant

    if club_membership is not None:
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

    if await _is_user_member_of_linked_chats(db, game, user, bot=bot):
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
