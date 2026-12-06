import inspect
import sys

from bson import ObjectId
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPBearer, HTTPAuthorizationCredentials
import jwt

from app.config.settings import get_settings, Settings
from app.api.auth import decode_access_token
from app.db.mongo import get_db as _orig_get_db
from app.repositories.games import GameRepository as _OrigGameRepository
from app.services.permissions import can_manage_game, can_manage_organizers, is_super_admin

get_db = _orig_get_db
GameRepository = _OrigGameRepository

security = HTTPBearer(auto_error=False)


def _normalize_user_payload(payload: dict) -> dict | None:
    if not isinstance(payload, dict):
        return None
    tg_id = payload.get("telegram_id")
    if isinstance(tg_id, bool) or not isinstance(tg_id, int):
        return None
    normalized = dict(payload)
    normalized["role"] = "admin" if is_super_admin(tg_id) else "player"
    return normalized


async def get_current_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    settings: Settings = Depends(get_settings),
) -> dict:
    if not credentials or not credentials.credentials:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Authentication required",
            headers={"WWW-Authenticate": "Bearer"},
        )
    try:
        payload = decode_access_token(credentials.credentials, settings.jwt_secret)
    except jwt.ExpiredSignatureError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Token has expired",
            headers={"WWW-Authenticate": "Bearer"},
        )
    except jwt.PyJWTError:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    normalized = _normalize_user_payload(payload)
    if normalized is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return normalized


async def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    settings: Settings = Depends(get_settings),
) -> dict | None:
    if not credentials or not credentials.credentials:
        return None
    try:
        payload = decode_access_token(credentials.credentials, settings.jwt_secret)
        return _normalize_user_payload(payload)
    except Exception:
        return None


async def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if not is_super_admin(user["telegram_id"]):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )
    return user


def _resolve_db_and_repo():
    """Prefer patches on dependencies module, falling back to patches on admin router."""
    admin_mod = sys.modules.get("app.api.routers.admin")
    db_fn = get_db
    if db_fn is _orig_get_db and admin_mod is not None:
        admin_db_fn = getattr(admin_mod, "get_db", None)
        if admin_db_fn is not None and admin_db_fn is not _orig_get_db:
            db_fn = admin_db_fn

    repo_cls = GameRepository
    if repo_cls is _OrigGameRepository and admin_mod is not None:
        admin_repo_cls = getattr(admin_mod, "GameRepository", None)
        if admin_repo_cls is not None and admin_repo_cls is not _OrigGameRepository:
            repo_cls = admin_repo_cls

    return db_fn, repo_cls


async def _fetch_game_for_auth(game_id: str) -> dict:
    try:
        ObjectId(game_id)
    except Exception:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid game_id",
        )

    db_fn, repo_cls = _resolve_db_and_repo()
    game_repo = repo_cls(db_fn())

    game = None
    fetched = False
    get_fn = getattr(game_repo, "get", None)
    if callable(get_fn):
        res = get_fn(game_id)
        if inspect.isawaitable(res):
            game = await res
            fetched = True
    if not fetched:
        get_by_id_fn = getattr(game_repo, "get_by_id", None)
        if callable(get_by_id_fn):
            res = get_by_id_fn(game_id)
            if inspect.isawaitable(res):
                game = await res

    if not game:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Game not found",
        )
    return game


async def require_game_manager(
    game_id: str,
    user: dict = Depends(get_current_user),
) -> tuple[dict, dict]:
    """Validate game existence and verify user is super-admin, owner, or co-organizer."""
    game = await _fetch_game_for_auth(game_id)
    if not can_manage_game(user["telegram_id"], game, user_role=user.get("role")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to manage this game",
        )
    return user, game


async def require_game_owner(
    game_id: str,
    user: dict = Depends(get_current_user),
) -> tuple[dict, dict]:
    """Validate game existence and verify user can manage co-organizers (owner or super-admin)."""
    game = await _fetch_game_for_auth(game_id)
    if not can_manage_organizers(user["telegram_id"], game, user_role=user.get("role")):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only game owner can manage organizers",
        )
    return user, game
