from types import SimpleNamespace
from unittest.mock import patch

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient

from app.api.auth import create_access_token
from app.api.routers.media import MAX_MEDIA_BYTES, detect_image_content_type
from app.config.settings import get_settings
from app.main import app
from app.repositories.media import MediaRepository
from app.repositories.users import UserRepository
from tests.test_clubs_api import InMemoryCollection, JWT_SECRET, make_test_settings


def make_media_fake_db():
    return SimpleNamespace(
        users=InMemoryCollection(unique_fields=("email", "google_id", "telegram_id")),
        media=InMemoryCollection(),
    )


@pytest.fixture
def media_api_env():
    fake_db = make_media_fake_db()
    test_settings = make_test_settings()
    app.dependency_overrides[get_settings] = lambda: test_settings
    with (
        patch("app.db.mongo.get_db", return_value=fake_db),
        patch("app.api.dependencies.get_db", return_value=fake_db),
    ):
        client = TestClient(app)
        yield client, fake_db, test_settings
    app.dependency_overrides.clear()


def _auth_header(user_doc: dict) -> dict[str, str]:
    token = create_access_token(
        user_doc["_id"],
        bool(user_doc.get("is_super_admin", False)),
        JWT_SECRET,
    )
    return {"Authorization": f"Bearer {token}"}


async def _create_active_user(user_repo: UserRepository, email: str = "media@example.com") -> dict:
    user = await user_repo.create_email_user(
        email=email,
        password_hash="hashed",
        display_name="Media Tester",
    )
    return await user_repo.mark_email_verified(user["_id"])


@pytest.mark.asyncio
async def test_upload_and_fetch_png_jpeg_webp_media(media_api_env):
    client, fake_db, _ = media_api_env
    user = await _create_active_user(UserRepository(fake_db))

    cases = [
        ("avatar", b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDRpng-payload", "image/png"),
        ("club_logo", b"\xff\xd8\xff\xe0\x00\x10JFIF\x00jpeg-payload", "image/jpeg"),
        ("club_logo", b"RIFF\x24\x00\x00\x00WEBP\x56\x50\x38\x20webp-payload", "image/webp"),
    ]

    repo = MediaRepository(fake_db)
    for scope, payload, expected_ct in cases:
        assert detect_image_content_type(payload) == expected_ct
        upload_resp = client.post(
            f"/media/upload?scope={scope}",
            content=payload,
            headers={**_auth_header(user), "Content-Type": "application/octet-stream"},
        )
        assert upload_resp.status_code == 201
        body = upload_resp.json()
        assert ObjectId.is_valid(body["id"])
        assert body["url"] == f"/media/{body['id']}"
        assert body["content_type"] == expected_ct
        assert body["size"] == len(payload)

        stored = await repo.get_by_id(body["id"])
        assert stored is not None
        assert stored["owner_user_id"] == user["_id"]
        assert stored["scope"] == scope
        assert bytes(stored["data"]) == payload

        # Public GET without auth
        get_resp = client.get(body["url"])
        assert get_resp.status_code == 200
        assert get_resp.content == payload
        assert get_resp.headers["content-type"].startswith(expected_ct)
        assert get_resp.headers.get("x-content-type-options") == "nosniff"
        cache_control = get_resp.headers.get("cache-control", "")
        assert "immutable" in cache_control
        assert cache_control == "public, max-age=31536000, immutable"


@pytest.mark.asyncio
async def test_upload_rejects_svg_and_disguised_html(media_api_env):
    client, fake_db, _ = media_api_env
    user = await _create_active_user(UserRepository(fake_db), email="svg@example.com")

    bad_payloads = [
        b"<svg onload=alert(1)></svg>",
        b"<html><body><script>alert(1)</script></body></html>",
        b"RIFF\x00\x00\x00\x00AVI ",
        b"RIFF\x00\x00\x00\x00WEB",
        b"not-an-image",
    ]
    for payload in bad_payloads:
        assert detect_image_content_type(payload) is None
        resp = client.post(
            "/media/upload?scope=avatar",
            content=payload,
            headers={**_auth_header(user), "Content-Type": "image/png"},
        )
        assert resp.status_code == 400

    assert len(fake_db.media.docs) == 0


@pytest.mark.asyncio
async def test_upload_rejects_empty_and_oversized_body(media_api_env):
    client, fake_db, _ = media_api_env
    user = await _create_active_user(UserRepository(fake_db), email="size@example.com")

    empty_resp = client.post(
        "/media/upload?scope=avatar",
        content=b"",
        headers={**_auth_header(user), "Content-Type": "image/png"},
    )
    assert empty_resp.status_code == 400

    png_header = b"\x89PNG\r\n\x1a\n"
    exact_limit = png_header + b"x" * (MAX_MEDIA_BYTES - len(png_header))
    ok_resp = client.post(
        "/media/upload",
        content=exact_limit,
        headers={**_auth_header(user), "Content-Type": "image/png"},
    )
    assert ok_resp.status_code == 201
    assert ok_resp.json()["size"] == MAX_MEDIA_BYTES

    oversized = png_header + b"x" * (MAX_MEDIA_BYTES + 1 - len(png_header))
    too_large_resp = client.post(
        "/media/upload?scope=club_logo",
        content=oversized,
        headers={**_auth_header(user), "Content-Type": "image/png"},
    )
    assert too_large_resp.status_code == 413


@pytest.mark.asyncio
async def test_upload_requires_auth_and_invalid_get_returns_404(media_api_env):
    client, fake_db, _ = media_api_env
    user = await _create_active_user(UserRepository(fake_db), email="auth@example.com")

    png_payload = b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR"
    unauth_resp = client.post(
        "/media/upload?scope=avatar",
        content=png_payload,
        headers={"Content-Type": "image/png"},
    )
    assert unauth_resp.status_code == 401

    invalid_scope_resp = client.post(
        "/media/upload?scope=unknown",
        content=png_payload,
        headers={**_auth_header(user), "Content-Type": "image/png"},
    )
    assert invalid_scope_resp.status_code == 422

    assert client.get("/media/not-an-oid").status_code == 404
    assert client.get(f"/media/{ObjectId()}").status_code == 404


@pytest.mark.asyncio
async def test_media_cannot_be_read_through_another_product(media_api_env):
    client, db, _ = media_api_env
    repo = MediaRepository(db)
    user = await _create_active_user(UserRepository(db))
    item = await repo.create_media(user["_id"], "avatar", "image/png", b"test")
    assert item["product"] == "footbolink"
    url = "/media/" + str(item["_id"])
    db.media.docs[0]["product"] = "other"
    assert client.get(url).status_code == 404
    del db.media.docs[0]["product"]
    assert client.get(url).status_code == 200
