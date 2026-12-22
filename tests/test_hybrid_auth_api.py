from datetime import datetime, timezone
import hashlib
import hmac
import json
import time
import urllib.parse
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from bson import ObjectId
from fastapi import Depends, FastAPI
from fastapi.testclient import TestClient
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.api.auth import (
    create_access_token,
    decode_access_token,
    verify_google_id_token,
)
from app.api.dependencies import (
    get_current_user,
    get_optional_user,
    require_admin,
    require_game_manager,
    require_game_owner,
    require_verified_user,
)
from app.config.settings import Settings
from app.main import app


BOT_TOKEN = "123456789:ABCdefGHIjklMNOpqrSTUvwxYZ"
JWT_SECRET = "test-jwt-secret-key-at-least-32-chars-long"
GOOGLE_CLIENT_ID = "test-google-client-id.apps.googleusercontent.com"


class InMemoryCollection:
    """Minimal async MongoDB collection double supporting filters, updates, and unique indexes."""

    def __init__(self, unique_fields: tuple[str, ...] = ()):
        self.docs: list[dict] = []
        self.unique_fields = unique_fields

    def _matches(self, doc: dict, flt: dict) -> bool:
        for key, val in flt.items():
            if key == "$or":
                if not any(self._matches(doc, sub) for sub in val):
                    return False
                continue
            doc_val = doc.get(key)
            if isinstance(val, dict):
                if "$in" in val and doc_val not in val["$in"]:
                    return False
                if "$gt" in val:
                    if doc_val is None:
                        return False
                    cmp_left = doc_val
                    cmp_right = val["$gt"]
                    if isinstance(cmp_left, datetime) and isinstance(cmp_right, datetime):
                        if (cmp_left.tzinfo is None) != (cmp_right.tzinfo is None):
                            if cmp_left.tzinfo is None:
                                cmp_left = cmp_left.replace(tzinfo=timezone.utc)
                            if cmp_right.tzinfo is None:
                                cmp_right = cmp_right.replace(tzinfo=timezone.utc)
                    if not (cmp_left > cmp_right):
                        return False
                if "$ne" in val and doc_val == val["$ne"]:
                    return False
                if "$type" in val:
                    expected_type = val["$type"]
                    if expected_type == "string" and not isinstance(doc_val, str):
                        return False
                    if expected_type == "number" and (
                        not isinstance(doc_val, (int, float)) or isinstance(doc_val, bool)
                    ):
                        return False
            elif doc_val != val:
                return False
        return True

    def _check_unique(self, candidate: dict, exclude_id: ObjectId | None = None) -> None:
        for field in self.unique_fields:
            val = candidate.get(field)
            if val is None:
                continue
            for existing in self.docs:
                if exclude_id is not None and existing.get("_id") == exclude_id:
                    continue
                if existing.get(field) == val:
                    raise DuplicateKeyError(
                        f"E11000 duplicate key error index: {field}_1 dup key: {{ {field}: {val!r} }}"
                    )

    async def insert_one(self, doc: dict):
        stored = dict(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._check_unique(stored)
        self.docs.append(stored)
        doc["_id"] = stored["_id"]
        return SimpleNamespace(inserted_id=stored["_id"])

    async def find_one(self, flt: dict):
        for doc in self.docs:
            if self._matches(doc, flt):
                return dict(doc)
        return None

    def find(self, flt: dict):
        matched = [dict(doc) for doc in self.docs if self._matches(doc, flt)]

        class _Cursor:
            def __init__(self, items):
                self._items = items
                self._idx = 0

            def __aiter__(self):
                return self

            async def __anext__(self):
                if self._idx >= len(self._items):
                    raise StopAsyncIteration
                item = self._items[self._idx]
                self._idx += 1
                return item

        return _Cursor(matched)

    async def update_one(self, flt: dict, update: dict, upsert: bool = False):
        target = None
        for doc in self.docs:
            if self._matches(doc, flt):
                target = doc
                break
        if target is None:
            if not upsert:
                return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=None)
            new_doc = {"_id": ObjectId()}
            for k, v in flt.items():
                if not isinstance(v, dict):
                    new_doc[k] = v
            new_doc.update(update.get("$setOnInsert", {}))
            new_doc.update(update.get("$set", {}))
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=new_doc["_id"])

        candidate = dict(target)
        candidate.update(update.get("$set", {}))
        self._check_unique(candidate, exclude_id=target["_id"])
        target.update(update.get("$set", {}))
        return SimpleNamespace(matched_count=1, modified_count=1, upserted_id=None)

    async def find_one_and_update(
        self,
        flt: dict,
        update: dict,
        upsert: bool = False,
        return_document=ReturnDocument.BEFORE,
    ):
        target = None
        for doc in self.docs:
            if self._matches(doc, flt):
                target = doc
                break
        if target is None:
            if not upsert:
                return None
            new_doc = {"_id": ObjectId()}
            for k, v in flt.items():
                if not isinstance(v, dict):
                    new_doc[k] = v
            new_doc.update(update.get("$setOnInsert", {}))
            new_doc.update(update.get("$set", {}))
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return dict(new_doc) if return_document == ReturnDocument.AFTER else None

        before = dict(target)
        candidate = dict(target)
        candidate.update(update.get("$set", {}))
        self._check_unique(candidate, exclude_id=target["_id"])
        target.update(update.get("$set", {}))
        return dict(target) if return_document == ReturnDocument.AFTER else before


def make_fake_db():
    return SimpleNamespace(
        users=InMemoryCollection(unique_fields=("username", "email", "google_id", "telegram_id")),
        auth_tokens=InMemoryCollection(unique_fields=("token_hash",)),
        games=InMemoryCollection(),
    )


