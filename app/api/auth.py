import hashlib
import hmac
import json
import time
import urllib.parse
from datetime import datetime, timedelta, timezone

from bson import ObjectId
from google.auth.transport import requests as google_requests
from google.oauth2 import id_token as google_id_token
import jwt

from app.footbolink import PRODUCT


def validate_init_data(init_data_raw: str, bot_token: str, max_age_seconds: int = 86400) -> dict:
    """
    Validates Telegram WebApp initData string using HMAC-SHA256 according to Telegram specifications:
    secret_key = HMAC_SHA256(b"WebAppData", bot_token)
    hash = HMAC_SHA256(secret_key, data_check_string).hex()
    """
    if not bot_token or not bot_token.strip():
        raise ValueError("Bot token is not configured")

    parsed = urllib.parse.parse_qsl(init_data_raw, keep_blank_values=True)
    data_dict = dict(parsed)

    hash_val = data_dict.pop("hash", None)
    if not hash_val or not isinstance(hash_val, str):
        raise ValueError("Missing hash parameter")

    auth_date = data_dict.get("auth_date")
    if not auth_date:
        raise ValueError("Missing auth_date parameter")

    try:
        auth_timestamp = int(auth_date)
    except (ValueError, TypeError):
        raise ValueError("Invalid auth_date format")

    if time.time() - auth_timestamp > max_age_seconds:
        raise ValueError("Data expired")

    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(data_dict.items()))
    secret_key = hmac.new(b"WebAppData", bot_token.encode("utf-8"), hashlib.sha256).digest()
    expected_hash = hmac.new(secret_key, data_check_string.encode("utf-8"), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(hash_val, expected_hash):
        raise ValueError("Invalid signature")

    result = dict(data_dict)
    if "user" in result:
        try:
            parsed_user = json.loads(result["user"])
        except Exception:
            raise ValueError("Invalid user JSON payload")
        if not isinstance(parsed_user, dict):
            raise ValueError("Invalid user payload")
        result["user"] = parsed_user

    return result


def validate_widget_data(data: dict, bot_token: str, max_age_seconds: int = 86400) -> dict:
    """
    Validates Telegram Login Widget data:
    secret_key = SHA256(bot_token)
    hash = HMAC_SHA256(secret_key, data_check_string).hex()
    """
    if not bot_token or not bot_token.strip():
        raise ValueError("Bot token is not configured")

    if not isinstance(data, dict):
        raise ValueError("Invalid payload")

    data_copy = dict(data)
    hash_val = data_copy.pop("hash", None)
    if not hash_val or not isinstance(hash_val, str):
        raise ValueError("Missing hash parameter")

    auth_date = data_copy.get("auth_date")
    if auth_date is None or auth_date == "":
        raise ValueError("Missing auth_date parameter")

    try:
        auth_timestamp = int(auth_date)
    except (ValueError, TypeError):
        raise ValueError("Invalid auth_date format")

    if time.time() - auth_timestamp > max_age_seconds:
        raise ValueError("Data expired")

    # Data check string is key=value joined by \n sorted alphabetically, non-empty values
    data_check_string = "\n".join(
        f"{k}={v}" for k, v in sorted(data_copy.items()) if v is not None and v != ""
    )
    secret_key = hashlib.sha256(bot_token.encode("utf-8")).digest()
    expected_hash = hmac.new(secret_key, data_check_string.encode("utf-8"), hashlib.sha256).hexdigest()

    if not hmac.compare_digest(hash_val, expected_hash):
        raise ValueError("Invalid signature")

    # Ensure id is integer
    if "id" in data_copy:
        try:
            data_copy["id"] = int(data_copy["id"])
        except (ValueError, TypeError):
            raise ValueError("Invalid user id")

    return data_copy


def create_access_token(
    user_id: ObjectId | str,
    is_super_admin: bool,
    secret: str,
    expires_days: int = 30,
) -> str:
    """Create a canonical HS256 JWT keyed by user_id."""
    expire = datetime.now(timezone.utc) + timedelta(days=expires_days)
    to_encode = {
        "sub": str(user_id),
        "product": PRODUCT,
        "is_super_admin": bool(is_super_admin),
        "exp": expire,
    }
    return jwt.encode(to_encode, secret, algorithm="HS256")


def decode_access_token(token: str, secret: str) -> dict:
    payload = jwt.decode(token, secret, algorithms=["HS256"])
    # Only pre-separation Footbolink sessions may omit the product claim.
    if payload.get("product", PRODUCT) != PRODUCT:
        raise jwt.InvalidTokenError("Token belongs to another product")
    return payload


def verify_google_id_token(id_token_str: str, client_id: str) -> dict:
    """Verify a Google ID token via google-auth and require email_verified is True."""
    clean_client_id = (client_id or "").strip()
    if not clean_client_id:
        raise ValueError("Google OAuth is not configured")
    clean_token = (id_token_str or "").strip()
    if not clean_token:
        raise ValueError("Missing Google ID token")

    try:
        idinfo = google_id_token.verify_oauth2_token(
            clean_token,
            google_requests.Request(),
            clean_client_id,
        )
    except Exception as exc:
        raise ValueError("Invalid Google ID token") from exc

    if not isinstance(idinfo, dict):
        raise ValueError("Invalid Google token payload")

    if idinfo.get("email_verified") is not True:
        raise ValueError("Google account email is not verified")

    sub = str(idinfo.get("sub") or "").strip()
    email = str(idinfo.get("email") or "").strip().lower()
    if not sub or not email:
        raise ValueError("Incomplete Google token payload")

    return {
        "sub": sub,
        "email": email,
        "email_verified": True,
        "name": str(idinfo.get("name") or "").strip(),
        "picture": idinfo.get("picture"),
    }
