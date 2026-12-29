"""Private football profiles and post-match ballots."""

from time import time_ns
from typing import Annotated

from bson import ObjectId
from fastapi import APIRouter, Depends, HTTPException, Response
from pymongo.errors import DuplicateKeyError

from app.api.dependencies import get_current_user
from app.api.sync import refresh_inline_rosters
from app.db import mongo
from app.footbolink import SPORT
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.participants import ParticipantRepository
from app.services.community import adult
from app.services.football import (
    WINDOW_MS,
    Ballot,
    Preferences,
    meeting,
    sections,
    winners,
)
from app.services.game_access import can_access_game
from app.services.privacy import can_view_user_profile, serialize_roster_for_viewer


def private(response: Response):
    response.headers["Cache-Control"] = "private, no-store"


router = APIRouter(tags=["football"], dependencies=[Depends(private)])
Account = Annotated[dict, Depends(get_current_user)]
FINAL = {
    "live.state": "final",
    "live.schema_version": 1,
    "live.sport_code": {"$in": [SPORT, None]},
    "live.result.withdrawn": {"$ne": True},
    "live.result.at": {"$exists": True},
    "status": {"$in": ["finished", "closed", "payment_collection"]},
}


def now_ms():
    return time_ns() // 1_000_000


async def clubs_for(db, uid):
    ids = await ClubMembershipRepository(db).list_active_club_ids_for_user(uid)
    clubs = await ClubRepository(db).list_by_ids(list(ids), active_only=True) if ids else []
    return [{"id": str(c["_id"]), "name": c["name"]} for c in clubs]


async def history(db, uid, clubs):
    player_ids = {
        p["game_id"]: str(p["_id"])
        async for p in db.participants.find({"user_id": uid, "type": "player"}, {"game_id": 1})
    }
    if not player_ids:
        return []
    query = {**FINAL, "_id": {"$in": list(player_ids)}}
    if clubs is not None:
        if not clubs:
            return []
        query.update(is_public=True, club_id={"$in": [ObjectId(cid) for cid in clubs]})
    fields = {
        k: 1
        for k in (
            "title",
            "start_at",
            "is_public",
            "club_id",
            "live.result.at",
            "live.result.revision",
            "live.session_id",
            "live.state",
            "live.matches.id",
            "live.matches.pair",
            "live.matches.score",
            "live.matches.lineups",
            "live.matches.substitutions",
            "live.matches.minutes_ms",
            "live.goals.match_id",
            "live.goals.team_id",
            "live.goals.scorer_id",
            "live.goals.assist_id",
            "live.goals.void",
            "live.played",
        )
    }
    games = [g async for g in db.games.find(query, fields).sort([("start_at", -1), ("_id", -1)])]
    now = now_ms()
    closed_ids = [g["_id"] for g in games if g["live"]["result"]["at"] + WINDOW_MS <= now]
    votes = (
        {v["_id"]: v async for v in db.football_votes.find({"_id": {"$in": closed_ids}})}
        if closed_ids
        else {}
    )
    rows = []
    for game in games:
        pid = player_ids[game["_id"]]
        row = meeting(game, pid, votes.get(game["_id"], {}), now)
        if row:
            rows.append(row)
    return rows


@router.get("/me")
async def own_profile(user: Account):
    db = mongo.get_db()
    uid = user["_id"]
    doc = await db.users.find_one({"_id": uid}, {"football": 1})
    preferences = Preferences.model_validate((doc or {}).get("football", {}))
    clubs = await clubs_for(db, uid)
    active = {c["id"] for c in clubs}
    preferences.visibility = {
        k: sorted(active.intersection(ids)) for k, ids in preferences.visibility.items()
    }
    return {
        "settings": preferences.model_dump(),
        "clubs": clubs,
        **sections(await history(db, uid, None), {}, True),
    }


@router.put("/me")
async def save_profile(body: Preferences, user: Account):
    db = mongo.get_db()
    uid = user["_id"]
    active = {c["id"] for c in await clubs_for(db, uid)}
    if any(not set(ids) <= active for ids in body.visibility.values()):
        raise HTTPException(403, "Обновите список клубов")
    body.visibility = {k: sorted(set(ids)) for k, ids in body.visibility.items()}
    body.formats = sorted(set(body.formats))
    if body.inline_visibility != "hidden" and not adult({"football": body.model_dump()}):
        raise HTTPException(422, "Для показа имени в кличах выберите возрастную группу от 18 лет")
    previous = await db.users.find_one_and_update(
        {"_id": uid}, {"$set": {"football": body.model_dump()}}, projection={"football.inline_visibility": 1}
    )
    if ((previous or {}).get("football") or {}).get("inline_visibility", "hidden") != body.inline_visibility:
        await refresh_inline_rosters(db, uid)
    return body.model_dump()


