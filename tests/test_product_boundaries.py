"""One identity, independent access and private data for each application."""

from types import SimpleNamespace

import jwt
import pytest
from bson import ObjectId

from app.api.auth import create_access_token, decode_access_token
from app.api.routers.auth import serialize_user
from app.footbolink import supported_live
from app.repositories.auth_tokens import AuthTokenRepository
from app.shared.accounts import account_details
from app.shared.calendars import CalendarScope
from test_users_and_auth_services import make_fake_db

SECRET = "test-only-local-product-session-secret"


def test_account_does_not_grant_football_access_or_export_profiles():
    user = {
        "_id": ObjectId(), "username": "test", "password_hash": "private",
        "telegram_id": 12, "football": {"age_group": "<18"},
        "player_profile": {"primary_position": "GK", "secret": True},
        "coach_profile": {"bio": "Тренер", "secret": True},
        "community": {"alerts": True}, "default_payment_details": {"private": 123},
        "other": {"is_super_admin": True, "bot_started": True, "bio": "private"},
    }
    identity = account_details(user)
    assert identity["id"] == str(user["_id"])
    assert set(identity) == {
        "id", "username", "email", "email_verified", "is_verified", "telegram_id", "telegram_username", "providers",
    }
    football = serialize_user(user, SimpleNamespace(admin_ids=[]))
    assert not football["is_super_admin"] and not football["bot_started"]
    assert football["player_profile"]["primary_position"] == "GK"
    assert not {"other", "community", "football", "password_hash", "default_payment_details"} & football.keys()
    assert "secret" not in str(football)
    user.update(bot_started=True, is_super_admin=True)
    assert identity == account_details(user)


def test_legacy_session_and_other_product_token():
    uid = str(ObjectId())
    token = create_access_token(uid, False, SECRET)
    assert decode_access_token(token, SECRET)["product"] == "footbolink"
    old = jwt.encode({"sub": uid, "is_super_admin": False}, SECRET, algorithm="HS256")
    assert decode_access_token(old, SECRET)["sub"] == uid
    for product in ("other", None, ""):
        foreign = jwt.encode({"sub": uid, "product": product}, SECRET, algorithm="HS256")
        with pytest.raises(jwt.InvalidTokenError):
            decode_access_token(foreign, SECRET)


@pytest.mark.asyncio
async def test_one_time_links_are_scoped_before_the_atomic_claim():
    db = make_fake_db()
    repo = AuthTokenRepository(db)
    uid = ObjectId()
    token = await repo.create_token(uid, "password_reset", 300)
    record = db.auth_tokens.docs[0]
    assert record["product"] == "footbolink"
    record["product"] = "other"
    assert await repo.consume_token(token, "password_reset") is None
    assert record["used_at"] is None
    del record["product"]
    assert (await repo.consume_token(token, "password_reset"))["user_id"] == uid

    login = await repo.create_telegram_login_token()
    record = db.auth_tokens.docs[-1]
    record["product"] = "other"
    assert await repo.begin_telegram_login_confirm(login, 123) is None
    record.update(status="awaiting_confirm", telegram_id=123)
    assert await repo.confirm_telegram_login(record["_id"], 123, uid) is None
    assert await repo.cancel_telegram_login(record["_id"], 123) is None
    record.update(status="confirmed", user_id=uid)
    assert await repo.poll_and_claim_telegram_login(login) == ("expired", None)
    assert record["status"] == "confirmed"


def test_other_calendar_cannot_inherit_legacy_management_and_live_rules():
    assert CalendarScope("other", "football").project({"venue": {}}) is None
    assert supported_live({"schema_version": 1})
    assert not supported_live({"schema_version": 1, "sport_code": "tennis"})


@pytest.mark.asyncio
async def test_optional_workspace_links_are_public_and_never_carry_credentials():
    from app.api.routers.auth import get_public_config
    from app.config.settings import Settings

    settings = Settings(_env_file=None, coach_app_url="https://coach.example/app", venue_app_url="")
    assert (await get_public_config(settings))["workspaces"] == {"coach": "https://coach.example/app"}
    for invalid in ("http://example.org", "https://user:pass@example.org", "https://example.org/?token=x",
                    "https://example.org/#auth", "javascript:invalid"):
        with pytest.raises(ValueError):
            Settings(_env_file=None, venue_app_url=invalid)
