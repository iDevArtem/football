"""Footbolink policy. Product identity is fixed by the server, never by request data."""

from app.shared.calendars import CalendarScope

PRODUCT = "footbolink"
SPORT = "football"
CALENDAR = CalendarScope(
    PRODUCT, SPORT, aliases=frozenset({"футбол", "soccer", "мини-футбол", "міні-футбол"}), legacy=True
)


def admin_for(user: dict, admin_ids) -> bool:
    """The historical users.is_super_admin and Telegram list belong to Footbolink only."""
    tg_id = user.get("telegram_id")
    return bool(user.get("is_super_admin") or (
        isinstance(tg_id, int) and not isinstance(tg_id, bool) and tg_id in admin_ids
    ))


def profiles(user: dict, *, owner=False) -> dict:
    """Only these football fields belong in the profile, membership and auth responses."""
    player = user.get("player_profile")
    coach = user.get("coach_profile") if owner or user.get("show_coach", True) else None
    player = player if isinstance(player, dict) else {}
    coach = coach if isinstance(coach, dict) else {}
    return {
        "player_profile": {
            **{k: player[k] for k in ("shirt_number", "flank") if player.get(k) is not None},
            **({"card_club": player["card_club"]} if owner and "card_club" in player else {}),
            "primary_position": player.get("primary_position"),
            "secondary_positions": list(player.get("secondary_positions") or []),
            "preferred_foot": player.get("preferred_foot"),
        },
        "coach_profile": {
            "specialization": coach.get("specialization"),
            "experience_years": coach.get("experience_years"),
            "bio": coach.get("bio"),
        },
    }


def supported_live(live: dict) -> bool:
    return live.get("schema_version") == 1 and live.get("sport_code", SPORT) == SPORT
