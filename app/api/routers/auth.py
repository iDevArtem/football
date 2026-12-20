import asyncio
import logging
import time
from typing import Optional
from urllib.parse import quote

from aiogram.exceptions import TelegramForbiddenError
from aiogram.types import InlineKeyboardButton, InlineKeyboardMarkup
from email_validator import EmailNotValidError, validate_email
from fastapi import APIRouter, Depends, HTTPException, status
from pydantic import BaseModel, ConfigDict, field_validator

from app.api.auth import (
    create_access_token,
    validate_init_data,
    validate_widget_data,
    verify_google_id_token,
)
from app.api.dependencies import get_current_user
from app.bot.bot_instance import get_bot
from app.config.limits import limits
from app.config.settings import Settings, get_settings
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.auth_tokens import AuthTokenRepository
from app.repositories.users import ConflictError, LastAuthMethodError, UserRepository
from app.services.email import send_password_reset_email, send_verification_email
from app.services.passwords import hash_password, validate_password_strength, verify_password

logger = logging.getLogger(__name__)
router = APIRouter(tags=["auth"])

get_db = _orig_get_db

EMAIL_VERIFY_TTL_SECONDS = 86400
PASSWORD_RESET_TTL_SECONDS = 3600
TELEGRAM_LINK_TTL_SECONDS = 900
TELEGRAM_LOGIN_TTL_SECONDS = 300
RESEND_VERIFICATION_COOLDOWN_SECONDS = 60
PASSWORD_RESET_COOLDOWN_SECONDS = 60

_RESEND_VERIFICATION_COOLDOWNS: dict[str, float] = {}
_FORGOT_PASSWORD_COOLDOWNS: dict[str, float] = {}


def _get_db():
    if get_db is not _orig_get_db:
        return get_db()
    return _mongo_mod.get_db()


def _normalize_email_input(raw: str) -> str:
    cleaned = (raw or "").strip().lower()
    if not cleaned:
        raise ValueError("Invalid email address")
    try:
        info = validate_email(cleaned, check_deliverability=False)
        return info.normalized.lower()
    except EmailNotValidError as exc:
        raise ValueError(str(exc)) from exc


def _compute_is_super_admin(user_doc: dict, settings: Settings) -> bool:
    tg_id = user_doc.get("telegram_id")
    return bool(
        user_doc.get("is_super_admin")
        or (tg_id is not None and not isinstance(tg_id, bool) and tg_id in settings.admin_ids)
    )


def serialize_user(user_doc: dict, settings: Settings) -> dict:
    """Serialize a user document safely without exposing password_hash or google_id."""
    is_admin = _compute_is_super_admin(user_doc, settings)
    uid = str(user_doc["_id"]) if "_id" in user_doc else str(user_doc.get("id", ""))
    player_profile = user_doc.get("player_profile") or {
        "primary_position": None,
        "secondary_positions": [],
        "preferred_foot": None,
    }
    coach_profile = user_doc.get("coach_profile") or {
        "specialization": None,
        "experience_years": None,
        "bio": None,
    }
    return {
        "id": uid,
        "username": user_doc.get("username"),
        "display_name": user_doc.get("display_name") or "",
        "first_name": user_doc.get("first_name") or "",
        "last_name": user_doc.get("last_name"),
        "avatar_url": user_doc.get("avatar_url"),
        "city": user_doc.get("city"),
        "bio": user_doc.get("bio"),
        "email": user_doc.get("email"),
        "email_verified": bool(user_doc.get("email_verified", False)),
        "is_verified": bool(
            is_admin
            or user_doc.get("email_verified")
            or (user_doc.get("telegram_id") is not None)
            or user_doc.get("google_id")
        ),
        "telegram_id": user_doc.get("telegram_id"),
        "telegram_username": user_doc.get("telegram_username"),
        "bot_started": bool(user_doc.get("bot_started", False)),
        "notify_dm_games": bool(user_doc.get("notify_dm_games", True)),
        "is_super_admin": is_admin,
        "role": "admin" if is_admin else "player",
        "player_profile": player_profile,
        "coach_profile": coach_profile,
        "providers": {
            "login": bool(user_doc.get("username") and user_doc.get("password_hash")),
            "password": bool(user_doc.get("password_hash")),
            "email": bool(user_doc.get("email")),
            "google": bool(user_doc.get("google_id")),
            "telegram": user_doc.get("telegram_id") is not None,
        },
    }