def make_test_settings(**overrides) -> Settings:
    defaults = {
        "bot_token": BOT_TOKEN,
        "bot_username": "mini_football_robot",
        "webapp_url": "https://football.idev.wtf",
        "jwt_secret": JWT_SECRET,
        "google_client_id": GOOGLE_CLIENT_ID,
        "admin_telegram_ids": "999",
        "allow_insecure_defaults": True,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def create_valid_init_data(user_dict: dict, bot_token: str = BOT_TOKEN, auth_date: int | None = None) -> str:
    if auth_date is None:
        auth_date = int(time.time())
    data = {
        "auth_date": str(auth_date),
        "query_id": "AAHdF6IQAAAAAN0XohDhrOrc",
        "user": json.dumps(user_dict, separators=(",", ":")),
    }
    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(data.items()))
    secret_key = hmac.new(b"WebAppData", bot_token.encode(), hashlib.sha256).digest()
    hash_val = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()
    data["hash"] = hash_val
    return urllib.parse.urlencode(data)


def create_valid_widget_data(user_dict: dict, bot_token: str = BOT_TOKEN, auth_date: int | None = None) -> dict:
    if auth_date is None:
        auth_date = int(time.time())
    data = {
        "id": str(user_dict["id"]),
        "first_name": user_dict.get("first_name", ""),
        "username": user_dict.get("username", ""),
        "auth_date": str(auth_date),
    }
    if user_dict.get("last_name"):
        data["last_name"] = user_dict["last_name"]
    data_check_string = "\n".join(f"{k}={v}" for k, v in sorted(data.items()) if v)
    secret_key = hashlib.sha256(bot_token.encode()).digest()
    hash_val = hmac.new(secret_key, data_check_string.encode(), hashlib.sha256).hexdigest()
    data["hash"] = hash_val
    return data


@pytest.fixture
def auth_env():
    from app.api.routers import auth as auth_router_mod
    from app.config.settings import get_settings

    fake_db = make_fake_db()
    test_settings = make_test_settings()
    sent_verify: list[tuple[str, str]] = []
    sent_reset: list[tuple[str, str]] = []

    async def fake_send_verify(to_email: str, raw_token: str) -> bool:
        sent_verify.append((to_email, raw_token))
        return True

    async def fake_send_reset(to_email: str, raw_token: str) -> None:
        sent_reset.append((to_email, raw_token))

    # Clear cooldown states if present
    cooldowns = getattr(auth_router_mod, "_RESEND_VERIFICATION_COOLDOWNS", None)
    if isinstance(cooldowns, dict):
        cooldowns.clear()
    reset_cooldowns = getattr(auth_router_mod, "_FORGOT_PASSWORD_COOLDOWNS", None)
    if isinstance(reset_cooldowns, dict):
        reset_cooldowns.clear()

    app.dependency_overrides[get_settings] = lambda: test_settings
    with (
        patch("app.db.mongo.get_db", return_value=fake_db),
        patch("app.api.dependencies.get_db", return_value=fake_db),
        patch("app.api.routers.auth.get_db", return_value=fake_db),
        patch("app.api.routers.auth.send_verification_email", side_effect=fake_send_verify),
        patch("app.api.routers.auth.send_password_reset_email", side_effect=fake_send_reset),
    ):
        client = TestClient(app)
        yield SimpleNamespace(
            client=client,
            db=fake_db,
            settings=test_settings,
            sent_verify=sent_verify,
            sent_reset=sent_reset,
        )

    app.dependency_overrides.clear()
    if isinstance(cooldowns, dict):
        cooldowns.clear()
    if isinstance(reset_cooldowns, dict):
        reset_cooldowns.clear()


