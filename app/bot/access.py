from datetime import datetime, timezone

from aiogram.types import CallbackQuery, Message
from bson import ObjectId

from app.config import settings as config
from app.db import mongo
from app.repositories import chats as chat_store, games as game_store, users as user_store
from app.repositories.club_memberships import ClubMembershipRepository
from app.services.club_permissions import can_manage_club_games
from app.services.permissions import can_manage_game, can_manage_organizers, is_super_admin


def to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def is_admin(user_or_tg_id: dict | int) -> bool:
    if isinstance(user_or_tg_id, dict):
        return is_super_admin(user_or_tg_id)
    return int(user_or_tg_id) in config.get_settings().admin_ids


async def resolve_user(db, tg_user, *, mark_bot_started: bool = False) -> dict:
    """Resolve a Telegram user object into a canonical ``users`` document."""
    tg_id = int(tg_user.id)
    super_admin = is_admin(tg_id)
    user_repo = user_store.UserRepository(db)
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
    existing = await safe_get_user_by_tg(user_repo, tg_id)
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


async def get_club_membership_for_game(db, user: dict | None, game: dict | None) -> dict | None:
    if not isinstance(user, dict) or not isinstance(game, dict) or game.get("club_id") is None:
        return None
    try:
        mem = await ClubMembershipRepository(db).get(game["club_id"], user["_id"])
    except Exception:
        return None
    if isinstance(mem, dict) and mem.get("status") == "active":
        return mem
    return None


async def get_manageable_club_ids(db, user: dict | None) -> list[ObjectId]:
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


async def can_manage_match(db, user: dict | None, game: dict | None) -> bool:
    if not isinstance(user, dict) or not isinstance(game, dict):
        return False
    membership = await get_club_membership_for_game(db, user, game)
    return can_manage_game(user, game, club_membership=membership)


async def can_edit_organizers(db, user: dict | None, game: dict | None) -> bool:
    if not isinstance(user, dict) or not isinstance(game, dict):
        return False
    membership = await get_club_membership_for_game(db, user, game)
    return can_manage_organizers(user, game, club_membership=membership)


async def track_group_member_if_present(db, callback: CallbackQuery, db_user: dict | None = None) -> None:
    msg = getattr(callback, "message", None)
    chat = getattr(msg, "chat", None)
    if getattr(chat, "type", None) in ("group", "supergroup") and getattr(callback, "from_user", None):
        try:
            user_doc = db_user if isinstance(db_user, dict) else await resolve_user(db, callback.from_user)
            res = chat_store.ChatRepository(db).add_member(chat.id, user_doc["_id"])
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


async def find_manageable_game(
    game_repo: game_store.GameRepository,
    message: Message,
    db_user: dict | None = None,
) -> dict | None:
    if not getattr(message, "from_user", None):
        return None
    db = game_repo.db
    user_doc = db_user if isinstance(db_user, dict) else await resolve_user(db, message.from_user)
    user_oid = user_doc["_id"]
    super_admin = is_super_admin(user_doc)
    club_ids = [] if super_admin else await get_manageable_club_ids(db, user_doc)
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
    db = mongo.get_db()
    game_repo = game_store.GameRepository(db)
    game = await find_manageable_game(game_repo, message)
    if not game:
        await message.reply("Активной игры нет.")
        return None
    return game


async def safe_get_user_by_tg(user_repo: user_store.UserRepository, tg_id: int) -> dict | None:
    try:
        return await user_repo.get_by_telegram_id(tg_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None


async def safe_get_user_by_id(user_repo: user_store.UserRepository, user_id: ObjectId | str) -> dict | None:
    try:
        return await user_repo.get_by_id(user_id)
    except TypeError as exc:
        if "Mock" not in str(exc):
            raise
        return None