def _issue_auth_response(user_doc: dict, settings: Settings) -> dict:
    is_admin = _compute_is_super_admin(user_doc, settings)
    token = create_access_token(user_doc["_id"], is_admin, settings.jwt_secret)
    return {
        "access_token": token,
        "token_type": "bearer",
        "user": serialize_user(user_doc, settings),
    }


class RegisterRequest(BaseModel):
    username: str
    password: str
    display_name: str = ""


class LoginRequest(BaseModel):
    identifier: str = ""
    username: str = ""
    email: str = ""
    password: str


class VerifyEmailRequest(BaseModel):
    token: str


class ForgotPasswordRequest(BaseModel):
    identifier: str = ""
    email: str = ""


class ResetPasswordRequest(BaseModel):
    token: str
    new_password: str


class GoogleAuthRequest(BaseModel):
    id_token: str


class LinkLoginRequest(BaseModel):
    username: str
    password: Optional[str] = None


class LinkEmailRequest(BaseModel):
    email: str
    password: Optional[str] = None

    @field_validator("email")
    @classmethod
    def validate_email_field(cls, value: str) -> str:
        return _normalize_email_input(value)


class ChangePasswordRequest(BaseModel):
    current_password: Optional[str] = None
    new_password: str


class TMALoginRequest(BaseModel):
    init_data: str


class TelegramWidgetAuthRequest(BaseModel):
    model_config = ConfigDict(extra="allow")

    id: int | str
    auth_date: int | str
    hash: str
    first_name: Optional[str] = ""
    last_name: Optional[str] = None
    username: Optional[str] = None
    photo_url: Optional[str] = None


class TelegramBotPollRequest(BaseModel):
    token: str


class TelegramUserObj:
    def __init__(self, d: dict):
        self.id = int(d.get("id"))
        self.first_name = str(d.get("first_name") or "")
        self.last_name = d.get("last_name")
        self.username = d.get("username")

    @property
    def full_name(self) -> str:
        parts = [p.strip() for p in (self.first_name, self.last_name) if p and p.strip()]
        return " ".join(parts)


@router.post("/register")
async def register_login(
    req: RegisterRequest,
    settings: Settings = Depends(get_settings),
):
    try:
        UserRepository.validate_username(req.username)
        validate_password_strength(req.password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    pw_hash = await asyncio.to_thread(hash_password, req.password)
    db = _get_db()
    user_repo = UserRepository(db)

    try:
        user_doc = await user_repo.create_login_user(
            username=req.username,
            password_hash=pw_hash,
            display_name=req.display_name,
        )
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    return _issue_auth_response(user_doc, settings)


@router.post("/login")
async def login_credentials(
    req: LoginRequest,
    settings: Settings = Depends(get_settings),
):
    raw_identifier = (
        (req.identifier or "").strip()
        or (req.username or "").strip()
        or (req.email or "").strip()
    )
    if not raw_identifier or not req.password:
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid login or password",
        )

    user_repo = UserRepository(_get_db())
    user_doc = await user_repo.get_by_identifier(raw_identifier)
    if (
        user_doc is None
        or not bool(user_doc.get("is_active", True))
        or not user_doc.get("password_hash")
        or not await asyncio.to_thread(verify_password, req.password, user_doc["password_hash"])
    ):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="Invalid login or password",
        )

    return _issue_auth_response(user_doc, settings)


@router.post("/verify-email")
async def verify_email_address(
    req: VerifyEmailRequest,
    settings: Settings = Depends(get_settings),
):
    raw_token = (req.token or "").strip()
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification token",
        )

    db = _get_db()
    token_repo = AuthTokenRepository(db)
    user_repo = UserRepository(db)

    token_doc = await token_repo.consume_token(raw_token, "email_verify")
    if token_doc is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired verification token",
        )

    try:
        user_doc = await user_repo.mark_email_verified(
            token_doc["user_id"],
            email=token_doc.get("target_email"),
        )
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    if user_doc is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    return {"ok": True, "user": serialize_user(user_doc, settings)}


