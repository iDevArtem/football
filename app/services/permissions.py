"""Centralized authorization helpers for multi-organizer and club game management."""

from bson import ObjectId

from app.config.settings import get_settings
from app.services.club_permissions import can_manage_club_games


def _to_object_id(value: ObjectId | str | None) -> ObjectId | None:
    if isinstance(value, ObjectId):
        return value
    if isinstance(value, str) and ObjectId.is_valid(value):
        return ObjectId(value)
    return None


def _extract_user_id(user: dict | None) -> ObjectId | None:
    if not isinstance(user, dict):
        return None
    if not bool(user.get("is_active", True)):
        return None
    return _to_object_id(user.get("_id") or user.get("id"))


def _membership_matches_game_and_user(
    club_membership: dict | None,
    game: dict,
    user_oid: ObjectId,
) -> bool:
    if not isinstance(club_membership, dict):
        return False
    game_club_oid = _to_object_id(game.get("club_id"))
    if game_club_oid is None:
        return False
    if club_membership.get("club_id") is not None:
        if _to_object_id(club_membership.get("club_id")) != game_club_oid:
            return False
    if club_membership.get("user_id") is not None:
        if _to_object_id(club_membership.get("user_id")) != user_oid:
            return False
    return True


def is_super_admin(user: dict | None) -> bool:
    """Return True when the canonical user is an active super-admin."""
    if not isinstance(user, dict) or not bool(user.get("is_active", True)):
        return False
    if bool(user.get("is_super_admin")) or user.get("role") == "admin":
        return True
    tg_id = user.get("telegram_id")
    if isinstance(tg_id, int) and not isinstance(tg_id, bool):
        return tg_id in get_settings().admin_ids
    return False


def is_game_owner(user_id: ObjectId | str | None, game: dict | None) -> bool:
    """Return True when the canonical user created the given game."""
    if not game:
        return False
    user_oid = _to_object_id(user_id)
    created_by = _to_object_id(game.get("created_by"))
    return user_oid is not None and created_by is not None and created_by == user_oid


def is_co_organizer(user_id: ObjectId | str | None, game: dict | None) -> bool:
    """Return True when the canonical user is listed in the game's co_organizers."""
    if not game:
        return False
    user_oid = _to_object_id(user_id)
    if user_oid is None:
        return False
    for uid in game.get("co_organizers") or []:
        if _to_object_id(uid) == user_oid:
            return True
    return False


def can_manage_game(
    user: dict | None,
    game: dict | None,
    club_membership: dict | None = None,
) -> bool:
    """Return True if user can manage the game (super-admin, owner, co-organizer, or club owner/manager)."""
    if not game or not isinstance(user, dict) or not bool(user.get("is_active", True)):
        return False
    if is_super_admin(user):
        return True
    user_oid = _extract_user_id(user)
    if user_oid is None:
        return False
    if is_game_owner(user_oid, game) or is_co_organizer(user_oid, game):
        return True
    if _membership_matches_game_and_user(club_membership, game, user_oid):
        return can_manage_club_games(club_membership, is_super_admin=False)
    return False


def can_manage_organizers(
    user: dict | None,
    game: dict | None,
    club_membership: dict | None = None,
) -> bool:
    """Return True if user can manage co-organizers (super-admin, game owner, or club owner/manager)."""
    if not game or not isinstance(user, dict) or not bool(user.get("is_active", True)):
        return False
    if is_super_admin(user):
        return True
    user_oid = _extract_user_id(user)
    if user_oid is None:
        return False
    if is_game_owner(user_oid, game):
        return True
    if _membership_matches_game_and_user(club_membership, game, user_oid):
        return can_manage_club_games(club_membership, is_super_admin=False)
    return False


def get_game_manager_ids(game: dict | None) -> list[ObjectId]:
    """Return deduplicated canonical user IDs of the game owner and co-organizers in order."""
    if not game:
        return []
    manager_ids: list[ObjectId] = []
    created_by = _to_object_id(game.get("created_by"))
    if created_by is not None:
        manager_ids.append(created_by)
    for uid in game.get("co_organizers") or []:
        oid = _to_object_id(uid)
        if oid is not None and oid not in manager_ids:
            manager_ids.append(oid)
    return manager_ids
