"""The terms a player accepts from a web or Telegram card."""

from app.config.limits import limits
from app.shared.contracts import digest
from app.utils.dates import format_iso_utc


GATHERING = ("gathering", "gathering_closed")
REGISTRATION_CLOSED = ("registration_closed", "gathering_closed")
REGISTRATION_OPEN = ["gathering", "registration_open", "friends_allowed", "full"]
CONFIRMED_STATUSES = ["registration_open", "friends_allowed", "full", "registration_closed"]


def minimum_players(kind):
    return 1 if kind in ("training", "practice") else limits.min_players


def join_terms(game):
    terms = {k: game.get(k) for k in (
        "kind", "program", "flexible_capacity", "title", "city", "start_at", "duration_minutes", "location", "price", "hourly_rate",
        "max_players", "teams_count", "players_per_team",
    )}
    for field in ("price_pending", "fixed_fee", "reserve_limit"):
        if field in game:
            terms[field] = game[field]
    # Preserve versions on existing invitations without additional conditions.
    if game.get("status") in GATHERING:
        terms["status"] = game["status"]
    for key in ("coach", "target_players", "payment_timing"):
        if game.get(key) and (key != "payment_timing" or game[key] != "after"):
            terms[key] = game[key]
    return terms


def join_version(game):
    # A change in occupancy alone is handled by the separate reserve confirmation.
    return digest({**join_terms(game), "start_at": format_iso_utc(game.get("start_at"))})