@router.post("/resend-verification")
async def resend_verification_email(
    user: dict = Depends(get_current_user),
):
    email = user.get("email")
    if not email:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="No email address associated with this account",
        )
    if user.get("email_verified"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Email is already verified",
        )

    uid = user["id"]
    now_mono = time.monotonic()
    if len(_RESEND_VERIFICATION_COOLDOWNS) > 1000:
        cutoff = now_mono - RESEND_VERIFICATION_COOLDOWN_SECONDS
        for stale_uid in [k for k, ts in _RESEND_VERIFICATION_COOLDOWNS.items() if ts < cutoff]:
            _RESEND_VERIFICATION_COOLDOWNS.pop(stale_uid, None)

    last_sent = _RESEND_VERIFICATION_COOLDOWNS.get(uid)
    if last_sent is not None and (now_mono - last_sent) < RESEND_VERIFICATION_COOLDOWN_SECONDS:
        retry_after = int(RESEND_VERIFICATION_COOLDOWN_SECONDS - (now_mono - last_sent)) + 1
        raise HTTPException(
            status_code=status.HTTP_429_TOO_MANY_REQUESTS,
            detail=f"Please wait {retry_after} seconds before requesting another verification email",
            headers={"Retry-After": str(retry_after)},
        )

    _RESEND_VERIFICATION_COOLDOWNS[uid] = now_mono
    try:
        token_repo = AuthTokenRepository(_get_db())
        raw_token = await token_repo.create_token(
            user["_id"],
            "email_verify",
            ttl_seconds=EMAIL_VERIFY_TTL_SECONDS,
            target_email=email,
        )
        await send_verification_email(email, raw_token)
    except Exception:
        if last_sent is None:
            _RESEND_VERIFICATION_COOLDOWNS.pop(uid, None)
        else:
            _RESEND_VERIFICATION_COOLDOWNS[uid] = last_sent
        raise

    return {"ok": True}


async def _send_telegram_password_reset(bot, telegram_id: int, reset_url: str) -> None:
    text = (
        "🔑 Запрос на сброс пароля.\n\n"
        "Чтобы задать новый пароль, нажмите кнопку ниже или перейдите по ссылке:\n"
        f"{reset_url}\n\n"
        "Ссылка действительна 1 час. Если вы не запрашивали сброс пароля, просто проигнорируйте это сообщение."
    )
    keyboard = InlineKeyboardMarkup(
        inline_keyboard=[[InlineKeyboardButton(text="🔑 Сбросить пароль", url=reset_url)]]
    )
    await bot.send_message(chat_id=int(telegram_id), text=text, reply_markup=keyboard)


