import asyncio
import hashlib
import logging
from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from bson import ObjectId
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.config.settings import Settings
from app.repositories.auth_tokens import AuthTokenRepository
from app.repositories.users import ConflictError, LastAuthMethodError, UserRepository
from app.services.email import send_email, send_password_reset_email, send_verification_email
from app.services.passwords import hash_password, validate_password_strength, verify_password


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
                    if doc_val is None or not (doc_val > val["$gt"]):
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
                    raise DuplicateKeyError(f"E11000 duplicate key error index: {field}_1 dup key: {{ {field}: {val!r} }}")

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
    )


def test_password_hash_verify_and_min_length():
    with pytest.raises(ValueError):
        validate_password_strength("short")

    validate_password_strength("StrongPass1")
    hashed = hash_password("StrongPass1")
    assert hashed != "StrongPass1"
    assert verify_password("StrongPass1", hashed) is True
    assert verify_password("WrongPass1", hashed) is False
    assert verify_password("StrongPass1", "not-a-valid-hash") is False


@pytest.mark.asyncio
async def test_email_service_logs_link_in_dev_mode_when_smtp_unset(caplog):
    dev_settings = Settings(
        webapp_url="https://football.idev.wtf/",
        smtp_host="",
        allow_insecure_defaults=True,
    )
    with patch("app.services.email.get_settings", return_value=dev_settings):
        with caplog.at_level(logging.WARNING):
            assert await send_verification_email("player@example.com", "raw-verify-tok") is False
            await send_password_reset_email("player@example.com", "raw-reset-tok")

    assert "https://football.idev.wtf/verify-email?token=raw-verify-tok" in caplog.text
    assert "https://football.idev.wtf/reset-password?token=raw-reset-tok" in caplog.text

    strict_settings = Settings(smtp_host="", allow_insecure_defaults=False)
    with patch("app.services.email.get_settings", return_value=strict_settings):
        with pytest.raises(RuntimeError, match="SMTP is not configured"):
            await send_email("player@example.com", "Subject", "Body")

    smtp_settings = Settings(
        smtp_host="smtp.example.com",
        smtp_port=587,
        smtp_user="mailer",
        smtp_password="secret",
        smtp_from="noreply@example.com",
        smtp_use_tls=True,
    )
    with patch("app.services.email.get_settings", return_value=smtp_settings), patch(
        "app.services.email.aiosmtplib.send", new_callable=AsyncMock
    ) as mock_send:
        assert await send_email("player@example.com", "Hello", "Test body") is True
        mock_send.assert_awaited_once()
        kwargs = mock_send.await_args.kwargs
        assert kwargs["hostname"] == "smtp.example.com"
        assert kwargs["port"] == 587
        assert kwargs["start_tls"] is True
        assert kwargs["use_tls"] is False


@pytest.mark.asyncio
async def test_auth_token_create_and_single_use_consume():
    db = make_fake_db()
    repo = AuthTokenRepository(db)
    uid = ObjectId()

    raw_token = await repo.create_token(
        user_id=uid,
        token_type="email_verify",
        ttl_seconds=3600,
        target_email="User@Example.COM ",
    )
    assert isinstance(raw_token, str) and len(raw_token) >= 32
    assert len(db.auth_tokens.docs) == 1

    stored = db.auth_tokens.docs[0]
    expected_hash = hashlib.sha256(raw_token.encode("utf-8")).hexdigest()
    assert stored["token_hash"] == expected_hash
    assert stored["token_hash"] != raw_token
    assert stored["user_id"] == uid
    assert stored["type"] == "email_verify"
    assert stored["target_email"] == "user@example.com"
    assert stored["used_at"] is None

    # Wrong token_type does not consume
    assert await repo.consume_token(raw_token, "password_reset") is None

    # First valid consume succeeds and sets used_at
    consumed = await repo.consume_token(raw_token, "email_verify")
    assert consumed is not None
    assert consumed["used_at"] is not None
    assert consumed["user_id"] == uid

    # Second consume fails (single-use)
    assert await repo.consume_token(raw_token, "email_verify") is None

    # Expired token fails
    expired_raw = await repo.create_token(uid, "password_reset", ttl_seconds=60)
    db.auth_tokens.docs[-1]["expires_at"] = datetime.now(timezone.utc) - timedelta(seconds=1)
    assert await repo.consume_token(expired_raw, "password_reset") is None