def test_register_verify_login_and_unverified_gate(auth_env):
    client = auth_env.client

    # Register by login with mixed case and trailing space
    res = client.post(
        "/auth/register",
        json={
            "username": "  Alex_Striker ",
            "password": "Password123!",
            "display_name": "Alex Striker",
        },
    )
    assert res.status_code == 200, res.text
    body = res.json()
    assert "access_token" in body
    assert body["token_type"] == "bearer"
    user = body["user"]
    assert ObjectId.is_valid(user["id"])
    assert user["username"] == "alex_striker"
    assert user["email"] is None
    assert user["email_verified"] is False
    assert user["is_verified"] is False
    assert user["display_name"] == "Alex Striker"
    assert "password_hash" not in user
    assert user["providers"] == {
        "login": True,
        "password": True,
        "email": False,
        "google": False,
        "telegram": False,
    }
    assert user["is_super_admin"] is False
    assert user["role"] == "player"

    payload = decode_access_token(body["access_token"], JWT_SECRET)
    assert payload["sub"] == user["id"]
    assert payload["is_super_admin"] is False
    assert len(auth_env.sent_verify) == 0

    # Duplicate username (lowercase) returns 409
    dup = client.post(
        "/auth/register",
        json={
            "username": "alex_striker",
            "password": "AnotherPassword123!",
            "display_name": "Duplicate User",
        },
    )
    assert dup.status_code == 409

    # GET /auth/me works and never leaks password_hash
    headers = {"Authorization": f"Bearer {body['access_token']}"}
    me = client.get("/auth/me", headers=headers)
    assert me.status_code == 200
    me_body = me.json()
    assert me_body["id"] == user["id"]
    assert me_body["username"] == "alex_striker"
    assert me_body["email_verified"] is False
    assert me_body["is_verified"] is False
    assert "password_hash" not in me_body
    assert me_body["providers"] == {
        "login": True,
        "password": True,
        "email": False,
        "google": False,
        "telegram": False,
    }

    # Login-only user is blocked by require_verified_user (403 CONTACT_VERIFICATION_REQUIRED)
    gate_app = FastAPI()

    @gate_app.get("/verified-only")
    async def _verified_only(u: dict = Depends(require_verified_user)):
        return {"ok": True, "id": u["id"]}

    from app.config.settings import get_settings

    gate_app.dependency_overrides[get_settings] = lambda: auth_env.settings
    gate_client = TestClient(gate_app)
    blocked_login_only = gate_client.get("/verified-only", headers=headers)
    assert blocked_login_only.status_code == 403
    assert blocked_login_only.json()["detail"] == "CONTACT_VERIFICATION_REQUIRED"

    # Link unverified email -> blocked with 403 EMAIL_NOT_VERIFIED
    link_res = client.post(
        "/auth/link/email",
        json={"email": "Mixed@Case.com ", "password": "Password123!"},
        headers=headers,
    )
    assert link_res.status_code == 200
    assert link_res.json()["verification_sent"] is True
    assert len(auth_env.sent_verify) == 1
    assert auth_env.sent_verify[0][0] == "mixed@case.com"
    verify_token = auth_env.sent_verify[0][1]

    blocked = gate_client.get("/verified-only", headers=headers)
    assert blocked.status_code == 403
    assert blocked.json()["detail"] == "EMAIL_NOT_VERIFIED"

    # Resend verification succeeds once, then 429 during 60s cooldown
    resend_1 = client.post("/auth/resend-verification", headers=headers)
    assert resend_1.status_code == 200
    assert len(auth_env.sent_verify) == 2

    resend_2 = client.post("/auth/resend-verification", headers=headers)
    assert resend_2.status_code == 429

    # Verify email using token
    verify_res = client.post("/auth/verify-email", json={"token": verify_token})
    assert verify_res.status_code == 200
    assert verify_res.json()["user"]["email_verified"] is True
    assert verify_res.json()["user"]["is_verified"] is True

    # Reusing verification token fails
    verify_again = client.post("/auth/verify-email", json={"token": verify_token})
    assert verify_again.status_code == 400

    # Now require_verified_user allows access
    allowed = gate_client.get("/verified-only", headers=headers)
    assert allowed.status_code == 200
    assert allowed.json()["id"] == user["id"]

    # Login with wrong password -> 401
    bad_login = client.post(
        "/auth/login",
        json={"identifier": "alex_striker", "password": "WrongPassword!"},
    )
    assert bad_login.status_code == 401

    # Login with username (case-insensitive) -> 200
    ok_login_user = client.post(
        "/auth/login",
        json={"identifier": "ALEX_STRIKER ", "password": "Password123!"},
    )
    assert ok_login_user.status_code == 200
    assert ok_login_user.json()["user"]["username"] == "alex_striker"

    # Login with email alias -> 200 + JWT with sub = str(user_id)
    ok_login = client.post(
        "/auth/login",
        json={"email": "MIXED@CASE.COM ", "password": "Password123!"},
    )
    assert ok_login.status_code == 200
    login_body = ok_login.json()
    login_payload = decode_access_token(login_body["access_token"], JWT_SECRET)
    assert login_payload["sub"] == user["id"]
    assert login_body["user"]["email_verified"] is True
    assert "password_hash" not in login_body["user"]


def test_register_by_login_defaults_display_name_and_rejects_at_sign(auth_env):
    client = auth_env.client

    res = client.post(
        "/auth/register",
        json={"username": "  Alex_99 ", "password": "Password123!"},
    )
    assert res.status_code == 200, res.text
    user = res.json()["user"]
    assert user["username"] == "alex_99"
    assert user["display_name"] == "Alex_99"
    assert user["first_name"] == "Alex_99"

    bad = client.post(
        "/auth/register",
        json={"username": "bad@name", "password": "Password123!"},
    )
    assert bad.status_code in (400, 422)

    # Legacy email-only user (without username) can still log in via identifier or email
    from app.services.passwords import hash_password

    auth_env.db.users.docs.append(
        {
            "_id": ObjectId(),
            "username": None,
            "email": "legacy@example.com",
            "email_verified": True,
            "password_hash": hash_password("LegacyPass123!"),
            "google_id": None,
            "telegram_id": None,
            "telegram_username": None,
            "bot_started": False,
            "notify_dm_games": True,
            "display_name": "Legacy",
            "first_name": "Legacy",
            "last_name": None,
            "is_super_admin": False,
            "is_active": True,
        }
    )
    legacy_id = client.post(
        "/auth/login",
        json={"identifier": "Legacy@Example.com", "password": "LegacyPass123!"},
    )
    assert legacy_id.status_code == 200
    assert legacy_id.json()["user"]["email"] == "legacy@example.com"