@router.post("/forgot-password")
async def forgot_password(
    req: ForgotPasswordRequest,
    settings: Settings = Depends(get_settings),
):
    raw_identifier = (req.identifier or "").strip() or (req.email or "").strip()
    if not raw_identifier:
        return {"ok": True}

    db = _get_db()
    user_repo = UserRepository(db)
    user_doc = await user_repo.get_by_identifier(raw_identifier)
    if user_doc is None or not bool(user_doc.get("is_active", True)):
        return {"ok": True}

    uid = str(user_doc["_id"])
    now_mono = time.monotonic()
    if len(_FORGOT_PASSWORD_COOLDOWNS) > 1000:
        cutoff = now_mono - PASSWORD_RESET_COOLDOWN_SECONDS
        for stale_uid in [k for k, ts in _FORGOT_PASSWORD_COOLDOWNS.items() if ts < cutoff]:
            _FORGOT_PASSWORD_COOLDOWNS.pop(stale_uid, None)

    last_sent = _FORGOT_PASSWORD_COOLDOWNS.get(uid)
    if last_sent is not None and (now_mono - last_sent) < PASSWORD_RESET_COOLDOWN_SECONDS:
        return {"ok": True}

    email = user_doc.get("email")
    telegram_id = user_doc.get("telegram_id")
    can_send_email = bool(
        email and (bool(user_doc.get("email_verified")) or telegram_id is None)
    )
    has_telegram = telegram_id is not None and not isinstance(telegram_id, bool)
    bot = get_bot() if has_telegram else None
    can_send_telegram = has_telegram and bot is not None

    if not can_send_email and not can_send_telegram:
        return {"ok": True}

    _FORGOT_PASSWORD_COOLDOWNS[uid] = now_mono
    token_repo = AuthTokenRepository(db)
    raw_token = await token_repo.create_token(
        user_doc["_id"],
        "password_reset",
        ttl_seconds=PASSWORD_RESET_TTL_SECONDS,
        target_email=email,
    )

    if can_send_email:
        try:
            await send_password_reset_email(email, raw_token)
        except Exception:
            logger.exception(
                "Failed to send password reset email for user_id=%s",
                user_doc["_id"],
            )

    if can_send_telegram and bot is not None:
        reset_url = f"{settings.webapp_url.rstrip('/')}/reset-password?token={quote(raw_token, safe='')}"
        try:
            await _send_telegram_password_reset(bot, int(telegram_id), reset_url)
        except TelegramForbiddenError:
            logger.info(
                "Telegram DM blocked/unstarted for password reset user_id=%s",
                user_doc["_id"],
            )
            await user_repo.set_bot_started(user_doc["_id"], False)
        except Exception:
            logger.exception(
                "Failed to send password reset Telegram DM for user_id=%s",
                user_doc["_id"],
            )

    return {"ok": True}


@router.post("/reset-password")
async def reset_password(req: ResetPasswordRequest):
    try:
        validate_password_strength(req.new_password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    raw_token = (req.token or "").strip()
    if not raw_token:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset token",
        )

    db = _get_db()
    token_repo = AuthTokenRepository(db)
    user_repo = UserRepository(db)

    token_doc = await token_repo.consume_token(raw_token, "password_reset")
    if token_doc is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Invalid or expired password reset token",
        )

    pw_hash = await asyncio.to_thread(hash_password, req.new_password)
    await user_repo.update_password(token_doc["user_id"], pw_hash)
    return {"ok": True}


@router.post("/google")
async def login_google(
    req: GoogleAuthRequest,
    settings: Settings = Depends(get_settings),
):
    if not (settings.google_client_id or "").strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured",
        )

    try:
        google_info = await asyncio.to_thread(
            verify_google_id_token,
            req.id_token,
            settings.google_client_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))

    user_repo = UserRepository(_get_db())
    user_doc = await user_repo.get_by_google_id(google_info["sub"])

    if user_doc is not None:
        if not bool(user_doc.get("is_active", True)):
            raise HTTPException(
                status_code=status.HTTP_401_UNAUTHORIZED,
                detail="User account is inactive",
            )
    else:
        existing_by_email = await user_repo.get_by_email(google_info["email"])
        if existing_by_email is not None:
            if not bool(existing_by_email.get("is_active", True)):
                raise HTTPException(
                    status_code=status.HTTP_401_UNAUTHORIZED,
                    detail="User account is inactive",
                )
            if existing_by_email.get("email_verified") is not True:
                raise HTTPException(
                    status_code=status.HTTP_409_CONFLICT,
                    detail=(
                        "An unverified account with this email already exists. "
                        "Sign in with your password and link Google in your profile."
                    ),
                )
            try:
                user_doc = await user_repo.link_google(
                    existing_by_email["_id"],
                    google_id=google_info["sub"],
                    email=google_info["email"],
                )
            except ConflictError as exc:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
            if not user_doc.get("avatar_url") and google_info.get("picture"):
                updated = await user_repo.update_profile(
                    user_doc["_id"],
                    {"avatar_url": google_info["picture"]},
                )
                if updated is not None:
                    user_doc = updated
        else:
            try:
                user_doc = await user_repo.create_google_user(
                    google_id=google_info["sub"],
                    email=google_info["email"],
                    display_name=google_info.get("name") or "",
                    avatar_url=google_info.get("picture"),
                )
            except ConflictError as exc:
                raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))

    return _issue_auth_response(user_doc, settings)


