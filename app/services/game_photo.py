"""Group uploads and short-lived URLs for inline Telegram photos."""

import asyncio
import hmac
import logging
from time import time

from bson import ObjectId

from app.config.settings import get_settings
from app.repositories.clubs import ClubRepository
from app.repositories.games import GameRepository
from app.repositories.media import MediaRepository
from app.services.game_registration import join_version
from app.services.lime import counts, render_jpeg

log = logging.getLogger(__name__)
_render_slots = asyncio.Semaphore(3)


async def _render(db, game, confirmed, reserve, *, inline, dark=False):
    club = logo = None
    if game.get("club_id"):
        club = await ClubRepository(db).get_by_id(game["club_id"])
        path = (club or {}).get("logo_url") or ""
        # Only use locally stored club logos. Never fetch arbitrary URLs from club profiles.
        if path.startswith("/media/"):
            media = await MediaRepository(db).get_by_id(path.removeprefix("/media/"))
            if media and media.get("scope") == "club_logo":
                logo = media["data"]
    async with _render_slots:
        return await asyncio.to_thread(
            render_jpeg, game, confirmed, reserve, inline=inline, club=club, logo=logo, dark=dark
        )


async def group_photo(db, game, participants, *, dark=False):
    if not game.get("start_at"):
        return None
    try:
        return await _render(db, game, *counts(participants), inline=False, dark=dark)
    except Exception:
        log.exception("Cannot render group card for %s", game.get("_id"))
        return None


def _signature(secret, key):
    return hmac.digest(secret.encode(), ("footbolink/inline/v1/" + key).encode(), "sha256").hex()


def _revision(game, secret):
    # Bind the snapshot to the terms including the location and visibility.
    snapshot = f"{join_version(game)}:{game['status']}:{bool(game.get('is_public'))}"
    return _signature(secret, "revision/" + snapshot)[:32]


def inline_photo_url(game, participants):
    settings = get_settings()
    if not settings.public_api_url or not settings.has_valid_jwt_secret:
        return None
    confirmed, reserve = counts(participants)
    key = f"{game['_id']}.{confirmed}.{reserve}.{_revision(game, settings.jwt_secret)}.{int(time()) + 3600}"
    signature = _signature(settings.jwt_secret, key)
    return f"{settings.public_api_url.rstrip('/')}/media/game/{key}.{signature}.jpg"


async def inline_photo(db, token):
    settings = get_settings()
    if not settings.public_api_url or not settings.has_valid_jwt_secret or len(token) > 220:
        return None
    key, _, signature = token.rpartition(".")
    if not hmac.compare_digest(signature.encode(), _signature(settings.jwt_secret, key).encode()):
        return None
    game_id, count, bench, revision, expires = key.split(".")
    if not ObjectId.is_valid(game_id) or int(expires) <= time():
        return None
    game = await GameRepository(db).get(game_id)
    if not game or revision != _revision(game, settings.jwt_secret):
        return None
    return await _render(db, game, int(count), int(bench), inline=True)