def test_forgot_and_reset_password(auth_env):
    client = auth_env.client

    reg = client.post(
        "/auth/register",
        json={
            "username": "keeper_user",
            "password": "OldPassword123",
            "display_name": "Keeper",
        },
    )
    assert reg.status_code == 200
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
    link_res = client.post(
        "/auth/link/email",
        json={"email": "keeper@example.com", "password": "OldPassword123"},
        headers=headers,
    )
    assert link_res.status_code == 200

    # Forgot password returns 200 for non-existing email without sending email
    non_exist = client.post("/auth/forgot-password", json={"email": "nobody@example.com"})
    assert non_exist.status_code == 200
    assert len(auth_env.sent_reset) == 0

    # Forgot password returns 200 for existing email and sends reset token
    exist = client.post("/auth/forgot-password", json={"email": "Keeper@Example.com "})
    assert exist.status_code == 200
    assert len(auth_env.sent_reset) == 1
    assert auth_env.sent_reset[0][0] == "keeper@example.com"
    reset_token = auth_env.sent_reset[0][1]

    # Weak password fails 400 and does NOT consume the token
    weak_reset = client.post(
        "/auth/reset-password",
        json={"token": reset_token, "new_password": "short"},
    )
    assert weak_reset.status_code == 400

    # Valid reset updates password hash
    ok_reset = client.post(
        "/auth/reset-password",
        json={"token": reset_token, "new_password": "NewStrongPassword456"},
    )
    assert ok_reset.status_code == 200

    # Token is single-use
    reuse_reset = client.post(
        "/auth/reset-password",
        json={"token": reset_token, "new_password": "AnotherPassword789"},
    )
    assert reuse_reset.status_code == 400

    # Old password fails, new password logs in
    old_login = client.post(
        "/auth/login",
        json={"email": "keeper@example.com", "password": "OldPassword123"},
    )
    assert old_login.status_code == 401

    new_login = client.post(
        "/auth/login",
        json={"email": "keeper@example.com", "password": "NewStrongPassword456"},
    )
    assert new_login.status_code == 200
    assert new_login.json()["user"]["email"] == "keeper@example.com"


def test_google_login_new_verified_merge_and_unverified_409(auth_env):
    client = auth_env.client

    # 1. Brand new Google user created with email_verified=True
    with patch(
        "app.api.routers.auth.verify_google_id_token",
        return_value={
            "sub": "google-sub-1",
            "email": "newgoogle@example.com",
            "email_verified": True,
            "name": "Google New",
            "picture": "https://img.example.com/1.png",
        },
    ):
        res_new = client.post("/auth/google", json={"id_token": "tok-new"})
    assert res_new.status_code == 200, res_new.text
    new_body = res_new.json()
    assert new_body["user"]["email"] == "newgoogle@example.com"
    assert new_body["user"]["email_verified"] is True
    assert new_body["user"]["avatar_url"] == "https://img.example.com/1.png"
    assert new_body["user"]["providers"] == {
        "login": False,
        "password": False,
        "email": True,
        "google": True,
        "telegram": False,
    }
    assert decode_access_token(new_body["access_token"], JWT_SECRET)["sub"] == new_body["user"]["id"]

    # 2. Existing verified email user merges google_id seamlessly
    reg_verified = client.post(
        "/auth/register",
        json={
            "username": "verified_u",
            "password": "Password123!",
            "display_name": "Verified User",
        },
    )
    assert reg_verified.status_code == 200
    verified_uid = reg_verified.json()["user"]["id"]
    verified_headers = {"Authorization": f"Bearer {reg_verified.json()['access_token']}"}
    assert (
        client.post(
            "/auth/link/email",
            json={"email": "verified@example.com", "password": "Password123!"},
            headers=verified_headers,
        ).status_code
        == 200
    )
    verify_tok = auth_env.sent_verify[-1][1]
    assert client.post("/auth/verify-email", json={"token": verify_tok}).status_code == 200

    with patch(
        "app.api.routers.auth.verify_google_id_token",
        return_value={
            "sub": "google-sub-2",
            "email": "verified@example.com",
            "email_verified": True,
            "name": "Verified Google",
            "picture": None,
        },
    ):
        res_merge = client.post("/auth/google", json={"id_token": "tok-merge"})
    assert res_merge.status_code == 200, res_merge.text
    merged_user = res_merge.json()["user"]
    assert merged_user["id"] == verified_uid
    assert merged_user["providers"] == {
        "login": True,
        "password": True,
        "email": True,
        "google": True,
        "telegram": False,
    }

    # 3. Existing unverified email user gets 409 Conflict (account takeover guard)
    reg_unverified = client.post(
        "/auth/register",
        json={
            "username": "unverified_u",
            "password": "Password123!",
            "display_name": "Unverified User",
        },
    )
    assert reg_unverified.status_code == 200
    unverified_headers = {"Authorization": f"Bearer {reg_unverified.json()['access_token']}"}
    assert (
        client.post(
            "/auth/link/email",
            json={"email": "unverified@example.com", "password": "Password123!"},
            headers=unverified_headers,
        ).status_code
        == 200
    )

    with patch(
        "app.api.routers.auth.verify_google_id_token",
        return_value={
            "sub": "google-sub-3",
            "email": "unverified@example.com",
            "email_verified": True,
            "name": "Attacker",
            "picture": None,
        },
    ):
        res_conflict = client.post("/auth/google", json={"id_token": "tok-conflict"})
    assert res_conflict.status_code == 409

    # 4. Invalid / unverified Google ID token rejected with 401
    with patch(
        "app.api.routers.auth.verify_google_id_token",
        side_effect=ValueError("Google account email is not verified"),
    ):
        res_bad_google = client.post("/auth/google", json={"id_token": "tok-unverified"})
    assert res_bad_google.status_code == 401