@router.post("/tma")
async def login_tma(
    req: TMALoginRequest,
    settings: Settings = Depends(get_settings),
):
    try:
        validated = validate_init_data(req.init_data, settings.bot_token)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))

    user_raw = validated.get("user")
    if not isinstance(user_raw, dict) or "id" not in user_raw:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="No user data in initData")

    try:
        tg_user = TelegramUserObj(user_raw)
    except (ValueError, TypeError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid user data in initData")

    is_admin = tg_user.id in settings.admin_ids
    user_repo = UserRepository(_get_db())
    user_doc = await user_repo.upsert_from_telegram(tg_user, is_super_admin=is_admin)
    if not bool(user_doc.get("is_active", True)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is inactive",
        )

    return _issue_auth_response(user_doc, settings)


@router.post("/widget")
async def login_widget(
    data: TelegramWidgetAuthRequest,
    settings: Settings = Depends(get_settings),
):
    raw_data = data.model_dump(exclude_none=True)
    try:
        validated = validate_widget_data(raw_data, settings.bot_token)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))

    if "id" not in validated:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing user id")

    try:
        tg_user = TelegramUserObj(validated)
    except (ValueError, TypeError):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid user data")

    is_admin = tg_user.id in settings.admin_ids
    user_repo = UserRepository(_get_db())
    user_doc = await user_repo.upsert_from_telegram(tg_user, is_super_admin=is_admin)
    if not bool(user_doc.get("is_active", True)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is inactive",
        )

    return _issue_auth_response(user_doc, settings)


@router.post("/telegram-bot/start")
async def start_telegram_bot_login(
    settings: Settings = Depends(get_settings),
):
    bot_username = (settings.bot_username or "").strip().lstrip("@").strip()
    if not bot_username:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Telegram bot username is not configured",
        )

    token_repo = AuthTokenRepository(_get_db())
    raw_token = await token_repo.create_telegram_login_token(TELEGRAM_LOGIN_TTL_SECONDS)
    deep_link = f"https://t.me/{bot_username}?start=auth_{raw_token}"
    return {
        "token": raw_token,
        "deep_link": deep_link,
        "expires_in": TELEGRAM_LOGIN_TTL_SECONDS,
    }


@router.post("/telegram-bot/poll")
async def poll_telegram_bot_login(
    req: TelegramBotPollRequest,
    settings: Settings = Depends(get_settings),
):
    db = _get_db()
    token_repo = AuthTokenRepository(db)
    status_name, claimed_doc = await token_repo.poll_and_claim_telegram_login(req.token)
    if status_name in ("pending", "cancelled", "expired") or not claimed_doc:
        return {"status": status_name}

    user_repo = UserRepository(db)
    user_doc = await user_repo.get_by_id(claimed_doc["user_id"])
    if not user_doc or not bool(user_doc.get("is_active", True)):
        raise HTTPException(
            status_code=status.HTTP_401_UNAUTHORIZED,
            detail="User account is inactive",
        )

    return {"status": "confirmed", **_issue_auth_response(user_doc, settings)}


@router.post("/link/telegram-token")
async def create_telegram_link_token(
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    bot_username = (settings.bot_username or "").lstrip("@").strip()
    if not bot_username:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Telegram bot username is not configured",
        )

    token_repo = AuthTokenRepository(_get_db())
    raw_token = await token_repo.create_token(
        user["_id"],
        "telegram_link",
        ttl_seconds=TELEGRAM_LINK_TTL_SECONDS,
    )
    deep_link = f"https://t.me/{bot_username}?start=link_{raw_token}"
    return {"deep_link": deep_link, "expires_in": TELEGRAM_LINK_TTL_SECONDS}


@router.post("/link/telegram-widget")
async def link_telegram_widget(
    data: TelegramWidgetAuthRequest,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    raw_data = data.model_dump(exclude_none=True)
    try:
        validated = validate_widget_data(raw_data, settings.bot_token)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))

    if "id" not in validated:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Missing user id")

    user_repo = UserRepository(_get_db())
    try:
        updated = await user_repo.link_telegram(
            user["_id"],
            telegram_id=int(validated["id"]),
            telegram_username=validated.get("username"),
        )
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    return {"ok": True, "user": serialize_user(updated, settings)}