@pytest.mark.asyncio
async def test_user_repo_email_normalization_and_duplicate_conflict():
    db = make_fake_db()
    repo = UserRepository(db)

    assert repo.normalize_email("  User@Example.COM ") == "user@example.com"

    created = await repo.create_email_user("User@Example.COM ", "hashed_pw", "  Ivan Petrov ")
    assert created["email"] == "user@example.com"
    assert created["email_verified"] is False
    assert created["password_hash"] == "hashed_pw"
    assert created["display_name"] == "Ivan Petrov"
    assert created["player_profile"] == {
        "primary_position": None,
        "secondary_positions": [],
        "preferred_foot": None,
    }
    assert created["coach_profile"] == {
        "specialization": None,
        "experience_years": None,
        "bio": None,
    }

    found = await repo.get_by_email("user@example.com")
    assert found is not None and found["_id"] == created["_id"]
    assert await repo.get_by_id(str(created["_id"])) is not None

    with pytest.raises(ConflictError, match="EMAIL_ALREADY_EXISTS") as exc_info:
        await repo.create_email_user("user@example.com", "hashed_pw_2", "Clone")
    assert isinstance(exc_info.value, ValueError)

    # Also verify DuplicateKeyError race on insert_one maps to ConflictError("EMAIL_ALREADY_EXISTS")
    db_race = make_fake_db()
    db_race.users.find_one = AsyncMock(return_value=None)
    db_race.users.insert_one = AsyncMock(side_effect=DuplicateKeyError("dup email"))
    race_repo = UserRepository(db_race)
    with pytest.raises(ConflictError, match="EMAIL_ALREADY_EXISTS"):
        await race_repo.create_email_user("race@example.com", "pw", "Race")


@pytest.mark.asyncio
async def test_user_repo_unlink_last_provider_rejected():
    db = make_fake_db()
    repo = UserRepository(db)

    tg_only = await repo.upsert_from_telegram(
        SimpleNamespace(id=555001, username="tg_only", first_name="Alex", last_name=None),
        mark_bot_started=True,
    )
    with pytest.raises(LastAuthMethodError, match="CANNOT_UNLINK_LAST_PROVIDER") as exc_info:
        await repo.unlink_provider(tg_only["_id"], "telegram")
    assert isinstance(exc_info.value, ValueError)

    # User with both password_hash and telegram_id can unlink telegram
    dual_user = await repo.create_email_user("dual@example.com", "hash123", "Dual User")
    linked = await repo.link_telegram(dual_user["_id"], 555002, "dual_tg", mark_bot_started=True)
    assert linked["telegram_id"] == 555002
    assert linked["bot_started"] is True

    unlinked = await repo.unlink_provider(dual_user["_id"], "telegram")
    assert unlinked["telegram_id"] is None
    assert unlinked["telegram_username"] is None
    assert unlinked["bot_started"] is False
    assert unlinked["password_hash"] == "hash123"


@pytest.mark.asyncio
async def test_user_repo_upsert_from_telegram_preserves_existing_email_and_profile():
    db = make_fake_db()
    repo = UserRepository(db)

    user = await repo.create_email_user("keeper@example.com", "hash_keep", "Custom Display Name")
    await repo.mark_email_verified(user["_id"])
    await repo.update_profile(
        user["_id"],
        {
            "player_profile": {
                "primary_position": "MID",
                "secondary_positions": ["DEF"],
                "preferred_foot": "right",
            },
            "city": "Kyiv",
        },
    )
    await repo.link_telegram(user["_id"], 777001, "old_handle", mark_bot_started=False)

    updated = await repo.upsert_from_telegram(
        SimpleNamespace(id=777001, username="new_handle", first_name="TgFirst", last_name="TgLast"),
        is_super_admin=True,
        mark_bot_started=True,
    )
    assert updated["_id"] == user["_id"]
    assert updated["telegram_username"] == "new_handle"
    assert updated["bot_started"] is True
    assert updated["is_super_admin"] is True
    assert updated["email"] == "keeper@example.com"
    assert updated["email_verified"] is True
    assert updated["display_name"] == "Custom Display Name"
    assert updated["city"] == "Kyiv"
    assert updated["player_profile"] == {
        "primary_position": "MID",
        "secondary_positions": ["DEF"],
        "preferred_foot": "right",
    }

    # Subsequent non-/start interaction must preserve bot_started=True and is_super_admin=True
    later = await repo.upsert_from_telegram(
        SimpleNamespace(id=777001, username="newer_handle", first_name="TgFirst", last_name="TgLast"),
        is_super_admin=False,
        mark_bot_started=False,
    )
    assert later["bot_started"] is True
    assert later["is_super_admin"] is True
    assert later["telegram_username"] == "newer_handle"