def test_tma_and_widget_return_canonical_user_id_jwt(auth_env):
    client = auth_env.client

    # TMA login for regular user
    init_data = create_valid_init_data({"id": 1001, "first_name": "Leo", "last_name": "Messi", "username": "messi"})
    res_tma = client.post("/auth/tma", json={"init_data": init_data})
    assert res_tma.status_code == 200, res_tma.text
    tma_body = res_tma.json()
    tma_uid = tma_body["user"]["id"]
    assert len(tma_uid) == 24 and ObjectId.is_valid(tma_uid)
    assert tma_body["user"]["telegram_id"] == 1001
    assert tma_body["user"]["telegram_username"] == "messi"
    assert tma_body["user"]["is_super_admin"] is False
    assert tma_body["user"]["role"] == "player"
    assert tma_body["user"]["providers"] == {
        "login": False,
        "password": False,
        "email": False,
        "google": False,
        "telegram": True,
    }

    tma_payload = decode_access_token(tma_body["access_token"], JWT_SECRET)
    assert tma_payload["sub"] == tma_uid
    assert tma_payload["is_super_admin"] is False

    # Widget login for super admin (999 in admin_telegram_ids)
    widget_data = create_valid_widget_data({"id": 999, "first_name": "Admin", "username": "boss"})
    res_widget = client.post("/auth/widget", json=widget_data)
    assert res_widget.status_code == 200, res_widget.text
    widget_body = res_widget.json()
    widget_uid = widget_body["user"]["id"]
    assert len(widget_uid) == 24 and ObjectId.is_valid(widget_uid)
    assert widget_body["user"]["telegram_id"] == 999
    assert widget_body["user"]["is_super_admin"] is True
    assert widget_body["user"]["role"] == "admin"

    widget_payload = decode_access_token(widget_body["access_token"], JWT_SECRET)
    assert widget_payload["sub"] == widget_uid
    assert widget_payload["is_super_admin"] is True

    # GET /auth/me resolves canonical user from JWT
    me = client.get("/auth/me", headers={"Authorization": f"Bearer {widget_body['access_token']}"})
    assert me.status_code == 200
    assert me.json()["id"] == widget_uid
    assert me.json()["is_super_admin"] is True


def test_account_linking_telegram_token_google_email_and_conflicts(auth_env):
    client = auth_env.client

    # User A registers via Google only
    with patch(
        "app.api.routers.auth.verify_google_id_token",
        return_value={
            "sub": "google-user-a",
            "email": "usera@example.com",
            "email_verified": True,
            "name": "User A",
            "picture": None,
        },
    ):
        res_a = client.post("/auth/google", json={"id_token": "tok-a"})
    assert res_a.status_code == 200
    headers_a = {"Authorization": f"Bearer {res_a.json()['access_token']}"}

    # User B registers via Login + links email
    res_b = client.post(
        "/auth/register",
        json={"username": "user_b_login", "password": "Password123!", "display_name": "User B"},
    )
    assert res_b.status_code == 200
    headers_b = {"Authorization": f"Bearer {res_b.json()['access_token']}"}
    assert (
        client.post(
            "/auth/link/email",
            json={"email": "userb@example.com", "password": "Password123!"},
            headers=headers_b,
        ).status_code
        == 200
    )

    # POST /auth/link/telegram-token returns deep_link starting with https://t.me/<bot>?start=link_
    link_tg_tok = client.post("/auth/link/telegram-token", headers=headers_a)
    assert link_tg_tok.status_code == 200, link_tg_tok.text
    link_body = link_tg_tok.json()
    assert link_body["deep_link"].startswith("https://t.me/mini_football_robot?start=link_")
    assert link_body["expires_in"] == 900

    # DELETE /auth/link/google returns 400 if it is the sole login method
    unlink_sole = client.delete("/auth/link/google", headers=headers_a)
    assert unlink_sole.status_code == 400

    # Unsupported provider returns 400
    unlink_invalid = client.delete("/auth/link/github", headers=headers_a)
    assert unlink_invalid.status_code == 400

    # POST /auth/link/google on User B with User A's google_id returns 409
    with patch(
        "app.api.routers.auth.verify_google_id_token",
        return_value={
            "sub": "google-user-a",
            "email": "usera@example.com",
            "email_verified": True,
            "name": "User A",
            "picture": None,
        },
    ):
        link_conflict = client.post("/auth/link/google", json={"id_token": "tok-a"}, headers=headers_b)
    assert link_conflict.status_code == 409

    # Link Telegram via widget to User A
    widget_a = create_valid_widget_data({"id": 5555, "first_name": "UserA", "username": "usera_tg"})
    link_widget = client.post("/auth/link/telegram-widget", json=widget_a, headers=headers_a)
    assert link_widget.status_code == 200, link_widget.text
    assert link_widget.json()["user"]["telegram_id"] == 5555
    assert link_widget.json()["user"]["providers"] == {
        "login": False,
        "password": False,
        "email": True,
        "google": True,
        "telegram": True,
    }

    # Linking same Telegram widget to User B returns 409
    link_widget_conflict = client.post("/auth/link/telegram-widget", json=widget_a, headers=headers_b)
    assert link_widget_conflict.status_code == 409

    # Now User A has Google + Telegram, so unlinking Google succeeds
    unlink_ok = client.delete("/auth/link/google", headers=headers_a)
    assert unlink_ok.status_code == 200
    assert unlink_ok.json()["user"]["providers"] == {
        "login": False,
        "password": False,
        "email": True,
        "google": False,
        "telegram": True,
    }

    # Link email+password to User A (now Telegram-only with existing email)
    link_email = client.post(
        "/auth/link/email",
        json={"email": "newa@example.com", "password": "Password123!"},
        headers=headers_a,
    )
    assert link_email.status_code == 200, link_email.text
    assert link_email.json()["user"]["email"] == "newa@example.com"
    assert link_email.json()["user"]["providers"]["email"] is True

    # Link email with User B's email returns 409
    link_email_conflict = client.post(
        "/auth/link/email",
        json={"email": "userb@example.com", "password": "Password123!"},
        headers=headers_a,
    )
    assert link_email_conflict.status_code == 409