@router.post("/link/login")
async def link_login_provider(
    req: LinkLoginRequest,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    try:
        UserRepository.validate_username(req.username)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    pw_hash: str | None = None
    if req.password is not None and req.password != "":
        try:
            validate_password_strength(req.password)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
        pw_hash = await asyncio.to_thread(hash_password, req.password)
    elif not user.get("password_hash"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="PASSWORD_REQUIRED",
        )

    user_repo = UserRepository(_get_db())
    try:
        updated = await user_repo.link_login(
            user["_id"],
            username=req.username,
            password_hash=pw_hash,
        )
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    return {"ok": True, "user": serialize_user(updated, settings)}


@router.post("/link/email")
async def link_email_provider(
    req: LinkEmailRequest,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    pw_hash: str | None = None
    if req.password is not None and req.password != "":
        try:
            validate_password_strength(req.password)
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
        pw_hash = await asyncio.to_thread(hash_password, req.password)

    db = _get_db()
    user_repo = UserRepository(db)

    try:
        updated = await user_repo.link_email(user["_id"], email=req.email, password_hash=pw_hash)
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    if not updated.get("email_verified") and updated.get("email"):
        token_repo = AuthTokenRepository(db)
        raw_token = await token_repo.create_token(
            updated["_id"],
            "email_verify",
            ttl_seconds=EMAIL_VERIFY_TTL_SECONDS,
            target_email=updated["email"],
        )
        try:
            await send_verification_email(updated["email"], raw_token)
        except Exception:
            logger.exception(
                "Failed to send verification email after link_email for user_id=%s",
                updated["_id"],
            )

    return {"ok": True, "user": serialize_user(updated, settings)}


@router.post("/change-password")
async def change_password(
    req: ChangePasswordRequest,
    user: dict = Depends(get_current_user),
):
    if not user.get("username") and not user.get("email"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Set a login or email first",
        )

    existing_hash = user.get("password_hash")
    if existing_hash:
        if not req.current_password or not await asyncio.to_thread(
            verify_password, req.current_password, existing_hash
        ):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Current password is incorrect",
            )

    try:
        validate_password_strength(req.new_password)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    new_hash = await asyncio.to_thread(hash_password, req.new_password)
    user_repo = UserRepository(_get_db())
    await user_repo.update_password(user["_id"], new_hash)
    return {"ok": True}


@router.post("/link/google")
async def link_google_provider(
    req: GoogleAuthRequest,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    if not (settings.google_client_id or "").strip():
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="Google OAuth is not configured",
        )

    try:
        google_info = await asyncio.to_thread(
            verify_google_id_token,
            req.id_token,
            settings.google_client_id,
        )
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail=str(exc))

    user_repo = UserRepository(_get_db())
    try:
        updated = await user_repo.link_google(
            user["_id"],
            google_id=google_info["sub"],
            email=google_info["email"],
        )
    except ConflictError as exc:
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    return {"ok": True, "user": serialize_user(updated, settings)}


@router.delete("/link/{provider}")
async def unlink_auth_provider(
    provider: str,
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    if provider not in ("telegram", "google", "email"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported provider; allowed: telegram, google, email",
        )

    user_repo = UserRepository(_get_db())
    try:
        updated = await user_repo.unlink_provider(user["_id"], provider)
    except LastAuthMethodError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc))

    return {"ok": True, "user": serialize_user(updated, settings)}


@router.get("/me")
async def get_me(
    user: dict = Depends(get_current_user),
    settings: Settings = Depends(get_settings),
):
    return serialize_user(user, settings)


@router.get("/config")
async def get_public_config(settings: Settings = Depends(get_settings)):
    return {
        "limits": {
            **limits.model_dump(),
            "max_active_games_per_user": settings.max_active_games_per_user,
        },
        "bot_username": settings.bot_username,
        "webapp_url": settings.webapp_url,
        "google_client_id": settings.google_client_id,
        "providers": {
            "login": True,
            "email": True,
            "google": bool((settings.google_client_id or "").strip()),
            "telegram": bool((settings.bot_username or "").strip()),
        },
    }
