"""Centralized authorization helpers for multi-organizer game management."""

from app.config.settings import get_settings


def is_super_admin(user_id: int, *, user_role: str | None = None) -> bool:
    """Return True when the user is configured in ADMIN_TELEGRAM_IDS or has a verified live admin role."""
    if user_role == "admin":
        return True
    return user_id in get_settings().admin_ids


def is_game_owner(user_id: int, game: dict | None) -> bool:
    """Return True when the user created the given game."""
    if not game:
        return False
    created_by = game.get("created_by")
    return created_by is not None and created_by == user_id


def is_co_organizer(user_id: int, game: dict | None) -> bool:
    """Return True when the user is listed in the game's co_organizers."""
    if not game:
        return False
    co_organizers = game.get("co_organizers") or []
    return user_id in co_organizers


def can_manage_game(
    user_id: int,
    game: dict | None,
    *,
    user_role: str | None = None,
) -> bool:
    """Return True if the user can manage the game (super-admin, owner, or co-organizer)."""
    if not game:
        return False
    return (
        is_super_admin(user_id, user_role=user_role)
        or is_game_owner(user_id, game)
        or is_co_organizer(user_id, game)
    )


def can_manage_organizers(
    user_id: int,
    game: dict | None,
    *,
    user_role: str | None = None,
) -> bool:
    """Return True if the user can add or remove co-organizers (super-admin or owner only)."""
    if not game:
        return False
    return is_super_admin(user_id, user_role=user_role) or is_game_owner(user_id, game)


def get_game_manager_ids(game: dict | None) -> list[int]:
    """Return deduplicated user IDs of the game owner and co-organizers in order."""
    if not game:
        return []
    manager_ids: list[int] = []
    created_by = game.get("created_by")
    if created_by is not None:
        manager_ids.append(created_by)
    for uid in game.get("co_organizers") or []:
        if uid is not None and uid not in manager_ids:
            manager_ids.append(uid)
    return manager_ids
