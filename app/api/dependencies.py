import inspect
import sys

from bson import ObjectId
from fastapi import Depends, HTTPException, status
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
import jwt

from app.api.auth import decode_access_token
from app.config.settings import Settings, get_settings
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.games import GameRepository as _OrigGameRepository
from app.repositories.users import UserRepository
from app.services.permissions import can_manage_game, can_manage_organizers

get_db = _orig_get_db
GameRepository = _OrigGameRepository

security = HTTPBearer(auto_error=False)


def _get_db():
    if get_db is not _orig_get_db:
        return get_db()
    return _mongo_mod.get_db()


def _compute_is_super_admin(doc: dict, settings: Settings) -> bool:
    tg_id = doc.get("telegram_id")
    return bool(
        doc.get("is_super_admin")
        or (tg_id is not None and not isinstance(tg_id, bool) and tg_id in settings.admin_ids)
    )


async def _load_active_user(payload: dict, settings: Settings) -> dict | None:
    if not isinstance(payload, dict):
        return None
    sub = payload.get("sub")
    if not isinstance(sub, str) or not ObjectId.is_valid(sub):
        return None

    user_repo = UserRepository(_get_db())
    doc = await user_repo.get_by_id(sub)
    if doc is None or not bool(doc.get("is_active", True)):
        return None

    super_admin = _compute_is_super_admin(doc, settings)
    user = dict(doc)
    user["id"] = str(doc["_id"])
    user["is_super_admin"] = super_admin
    user["role"] = "admin" if super_admin else "player"
    return user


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

    user = await _load_active_user(payload, settings)
    if user is None:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid authentication token",
            headers={"WWW-Authenticate": "Bearer"},
        )
    return user


async def get_optional_user(
    credentials: HTTPAuthorizationCredentials | None = Depends(security),
    settings: Settings = Depends(get_settings),
) -> dict | None:
    if not credentials or not credentials.credentials:
        return None
    try:
        payload = decode_access_token(credentials.credentials, settings.jwt_secret)
    except jwt.PyJWTError:
        return None
    return await _load_active_user(payload, settings)


async def require_verified_user(user: dict = Depends(get_current_user)) -> dict:
    is_verified = (
        bool(user.get("is_super_admin"))
        or bool(user.get("email_verified"))
        or (user.get("telegram_id") is not None)
        or bool(user.get("google_id"))
    )
    if not is_verified:
        detail = "EMAIL_NOT_VERIFIED" if user.get("email") else "CONTACT_VERIFICATION_REQUIRED"
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail=detail,
        )
    return user


async def require_admin(user: dict = Depends(get_current_user)) -> dict:
    if not user.get("is_super_admin"):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Administrator access required",
        )
    return user


def _resolve_db_and_repo():
    """Prefer patches on dependencies module, falling back to patches on admin router."""
    admin_mod = sys.modules.get("app.api.routers.admin")
    db_fn = _get_db
    if get_db is _orig_get_db and admin_mod is not None:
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


async def load_active_club_membership_for_game(
    db,
    game: dict | None,
    user: dict | None,
) -> dict | None:
    """Return active club membership for ``user`` in ``game['club_id']`` only if the club is active."""
    if not isinstance(game, dict) or not isinstance(user, dict):
        return None
    if not bool(user.get("is_active", True)):
        return None

    raw_club_id = game.get("club_id")
    if isinstance(raw_club_id, ObjectId):
        club_oid = raw_club_id
    elif isinstance(raw_club_id, str) and ObjectId.is_valid(raw_club_id):
        club_oid = ObjectId(raw_club_id)
    else:
        return None

    raw_user_id = user.get("_id") or user.get("id")
    if isinstance(raw_user_id, ObjectId):
        user_oid = raw_user_id
    elif isinstance(raw_user_id, str) and ObjectId.is_valid(raw_user_id):
        user_oid = ObjectId(raw_user_id)
    else:
        return None

    club = await ClubRepository(db).get_by_id(club_oid)
    if club is None or not bool(club.get("is_active", True)):
        return None

    membership = await ClubMembershipRepository(db).get(club_oid, user_oid)
    if membership and membership.get("status") == "active":
        return membership
    return None


async def require_game_manager(
    game_id: str,
    user: dict = Depends(get_current_user),
) -> tuple[dict, dict]:
    """Validate game existence and verify user is super-admin, owner, co-organizer, or active club owner/manager."""
    game = await _fetch_game_for_auth(game_id)
    db_fn, _ = _resolve_db_and_repo()
    club_membership = await load_active_club_membership_for_game(db_fn(), game, user)
    if not can_manage_game(user, game, club_membership=club_membership):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Not authorized to manage this game",
        )
    return user, game


async def require_game_owner(
    game_id: str,
    user: dict = Depends(get_current_user),
) -> tuple[dict, dict]:
    """Validate game existence and verify user can manage co-organizers (owner, active club owner/manager, or super-admin)."""
    game = await _fetch_game_for_auth(game_id)
    db_fn, _ = _resolve_db_and_repo()
    club_membership = await load_active_club_membership_for_game(db_fn(), game, user)
    if not can_manage_organizers(user, game, club_membership=club_membership):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only game owner can manage organizers",
        )
    return user, game
