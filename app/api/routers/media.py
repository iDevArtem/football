from typing import Literal

from fastapi import APIRouter, Depends, HTTPException, Query, Request, Response, status

from app.api.dependencies import get_current_user
from app.config.limits import limits
from app.db import mongo as _mongo_mod
from app.db.mongo import get_db as _orig_get_db
from app.repositories.media import MediaRepository
from app.services.game_photo import inline_photo

router = APIRouter(tags=["media"])

MAX_MEDIA_BYTES = limits.max_media_bytes

get_db = _orig_get_db


def _get_db():
    if get_db is not _orig_get_db:
        return get_db()
    return _mongo_mod.get_db()


def detect_image_content_type(data: bytes) -> str | None:
    """Detect PNG, JPEG, or WebP from exact binary magic bytes."""
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


@router.post("/upload", status_code=status.HTTP_201_CREATED)
async def upload_media(
    request: Request,
    scope: Literal["avatar", "club_logo", "venue"] = Query(default="avatar"),
    user: dict = Depends(get_current_user),
):
    """Upload a raw PNG, JPEG, or WebP image to MongoDB."""
    data = await request.body()
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Empty request body",
        )
    if len(data) > MAX_MEDIA_BYTES:
        raise HTTPException(
            status_code=status.HTTP_413_REQUEST_ENTITY_TOO_LARGE,
            detail=f"Media exceeds {MAX_MEDIA_BYTES // 1024} KB limit",
        )

    content_type = detect_image_content_type(data)
    if content_type is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unsupported image format. Allowed: PNG, JPEG, WebP",
        )

    db = _get_db()
    doc = await MediaRepository(db).create_media(
        owner_user_id=user["_id"],
        scope=scope,
        content_type=content_type,
        data=data,
    )
    media_id = str(doc["_id"])
    return {
        "id": media_id,
        "url": f"/media/{media_id}",
        "content_type": content_type,
        "size": doc["size"],
    }


@router.get("/game/{token}.jpg")
async def get_game_photo(token: str):
    image = await inline_photo(_get_db(), token)
    if image is None:
        raise HTTPException(status_code=404, detail="Image not found")
    return Response(image, media_type="image/jpeg", headers={
        "Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff",
    })


@router.get("/{media_id}")
async def get_media(media_id: str):
    """Serve stored binary media with immutable caching and nosniff headers."""
    db = _get_db()
    doc = await MediaRepository(db).get_by_id(media_id)
    if doc is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Media not found",
        )
    return Response(
        content=bytes(doc["data"]),
        media_type=doc["content_type"],
        headers={
            "Cache-Control": "public, max-age=31536000, immutable",
            "X-Content-Type-Options": "nosniff",
        },
    )