def test_auth_config_returns_google_and_bot_settings(auth_env):
    client = auth_env.client
    res = client.get("/auth/config")
    assert res.status_code == 200
    data = res.json()
    assert data["bot_username"] == "mini_football_robot"
    assert data["webapp_url"] == "https://football.idev.wtf"
    assert data["google_client_id"] == GOOGLE_CLIENT_ID
    assert data["providers"] == {"login": True, "email": True, "google": True, "telegram": True}


def test_verify_google_id_token_helper():
    with patch(
        "app.api.auth.google_id_token.verify_oauth2_token",
        return_value={
            "sub": "g-123",
            "email": "Player@Gmail.com",
            "email_verified": True,
            "name": "Player One",
            "picture": "https://img/p.png",
        },
    ):
        info = verify_google_id_token("raw-tok", GOOGLE_CLIENT_ID)
    assert info == {
        "sub": "g-123",
        "email": "player@gmail.com",
        "email_verified": True,
        "name": "Player One",
        "picture": "https://img/p.png",
    }

    # Rejects when email_verified is not True
    with patch(
        "app.api.auth.google_id_token.verify_oauth2_token",
        return_value={
            "sub": "g-123",
            "email": "player@gmail.com",
            "email_verified": False,
            "name": "Player One",
        },
    ):
        with pytest.raises(ValueError, match="verified"):
            verify_google_id_token("raw-tok", GOOGLE_CLIENT_ID)


def test_dependencies_jwt_and_game_manager_compat(auth_env):
    # Test create_access_token signature & payload
    oid = ObjectId()
    tok = create_access_token(oid, True, JWT_SECRET, expires_days=7)
    decoded = decode_access_token(tok, JWT_SECRET)
    assert decoded["sub"] == str(oid)
    assert decoded["is_super_admin"] is True
    assert "exp" in decoded

    # Rejects non-ObjectId sub and inactive users
    bad_sub_tok = create_access_token("not-an-objectid", False, JWT_SECRET)
    res_bad = auth_env.client.get("/auth/me", headers={"Authorization": f"Bearer {bad_sub_tok}"})
    assert res_bad.status_code == 401

    # Register user then deactivate them -> 401
    reg = auth_env.client.post(
        "/auth/register",
        json={"username": "deact_user", "password": "Password123!", "display_name": "Deact"},
    )
    assert reg.status_code == 200
    deact_uid = ObjectId(reg.json()["user"]["id"])
    for doc in auth_env.db.users.docs:
        if doc["_id"] == deact_uid:
            doc["is_active"] = False
    res_inactive = auth_env.client.get(
        "/auth/me",
        headers={"Authorization": f"Bearer {reg.json()['access_token']}"},
    )
    assert res_inactive.status_code == 401

    # Mini app to test get_optional_user, require_admin, require_game_manager, require_game_owner
    dep_app = FastAPI()

    @dep_app.get("/opt")
    async def _opt(u: dict | None = Depends(get_optional_user)):
        return {"user_id": u["id"] if u else None}

    @dep_app.get("/adm")
    async def _adm(u: dict = Depends(require_admin)):
        return {"id": u["id"]}

    @dep_app.get("/mgr/{game_id}")
    async def _mgr(auth: tuple[dict, dict] = Depends(require_game_manager)):
        u, g = auth
        return {"uid": u["id"], "gid": str(g["_id"])}

    @dep_app.get("/own/{game_id}")
    async def _own(auth: tuple[dict, dict] = Depends(require_game_owner)):
        u, g = auth
        return {"uid": u["id"], "gid": str(g["_id"])}

    @dep_app.get("/verified")
    async def _verified(u: dict = Depends(require_verified_user)):
        return {"id": u["id"]}

    from app.config.settings import get_settings

    dep_app.dependency_overrides[get_settings] = lambda: auth_env.settings
    dep_client = TestClient(dep_app)

    # Guest on get_optional_user -> None
    assert dep_client.get("/opt").json() == {"user_id": None}

    # Regular player via TMA (no email, has telegram_id -> passes require_verified_user)
    init_p = create_valid_init_data({"id": 2002, "first_name": "Player"})
    p_res = auth_env.client.post("/auth/tma", json={"init_data": init_p})
    p_tok = p_res.json()["access_token"]
    p_uid = p_res.json()["user"]["id"]
    p_headers = {"Authorization": f"Bearer {p_tok}"}

    assert dep_client.get("/opt", headers=p_headers).json() == {"user_id": p_uid}
    assert dep_client.get("/adm", headers=p_headers).status_code == 403
    assert dep_client.get("/verified", headers=p_headers).status_code == 200

    # Linking unverified email to a Telegram user still passes require_verified_user
    link_e = auth_env.client.post(
        "/auth/link/email",
        json={"email": "tgplayer@example.com", "password": "Password123!"},
        headers=p_headers,
    )
    assert link_e.status_code == 200
    assert link_e.json()["user"]["email_verified"] is False
    assert dep_client.get("/verified", headers=p_headers).status_code == 200

    # Admin via TMA (999)
    init_a = create_valid_init_data({"id": 999, "first_name": "Boss"})
    a_res = auth_env.client.post("/auth/tma", json={"init_data": init_a})
    a_headers = {"Authorization": f"Bearer {a_res.json()['access_token']}"}
    assert dep_client.get("/adm", headers=a_headers).status_code == 200

    # Game owned by player (telegram_id legacy OR ObjectId canonical)
    game_oid = ObjectId()
    auth_env.db.games.docs.append({"_id": game_oid, "created_by": ObjectId(p_uid), "co_organizers": []})
    with patch("app.api.dependencies.GameRepository") as mock_game_repo_cls:
        mock_game_repo_cls.return_value.get_by_id = AsyncMock(
            return_value={"_id": game_oid, "created_by": ObjectId(p_uid), "co_organizers": []}
        )
        assert dep_client.get(f"/mgr/{game_oid}", headers=p_headers).status_code == 200
        assert dep_client.get(f"/own/{game_oid}", headers=p_headers).status_code == 200
        assert dep_client.get(f"/mgr/{game_oid}", headers=a_headers).status_code == 200


