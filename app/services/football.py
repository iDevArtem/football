"""Read confirmed football results once per meeting. No incremental counters to undo."""

from collections import Counter, defaultdict
from statistics import mean
from typing import Annotated, Literal

from pydantic import Field

from app.services.live import participants
from app.shared.contracts import Input

WINDOW_MS = 24 * 60 * 60 * 1000
Score = Annotated[int, Field(ge=1, le=10)]
Section = Literal["profile", "stats", "ratings", "achievements", "history"]


AgeGroup = Literal["<18", "18–24", "25–34", "35–44", "45+"]


class Skills(Input):
    PAC: Score
    SHO: Score
    PAS: Score
    DRI: Score
    DEF: Score
    PHY: Score


class Preferences(Input):
    formats: list[Annotated[int, Field(ge=2, le=15)]] = Field(default_factory=list, max_length=14)
    level: Literal["beginner", "amateur", "advanced", "pro"] | None = None
    self_scores: Skills | None = None
    age_group: AgeGroup | None = None
    inline_visibility: Literal["hidden", "name", "profile"] = "hidden"
    height_cm: int | None = Field(default=None, ge=50, le=260)
    weight_kg: int | None = Field(default=None, ge=15, le=350)
    visibility: dict[Section, list[str]] = Field(default_factory=dict)


class Ballot(Input):
    session_id: str = Field(pattern="^[a-f0-9]{32}$")
    target_id: str = Field(pattern="^[a-f0-9]{24}$")
    scores: Skills | None = None


def winners(votes):
    choices = votes.get("mvp", {})
    if len(choices) < 3:
        return []
    counts = Counter(choices.values())
    high = max(counts.values())
    return sorted(pid for pid, count in counts.items() if count == high)


def played_matches(live, pid):
    for match in live["matches"]:
        for index, side in enumerate(match["pair"]):
            if pid not in participants(match, side):
                continue
            scored, against = match["score"][index], match["score"][1 - index]
            goals = [
                g
                for g in live["goals"]
                if g["match_id"] == match["id"] and g["team_id"] == side and not g.get("void")
            ]
            yield {
                "match_id": match["id"],
                "team": side,
                "against_team": match["pair"][1 - index],
                "score": [scored, against],
                "outcome": "won" if scored > against else "lost" if scored < against else "drawn",
                "time_ms": match.get("minutes_ms", {}).get(pid),
                **credits(goals, pid),
            }
            break


def credits(goals, pid):
    # Unknown authorship never implies a missed attempt or a zero for a player.
    result = {}
    for metric, key in (("goals", "scorer_id"), ("assists", "assist_id")):
        recorded = sum(g.get(key) == pid for g in goals)
        result[metric] = recorded or None
    return result


def totals(matches):
    outcomes = Counter(m["outcome"] for m in matches)
    times = [m["time_ms"] for m in matches if m["time_ms"] is not None]
    return {
        "matches": len(matches),
        **{key: outcomes[key] for key in ("won", "drawn", "lost")},
        "time_ms": sum(times) if times else None,
        "timed_matches": len(times),
        **{key: sum(m[key] or 0 for m in matches) or None for key in ("goals", "assists")},
    }


def meeting(game, pid, votes, now):
    live = game["live"]
    result = live.get("result")
    if live["state"] != "final" or not result or result.get("withdrawn") or pid not in live["played"]:
        return None
    matches = list(played_matches(live, pid))
    if not matches:
        return None
    until = result["at"] + WINDOW_MS
    closed = now >= until
    released = votes if closed and votes.get("session_id") == live["session_id"] else {}
    return {
        "club": str(game.get("club_id") or ""),
        "public": game.get("is_public") is True,
        "game_id": str(game["_id"]),
        "title": game["title"],
        "start_at": game["start_at"],
        "revision": result["revision"],
        "confirmed_at": result["at"],
        "vote_until": until,
        "closed": closed,
        "mvp": pid in winners(released) if closed else None,
        "grades": released.get("grades", {}).get(pid, {}),
        "games": matches,
        **totals(matches),
    }


def ratings(rows):
    by_voter = defaultdict(list)
    for row in rows:
        for voter, scores in row["grades"].items():
            by_voter[voter].append(scores)
    # A frequent teammate carries the same weight as any other distinct rater.
    scores = (
        {
            skill: round(mean(mean(s[skill] for s in group) for group in by_voter.values()), 1)
            for skill in Skills.model_fields
        }
        if by_voter
        else None
    )
    return {"raters": len(by_voter), "scores": scores}


def achievements(rows, owner):
    awards = {}
    for n, row in enumerate(reversed(rows), start=1):
        conditions = {
            "debut": n == 1,
            "five": n == 5,
            "win": row["won"],
            "goal": row["goals"],
            "assist": row["assists"],
            "mvp": row["mvp"],
        }
        for code, earned in conditions.items():
            if earned and code not in awards:
                award = {"code": code}
                if owner:
                    award.update({k: row[k] for k in ("game_id", "title", "revision", "start_at")})
                awards[code] = award
    return list(reversed(awards.values()))


def history_entry(row, owner, show_stats):
    # Explicit allowlists prevent adding a new private metric to a shared history by accident.
    entry = {key: row[key] for key in ("game_id", "start_at", "title", "revision")}
    match_fields = ["match_id", "team", "against_team", "score", "outcome"]
    if show_stats:
        match_fields.extend(("goals", "assists", "time_ms"))
        entry.update(
            {
                key: row[key]
                for key in ("won", "drawn", "lost", "matches", "timed_matches", "time_ms", "goals", "assists")
            }
        )
    entry["games"] = [{key: m[key] for key in match_fields} for m in row["games"]]
    if owner:
        entry.update({key: row[key] for key in ("vote_until", "closed", "mvp", "confirmed_at")})
        if row["grades"]:
            entry["feedback"] = ratings([row])
    return entry


def sections(rows, access, owner):
    result = {}
    for section in ("stats", "ratings", "history", "achievements"):
        clubs = access.get(section)
        if not owner and not clubs:
            continue
        visible = rows if owner else [r for r in rows if r["public"] and r["club"] in clubs]
        if section == "ratings":
            result[section] = ratings(visible)
        elif section == "history":
            result[section] = [
                history_entry(row, owner, owner or row["club"] in access.get("stats", set()))
                for row in visible
            ]
        elif section == "stats":
            result[section] = {
                "meetings": len(visible),
                **totals([m for row in visible for m in row["games"]]),
            }
        else:
            result[section] = achievements(visible, owner)
    return result