@router.get("/{user_id}")
async def shared_profile(user_id: str, user: Account):
    db = mongo.get_db()
    if not ObjectId.is_valid(user_id):
        raise HTTPException(404, "Профиль недоступен")
    uid = ObjectId(user_id)
    if uid == user["_id"]:
        return await own_profile(user)
    allowed, shared = await can_view_user_profile(db, user, uid)
    if not allowed:
        raise HTTPException(403, "Профиль недоступен")
    doc = await db.users.find_one({"_id": uid, "is_active": {"$ne": False}}, {"football": 1})
    if not doc:
        raise HTTPException(404, "Профиль недоступен")
    profile = Preferences.model_validate(doc.get("football", {}))
    active = {str(cid) for cid in shared}
    access = {k: active.intersection(ids) for k, ids in profile.visibility.items()}
    visible = set().union(*(ids for k, ids in access.items() if k != "profile"))
    result = sections(await history(db, uid, visible) if visible else [], access, False)
    if access.get("profile"):
        result["profile"] = profile.model_dump(include={"formats", "level", "self_scores"})
    return result


async def electorate(db, game_id, user):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(404, "Игра недоступна")
    game = await db.games.find_one(
        {"_id": ObjectId(game_id), **FINAL},
        {
            "live.played": 1,
            "live.result.at": 1,
            "live.session_id": 1,
            "title": 1,
            "is_public": 1,
            "club_id": 1,
            "created_by": 1,
            "co_organizers": 1,
            "messages.chat_id": 1,
            "chat_id": 1,
        },
    )
    if not game:
        raise HTTPException(404, "Нет подтверждённого результата")
    people = await ParticipantRepository(db).list_by_game(game["_id"])
    played = set(game["live"]["played"])
    eligible = {
        str(p["_id"]): p["user_id"]
        for p in people
        if p.get("type") == "player" and p.get("user_id") and str(p["_id"]) in played
    }
    if (
        user["_id"] not in eligible.values()
        or not (await can_access_game(db, game, user, participants=people))[0]
    ):
        raise HTTPException(403, "Голосование доступно только сыгравшим участникам")
    return game, people, eligible


@router.get("/games/{game_id}/votes")
async def get_votes(game_id: str, user: Account):
    db = mongo.get_db()
    game, people, eligible = await electorate(db, game_id, user)
    live = game["live"]
    masked = await serialize_roster_for_viewer(db, people, user)
    targets = [
        {
            "id": p["id"],
            "name": p["display_name"],
            "position": p["position"],
            "self": eligible[p["id"]] == user["_id"],
        }
        for p in masked
        if p["id"] in eligible
    ]
    until = live["result"]["at"] + WINDOW_MS
    now = now_ms()
    votes = await db.football_votes.find_one({"_id": game["_id"], "session_id": live["session_id"]}) or {}
    result = {
        "title": game["title"],
        "session_id": live["session_id"],
        "players": targets,
        "deadline": until,
        "server_now": now,
        "closed": now >= until,
    }
    if now < until:
        actor = str(user["_id"])
        result["my_mvp"] = votes.get("mvp", {}).get(actor)
        result["rated"] = [pid for pid, grades in votes.get("grades", {}).items() if actor in grades]
    else:
        result["winners"] = winners(votes)
    return result


@router.post("/games/{game_id}/votes")
async def cast(game_id: str, body: Ballot, user: Account):
    db = mongo.get_db()
    game, _, eligible = await electorate(db, game_id, user)
    live = game["live"]
    target = body.target_id
    actor = str(user["_id"])
    if target not in eligible or eligible[target] == user["_id"]:
        raise HTTPException(422, "Выберите другого сыгравшего участника с аккаунтом")
    deadline = live["result"]["at"] + WINDOW_MS
    if live["session_id"] != body.session_id or now_ms() >= deadline:
        raise HTTPException(409, "Голосование завершено или встреча изменилась")
    key = {"_id": game["_id"], "session_id": live["session_id"]}
    try:
        await db.football_votes.update_one(
            {"_id": game["_id"]}, {"$setOnInsert": {"session_id": body.session_id}}, upsert=True
        )
    except DuplicateKeyError:
        pass  # The first simultaneous ballot created the document.
    field = f"grades.{target}.{actor}" if body.scores else f"mvp.{actor}"
    value = body.scores.model_dump() if body.scores else target
    saved = await db.football_votes.update_one(
        {**key, field: {"$exists": False}, "$expr": {"$lt": [{"$toLong": "$$NOW"}, deadline]}},
        {"$set": {field: value}},
    )
    if not saved.matched_count and not await db.football_votes.find_one({**key, field: value}, {"_id": 1}):
        raise HTTPException(409, "Голос уже учтён или время вышло")
    return {"accepted": True}