def test_smtp_failure_handled_gracefully_on_register_link_email_and_forgot_password(auth_env):
    client = auth_env.client

    with (
        patch(
            "app.api.routers.auth.send_verification_email",
            side_effect=RuntimeError("SMTP unavailable"),
        ),
        patch(
            "app.api.routers.auth.send_password_reset_email",
            side_effect=RuntimeError("SMTP unavailable"),
        ),
    ):
        # Register and link email still succeed when SMTP fails
        reg = client.post(
            "/auth/register",
            json={
                "username": "smtpfail_user",
                "password": "Password123!",
                "display_name": "SMTP Test",
            },
        )
        assert reg.status_code == 200, reg.text
        assert "access_token" in reg.json()
        smtp_headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}
        link_smtp = client.post(
            "/auth/link/email",
            json={"email": "smtpfail@example.com", "password": "Password123!"},
            headers=smtp_headers,
        )
        assert link_smtp.status_code == 200, link_smtp.text
        assert link_smtp.json()["user"]["email"] == "smtpfail@example.com"
        assert link_smtp.json()["user"]["email_verified"] is False
        assert link_smtp.json()["verification_sent"] is False
        retry = client.post("/auth/resend-verification", headers=smtp_headers)
        assert retry.status_code == 503
        assert "SMTP" not in retry.text
        with patch("app.api.routers.auth.send_verification_email", return_value=True):
            assert client.post("/auth/resend-verification", headers=smtp_headers).status_code == 200

        # Forgot password still returns 200 {"ok": True} even when SMTP fails
        forgot = client.post(
            "/auth/forgot-password",
            json={"email": "smtpfail@example.com"},
        )
        assert forgot.status_code == 200, forgot.text
        assert forgot.json() == {"ok": True}

        # Link email on a Telegram user still succeeds when SMTP fails
        init_tg = create_valid_init_data({"id": 7777, "first_name": "TgUser"})
        tg_res = client.post("/auth/tma", json={"init_data": init_tg})
        assert tg_res.status_code == 200
        tg_headers = {"Authorization": f"Bearer {tg_res.json()['access_token']}"}

        link_res = client.post(
            "/auth/link/email",
            json={"email": "tgsmtpfail@example.com", "password": "Password123!"},
            headers=tg_headers,
        )
        assert link_res.status_code == 200, link_res.text
        assert link_res.json()["ok"] is True
        assert link_res.json()["user"]["email"] == "tgsmtpfail@example.com"


def test_get_optional_user_propagates_db_errors_but_ignores_jwt_errors(auth_env):
    from app.config.settings import get_settings

    dep_app = FastAPI()

    @dep_app.get("/opt")
    async def _opt(u: dict | None = Depends(get_optional_user)):
        return {"user_id": u["id"] if u else None}

    dep_app.dependency_overrides[get_settings] = lambda: auth_env.settings
    dep_client = TestClient(dep_app, raise_server_exceptions=True)

    # Malformed JWT returns None gracefully
    bad_res = dep_client.get("/opt", headers={"Authorization": "Bearer not-a-jwt"})
    assert bad_res.status_code == 200
    assert bad_res.json() == {"user_id": None}

    # Valid JWT with DB error propagates the exception instead of swallowing it
    valid_tok = create_access_token(ObjectId(), False, JWT_SECRET)
    with patch(
        "app.api.dependencies.UserRepository.get_by_id",
        new=AsyncMock(side_effect=RuntimeError("MongoDB connection failed")),
    ):
        with pytest.raises(RuntimeError, match="MongoDB connection failed"):
            dep_client.get("/opt", headers={"Authorization": f"Bearer {valid_tok}"})


def test_forgot_password_dual_channel_shared_token_and_cooldown(auth_env):
    client = auth_env.client
    reg = client.post("/auth/register", json={"username": "Alex_Reset", "password": "Password123!"})
    assert reg.status_code == 200

    auth_env.db.users.docs[0]["email"] = "reset@example.com"
    auth_env.db.users.docs[0]["email_verified"] = True
    auth_env.db.users.docs[0]["telegram_id"] = 555001
    auth_env.db.users.docs[0]["bot_started"] = True

    mock_bot = SimpleNamespace(send_message=AsyncMock())
    with patch("app.api.routers.auth.get_bot", return_value=mock_bot):
        res = client.post("/auth/forgot-password", json={"identifier": "ALEX_RESET"})
        assert res.status_code == 200
        assert res.json() == {"ok": True}

        # Second request within 60s cooldown is silently suppressed
        res2 = client.post("/auth/forgot-password", json={"identifier": "reset@example.com"})
        assert res2.status_code == 200
        assert res2.json() == {"ok": True}

    assert len(auth_env.sent_reset) == 1
    email_addr, raw_token = auth_env.sent_reset[0]
    assert email_addr == "reset@example.com"
    assert mock_bot.send_message.await_count == 1
    call_kwargs = mock_bot.send_message.await_args.kwargs
    assert call_kwargs["chat_id"] == 555001
    assert f"token={raw_token}" in call_kwargs["text"]
    assert call_kwargs["reply_markup"].inline_keyboard[0][0].url.endswith(f"token={raw_token}")

    # Consuming token once works, reusing fails
    reset_ok = client.post(
        "/auth/reset-password",
        json={"token": raw_token, "new_password": "NewPassword123!"},
    )
    assert reset_ok.status_code == 200

    reset_again = client.post(
        "/auth/reset-password",
        json={"token": raw_token, "new_password": "OtherPassword123!"},
    )
    assert reset_again.status_code == 400