@pytest.mark.asyncio
async def test_user_repo_google_linking_and_defaults():
    db = make_fake_db()
    repo = UserRepository(db)

    g_user = await repo.create_google_user("g-123", "GUser@Example.COM", "Google User", "https://pic.test/a.png")
    assert g_user["email"] == "guser@example.com"
    assert g_user["email_verified"] is True
    assert g_user["google_id"] == "g-123"
    assert g_user["avatar_url"] == "https://pic.test/a.png"

    assert (await repo.get_by_google_id("g-123"))["_id"] == g_user["_id"]
    assert len(await repo.list_by_ids([g_user["_id"], ObjectId()])) == 1

    # Link email+password to Google-only user
    await repo.link_email(g_user["_id"], "guser@example.com", "new_hash")
    reloaded = await repo.get_by_id(g_user["_id"])
    assert reloaded["password_hash"] == "new_hash"
    assert reloaded["email_verified"] is True

    # Payment & location defaults keyed by user_id
    assert await repo.get_default_payment_details(g_user["_id"]) == {"card_number": "", "recipient": ""}
    await repo.set_default_payment_details(g_user["_id"], " 4441 0000 ", " Ivan ")
    assert await repo.get_default_payment_details(g_user["_id"]) == {
        "card_number": "4441 0000",
        "recipient": "Ivan",
    }

    assert await repo.get_default_location(g_user["_id"]) is None
    await repo.set_default_location(
        g_user["_id"],
        title=" Arena ",
        address=" Main 1 ",
        latitude=50.45,
        longitude=30.52,
    )
    assert await repo.get_default_location(g_user["_id"]) == {
        "title": "Arena",
        "address": "Main 1",
        "latitude": 50.45,
        "longitude": 30.52,
    }


@pytest.mark.asyncio
async def test_user_repo_unlink_provider_atomic_guard_against_race():
    db = make_fake_db()
    repo = UserRepository(db)

    user = await repo.create_google_user("g-race", "race@example.com", "Race User")
    await repo.link_telegram(user["_id"], 888001, "race_tg")

    # Concurrent unlink of the only two providers: one succeeds, one raises LastAuthMethodError
    results = await asyncio.gather(
        repo.unlink_provider(user["_id"], "telegram"),
        repo.unlink_provider(user["_id"], "google"),
        return_exceptions=True,
    )
    errors = [r for r in results if isinstance(r, LastAuthMethodError)]
    successes = [r for r in results if isinstance(r, dict)]
    assert len(errors) == 1
    assert len(successes) == 1

    reloaded = await repo.get_by_id(user["_id"])
    assert reloaded is not None
    assert (reloaded.get("telegram_id") is not None) ^ bool(reloaded.get("google_id"))

    # Even if get_by_id returns a stale 2-provider snapshot before find_one_and_update,
    # the atomic filter rejects unlinking the remaining provider.
    stale_snapshot = {
        "_id": user["_id"],
        "password_hash": None,
        "google_id": "g-stale",
        "telegram_id": 888001,
    }
    db.users.docs[0]["google_id"] = None
    db.users.docs[0]["telegram_id"] = 888001
    with patch.object(repo, "get_by_id", AsyncMock(side_effect=[stale_snapshot, db.users.docs[0]])):
        with pytest.raises(LastAuthMethodError, match="CANNOT_UNLINK_LAST_PROVIDER"):
            await repo.unlink_provider(user["_id"], "telegram")
    assert db.users.docs[0]["telegram_id"] == 888001


@pytest.mark.asyncio
async def test_username_validation_and_create_login_user():
    db = make_fake_db()
    repo = UserRepository(db)

    created = await repo.create_login_user("  Alex_99  ", "hashed_pw")
    assert created["username"] == "alex_99"
    assert created["display_name"] == "Alex_99"
    assert created["first_name"] == "Alex_99"
    assert created["email"] is None
    assert created["email_verified"] is False
    assert created["password_hash"] == "hashed_pw"

    with pytest.raises(ConflictError, match="USERNAME_ALREADY_EXISTS"):
        await repo.create_login_user("ALEX_99", "hashed_pw_2")

    for bad in ("ab", "a" * 33, "user@mail", "bad..name", "-start", "end.", "кириллица"):
        with pytest.raises(ValueError):
            await repo.create_login_user(bad, "hashed_pw")


@pytest.mark.asyncio
async def test_get_by_identifier_resolves_username_and_email():
    db = make_fake_db()
    repo = UserRepository(db)

    login_u = await repo.create_login_user("Alex_99", "pw1")
    email_u = await repo.create_email_user("legacy@example.com", "pw2", "Legacy")

    assert (await repo.get_by_identifier("  ALEX_99 "))["_id"] == login_u["_id"]
    assert (await repo.get_by_identifier("LEGACY@EXAMPLE.COM"))["_id"] == email_u["_id"]
    assert await repo.get_by_identifier("missing_user") is None