def test_forgot_password_telegram_forbidden_still_sends_email_and_no_enumeration(auth_env):
    from aiogram.exceptions import TelegramForbiddenError

    client = auth_env.client
    client.post("/auth/register", json={"username": "NoBotUser", "password": "Password123!"})
    auth_env.db.users.docs[0]["email"] = "nobot@example.com"
    auth_env.db.users.docs[0]["email_verified"] = True
    auth_env.db.users.docs[0]["telegram_id"] = 555002
    auth_env.db.users.docs[0]["bot_started"] = True

    mock_bot = SimpleNamespace(
        send_message=AsyncMock(
            side_effect=TelegramForbiddenError(method=SimpleNamespace(), message="Forbidden: bot was blocked")
        )
    )
    with patch("app.api.routers.auth.get_bot", return_value=mock_bot):
        res = client.post("/auth/forgot-password", json={"identifier": "nobotuser"})
        assert res.status_code == 200
        assert res.json() == {"ok": True}

    assert len(auth_env.sent_reset) == 1
    assert auth_env.db.users.docs[0]["bot_started"] is False

    # Login-only without contacts and unknown user return the same ok=True
    client.post("/auth/register", json={"username": "PureLogin", "password": "Password123!"})
    assert client.post("/auth/forgot-password", json={"identifier": "purelogin"}).json() == {"ok": True}
    assert client.post("/auth/forgot-password", json={"identifier": "nobody_here"}).json() == {"ok": True}

    # Telegram-only user when get_bot() is None does not create unused token or trigger cooldown
    client.post("/auth/register", json={"username": "TgBotDown", "password": "Password123!"})
    auth_env.db.users.docs[-1]["telegram_id"] = 555099
    tokens_before = len(auth_env.db.auth_tokens.docs)
    with patch("app.api.routers.auth.get_bot", return_value=None):
        assert client.post("/auth/forgot-password", json={"identifier": "   ", "email": ""}).json() == {"ok": True}
        assert client.post("/auth/forgot-password", json={"identifier": "tgbotdown"}).json() == {"ok": True}
    assert len(auth_env.db.auth_tokens.docs) == tokens_before

    # Once bot is available, request succeeds immediately (no stale cooldown from bot=None)
    live_bot = SimpleNamespace(send_message=AsyncMock())
    with patch("app.api.routers.auth.get_bot", return_value=live_bot):
        assert client.post("/auth/forgot-password", json={"identifier": "tgbotdown"}).json() == {"ok": True}
    assert live_bot.send_message.await_count == 1

    # Whitespace-only identifier falls back to email on /login
    assert (
        client.post(
            "/auth/login",
            json={"identifier": "   ", "email": "nobot@example.com", "password": "Password123!"},
        ).status_code
        == 200
    )


def test_profile_link_login_email_change_password_and_unlink_email(auth_env):
    client = auth_env.client
    reg = client.post("/auth/register", json={"username": "PlayerOne", "password": "Password123!"})
    headers = {"Authorization": f"Bearer {reg.json()['access_token']}"}

    # Add email without password -> preserves existing password_hash
    link_email = client.post("/auth/link/email", json={"email": "player1@example.com"}, headers=headers)
    assert link_email.status_code == 200, link_email.text
    assert link_email.json()["user"]["email"] == "player1@example.com"
    assert len(auth_env.sent_verify) == 1
    assert client.post("/auth/login", json={"identifier": "playerone", "password": "Password123!"}).status_code == 200

    # Change password with wrong current_password -> 400; with right -> 200
    bad_cp = client.post(
        "/auth/change-password",
        json={"current_password": "WrongPassword", "new_password": "NewPassword456!"},
        headers=headers,
    )
    assert bad_cp.status_code == 400
    ok_cp = client.post(
        "/auth/change-password",
        json={"current_password": "Password123!", "new_password": "NewPassword456!"},
        headers=headers,
    )
    assert ok_cp.status_code == 200
    assert client.post("/auth/login", json={"identifier": "playerone", "password": "NewPassword456!"}).status_code == 200

    # Unlink email keeps login+password working
    unlink_email = client.delete("/auth/link/email", headers=headers)
    assert unlink_email.status_code == 200, unlink_email.text
    assert unlink_email.json()["user"]["email"] is None
    assert client.post("/auth/login", json={"identifier": "playerone", "password": "NewPassword456!"}).status_code == 200

    # TMA user sets username+password via link/login; second call -> 409
    tma_init = create_valid_init_data({"id": 424242, "first_name": "TMA", "username": "tma_u"})
    tma_res = client.post("/auth/tma", json={"init_data": tma_init})
    tma_headers = {"Authorization": f"Bearer {tma_res.json()['access_token']}"}
    assert client.post("/auth/link/login", json={"username": "tma_login"}, headers=tma_headers).status_code == 400
    ok_ll = client.post(
        "/auth/link/login",
        json={"username": "tma_login", "password": "Password789!"},
        headers=tma_headers,
    )
    assert ok_ll.status_code == 200, ok_ll.text
    assert ok_ll.json()["user"]["username"] == "tma_login"
    assert client.post("/auth/link/login", json={"username": "tma_login2"}, headers=tma_headers).status_code == 409