@pytest.mark.asyncio
async def test_link_login_and_link_email_without_password():
    db = make_fake_db()
    repo = UserRepository(db)

    tg_user = await repo.upsert_from_telegram(
        SimpleNamespace(id=777, first_name="Tg", last_name=None, username="tg_u")
    )
    assert tg_user.get("username") is None

    with pytest.raises(ValueError, match="PASSWORD_REQUIRED"):
        await repo.link_login(tg_user["_id"], "tg_login", password_hash=None)

    linked_tg = await repo.link_login(tg_user["_id"], "Tg_Login", password_hash="tg_pw")
    assert linked_tg["username"] == "tg_login"
    assert linked_tg["password_hash"] == "tg_pw"

    with pytest.raises(ConflictError, match="USERNAME_ALREADY_SET"):
        await repo.link_login(tg_user["_id"], "another_login")

    login_user = await repo.create_login_user("solo_player", "orig_hash")
    updated = await repo.link_email(login_user["_id"], "Solo@Example.com", password_hash=None)
    assert updated["email"] == "solo@example.com"
    assert updated["email_verified"] is False
    assert updated["password_hash"] == "orig_hash"


@pytest.mark.asyncio
async def test_unlink_email_variants():
    db = make_fake_db()
    repo = UserRepository(db)

    # 1. login + email -> keeps password_hash
    login_user = await repo.create_login_user("login_keep", "pw_hash")
    await repo.link_email(login_user["_id"], "keep@example.com")
    after_unlink = await repo.unlink_provider(login_user["_id"], "email")
    assert after_unlink["email"] is None
    assert after_unlink["email_verified"] is False
    assert after_unlink["password_hash"] == "pw_hash"

    # 2. telegram + email (without username) -> clears password_hash
    tg_user = await repo.upsert_from_telegram(
        SimpleNamespace(id=888, first_name="Tg2", last_name=None, username=None)
    )
    await repo.link_email(tg_user["_id"], "tg2@example.com", password_hash="pw_tg2")
    after_tg_unlink = await repo.unlink_provider(tg_user["_id"], "email")
    assert after_tg_unlink["email"] is None
    assert after_tg_unlink["password_hash"] is None

    # 3. legacy email-only without username/TG/Google -> LastAuthMethodError
    legacy = await repo.create_email_user("only@example.com", "pw_only", "Only")
    with pytest.raises(LastAuthMethodError):
        await repo.unlink_provider(legacy["_id"], "email")


@pytest.mark.asyncio
async def test_unlink_email_and_link_login_atomic_guards_and_dup_key_classification():
    db = make_fake_db()
    repo = UserRepository(db)

    # Critical #1: stale snapshot had username=None, but DB concurrently gained username -> must NOT wipe password_hash
    user = await repo.create_login_user("race_user", "keep_my_hash")
    await repo.link_email(user["_id"], "race_email@example.com")
    stale_no_username = dict(db.users.docs[0], username=None, telegram_id=12345)
    with patch.object(repo, "get_by_id", AsyncMock(side_effect=[stale_no_username, db.users.docs[0]])):
        unlinked = await repo.unlink_provider(user["_id"], "email")
    assert unlinked["email"] is None
    assert unlinked["password_hash"] == "keep_my_hash"

    # Important #1: concurrent link_login cannot overwrite already-set username even with stale snapshot
    stale_for_link = dict(db.users.docs[0], username=None)
    with patch.object(repo, "get_by_id", AsyncMock(side_effect=[stale_for_link, db.users.docs[0]])):
        with pytest.raises(ConflictError, match="USERNAME_ALREADY_SET"):
            await repo.link_login(user["_id"], "overwritten_login")
    assert db.users.docs[0]["username"] == "race_user"

    # Important #2: DuplicateKeyError on email_1 containing "username" in email value maps to EMAIL_ALREADY_EXISTS
    db_dup = make_fake_db()
    db_dup.users.find_one = AsyncMock(return_value=None)
    db_dup.users.insert_one = AsyncMock(
        side_effect=DuplicateKeyError(
            'E11000 duplicate key error index: email_1 dup key: { email: "my.username@example.com" }'
        )
    )
    dup_repo = UserRepository(db_dup)
    with pytest.raises(ConflictError, match="EMAIL_ALREADY_EXISTS"):
        await dup_repo.create_email_user("my.username@example.com", "pw", "User")

