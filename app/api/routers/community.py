"""Opt-in discovery, invitations and the city field."""

from datetime import UTC, datetime, timedelta
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Query, Response
from pymongo.errors import DuplicateKeyError

from app.api.dependencies import get_current_user
from app.api.routers.games import create_game_for_user
from app.api.sync import trigger_sync
from app.config.settings import get_settings
from app.db import mongo
from app.repositories.club_memberships import (
    ClubMembershipRepository,
    MembershipExistsError,
)
from app.repositories.participants import ParticipantRepository
from app.services.community import (
    OPEN,
    Audience,
    Card,
    adult,
    game_for,
    matches,
    now,
    permitted,
    rate,
    restricted,
)
from app.services.football import AgeGroup
from app.shared.contracts import Id, Input, check, digest, oid

router = APIRouter(prefix="/community", tags=["community"])


async def context(response: Response, user: Annotated[dict, Depends(get_current_user)]):
    response.headers["Cache-Control"] = "private, no-store"
    ctx = Audience(mongo.get_db())
    ctx.account = user
    ctx.uid = user["_id"]
    await ctx.load([ctx.uid])
    ctx.me = ctx.users[ctx.uid]
    check(ctx.me)
    return ctx


Session = Annotated[Audience, Depends(context)]


def active(ctx):
    check(not restricted(ctx.me), "Доступ к сообществу временно ограничен")
    check(ctx.me.get("community"), "Заполните игровую карточку", 409)


def millis():
    return int(now().timestamp() * 1000)


def dt(value):
    return datetime.fromtimestamp(value / 1000, UTC)


async def create_once(db, account, key, req, team_id=None):
    try:
        game, _, _ = await create_game_for_user(
            db, req, account, get_settings(), source_key=key, team_id=team_id
        )
    except DuplicateKeyError:
        game = await db.games.find_one({"source_key": key})
        if not game:
            raise
    return game


async def terms(ctx, game):
    count = await ParticipantRepository(ctx.db).count_confirmed(game["_id"])
    return game_terms(game, count)


def game_terms(game, count):
    data = {
        "id": str(game["_id"]),
        "title": game["title"],
        "start": int(game["start_at"].timestamp() * 1000),
        "duration": game["duration_minutes"],
        "rate": game["hourly_rate"],
        "price": game.get("price", 0),
        "capacity": game["max_players"],
        "area": (game.get("location") or {}).get("title") or game.get("city"),
        "reserve": count >= game["max_players"],
    }
    data["version"] = digest(data)
    return data


class Confirm(Input):
    version: str = ""
    reserve: bool = False


async def join(ctx, game, body):
    check(game, "Игра недоступна", 409)
    info = await terms(ctx, game)
    check(
        body.version == info["version"] and (not info["reserve"] or body.reserve),
        "Проверьте условия и наличие мест",
        409,
    )
    current = {
        k: game.get(k)
        for k in (
            "price",
            "hourly_rate",
            "start_at",
            "duration_minutes",
            "max_players",
            "location",
            "created_by",
            "club_id",
            "co_organizers",
        )
    }
    person = await ParticipantRepository(ctx.db).join_player(
        game,
        ctx.account,
        keep_active=True,
        expected_terms=current,
        allow_reserve=body.reserve and info["reserve"],
    )
    trigger_sync(str(game["_id"]))
    return {"game": str(game["_id"]), "status": person["status"]}


def managed_games(ctx):
    return {
        "status": {"$in": OPEN},
        "start_at": {"$gt": now()},
        "$or": [
            {"created_by": ctx.uid},
            {"co_organizers": ctx.uid},
            {"club_id": {"$in": [cid for cid in ctx.members[ctx.uid] if ctx.manages(ctx.me, cid)]}},
        ],
    }


@router.get("/me")
async def me(ctx: Session):
    clubs = [
        {"id": str(cid), "name": ctx.clubs[cid]["name"], "manage": ctx.manages(ctx.me, cid)}
        for cid in ctx.members[ctx.uid]
    ]
    fields = {
        "title": 1, "start_at": 1, "duration_minutes": 1, "hourly_rate": 1, "price": 1,
        "max_players": 1, "location.title": 1, "city": 1, "club_id": 1, "is_public": 1,
    }
    games = await ctx.db.games.find(managed_games(ctx), fields).sort("start_at", 1).to_list()
    counts = await ParticipantRepository(ctx.db).confirmed_counts([g["_id"] for g in games])
    return {
        "card": ctx.me.get("community"),
        "looking_for_game": ctx.search_key(ctx.me, ctx.me),
        "city": ctx.account.get("city"),
        "wide": adult(ctx.me),
        "age_missing": not (ctx.me.get("football") or {}).get("age_group"),
        "clubs": clubs,
        "games": [
            {
                **game_terms(game, counts.get(game["_id"], 0)),
                "club": str(game["club_id"]) if game.get("club_id") else None,
                "public": game.get("is_public", False),
            }
            for game in games
        ],
        "limited": restricted(ctx.me),
        "blocked": list(ctx.me.get("block_tokens", {}).values()),
    }


@router.put("/me")
async def save_card(body: Card, ctx: Session):
    if body.scope == "city":
        check(adult(ctx.me), "Доступна видимость в общих клубах")
    await ctx.db.users.update_one({"_id": ctx.uid}, {"$set": {"community": body.model_dump()}})
    return {"saved": True}


class FirstAgeGroup(Input):
    age_group: AgeGroup


class InvitationSetting(Input):
    invites: bool


@router.patch("/me")
async def update_call_settings(body: FirstAgeGroup | InvitationSetting, ctx: Session):
    """Update just the selected field without replacing a card or football preferences."""
    query = {"_id": ctx.uid}
    if isinstance(body, FirstAgeGroup):
        query["football.age_group"] = None
        change = {"football.age_group": body.age_group}
    else:
        active(ctx)
        query["community.alias"] = {"$exists": True}
        change = {"community.invites": body.invites}
    result = await ctx.db.users.update_one(query, {"$set": change})
    check(result.matched_count, "Настройки изменились. Проверьте профиль.", 409)
    return {"saved": True}


@router.get("/players")
async def players(
    ctx: Session,
    city: str = "",
    area: str = "",
    position: str = "",
    level: str = "",
    start: int = 0,
    end: int = 0,
    club: str = "",
    offset: int = 0,
    q: Annotated[str, Query(max_length=64)] = "",
    player_id: Id | None = None,
):
    check(not restricted(ctx.me))
    check((not start and not end) or 0 < start < end, "Проверьте время", 422)
    games = await ctx.db.games.find(managed_games(ctx), {"club_id": 1}).to_list()
    cid = oid(club) if club else None
    result = []
    name = q.strip().casefold()
    query = {"community.scope": {"$in": ["clubs", "city"]}}
    if player_id:
        query["_id"] = oid(player_id)
    cursor = ctx.db.users.find(query, {"_id": 1}).sort("_id", 1)
    while batch := await cursor.to_list(100):
        ids = [u["_id"] for u in batch]
        await ctx.load(ids)
        for uid in ids:
            target = ctx.users[uid]
            if not ctx.listed(ctx.me, target) or (cid and cid not in ctx.shared(ctx.me, target)):
                continue
            if name and name not in target["community"]["alias"].casefold():
                continue
            if not matches(target["community"], city, area, position, level, start, end):
                continue
            if offset > 0:
                offset -= 1
                continue
            result.append(ctx.card(ctx.me, target, games))
            if len(result) == 31:
                return result
    return result


class Contact(Input):
    kind: Literal["game", "club", "friend", "follow"]
    target: Id
    subject: Id | None = None


@router.post("/contacts")
async def contact(body: Contact, ctx: Session):
    active(ctx)
    target = oid(body.target)
    await ctx.load([target])
    social = body.kind in ("friend", "follow")
    check(social == (body.subject is None), "Проверьте цель приглашения", 422)
    pair = [str(ctx.uid), body.target]
    if body.kind == "friend":
        pair.sort()
    key = ":".join([body.kind, *pair, body.subject or ""])
    row = {
        "_id": key,
        "sender": ctx.uid,
        "recipient": target,
        "kind": body.kind,
        "subject": oid(body.subject) if body.subject else None,
        "state": "active" if body.kind == "follow" else "pending",
        "at": now(),
        "expires": now() + timedelta(days=7),
    }
    check(await permitted(ctx, row) is not None)
    await rate(ctx.db, ctx.uid, "invite", 3)
    try:
        await ctx.db.contacts.replace_one(
            {
                "_id": key,
                "$or": [
                    {"state": "closed", "at": {"$lt": now() - timedelta(hours=24)}},
                    {"state": "pending", "expires": {"$lt": now()}},
                ],
            },
            row,
            upsert=True,
        )
    except DuplicateKeyError:
        check(False, "Уже отправлено или действует пауза в 24 часа", 409)
    return {"id": key}


@router.get("/contacts")
async def contacts(ctx: Session):
    rows = (
        await ctx.db.contacts.find(
            {
                "$and": [
                    {"$or": [{"sender": ctx.uid}, {"recipient": ctx.uid}]},
                    {"$or": [{"state": "active"}, {"state": "pending", "expires": {"$gt": now()}}]},
                ]
            }
        )
        .sort("at", -1)
        .to_list()
    )
    await ctx.load([u for r in rows for u in (r["sender"], r["recipient"])])
    result = []
    for row in rows:
        incoming = row["recipient"] == ctx.uid
        other = ctx.users[row["sender"] if incoming else row["recipient"]]
        info = await permitted(ctx, row)
        if info is None:
            continue
        if "game" in info:
            info["game"] = await terms(ctx, info["game"])
        if not incoming and row["kind"] == "club":
            info["club_id"] = str(row["subject"])
        result.append(
            {
                "id": row["_id"],
                "kind": row["kind"],
                "state": row["state"],
                "incoming": incoming,
                "name": ctx.response_name(ctx.me, other),
                "user": str(other["_id"]),
                "expires": row["expires"],
                **info,
            }
        )
    return result


async def accept_club(ctx, row):
    cid = row["subject"]
    repo = ClubMembershipRepository(ctx.db)
    existing = await repo.get(cid, ctx.uid)
    if not existing:
        try:
            await repo.create_membership(
                cid, ctx.uid, ["player"], "active", "invite", invited_by=row["sender"]
            )
            return
        except MembershipExistsError:
            existing = await repo.get(cid, ctx.uid)
    changed = await ctx.db.club_memberships.update_one(
        {"_id": existing["_id"], "status": {"$in": ["left", "pending", "rejected"]}},
        {
            "$set": {
                "status": "active",
                "roles": ["player"],
                "updated_at": now(),
                "joined_via": "invite",
                "invited_by": row["sender"],
            }
        },
    )
    check(changed.matched_count, "Участие изменилось", 409)


class ContactDecision(Confirm):
    # A notification refers to a specific pending invitation, never a later friendship.
    pending_at: int | None = None


@router.post("/contacts/{key}/{action}")
async def respond(key: str, action: Literal["accept", "close"], body: ContactDecision, ctx: Session):
    db = ctx.db
    row = await db.contacts.find_one({"_id": key, "$or": [{"sender": ctx.uid}, {"recipient": ctx.uid}]})
    check(row, "Приглашение недоступно", 404)
    expected = {}
    if body.pending_at is not None:
        check(
            row["state"] == "pending" and int(row["at"].timestamp() * 1000) == body.pending_at,
            "Приглашение изменилось", 409,
        )
        expected = {"state": "pending", "at": row["at"], "expires": {"$gt": now()}}
    if action == "close":
        changed = await db.contacts.update_one(
            {"_id": key, "state": {"$in": ["active", "pending"]}, **expected},
            {"$set": {"state": "closed", "at": now()}},
        )
        if expected:
            check(changed.matched_count, "Приглашение изменилось", 409)
        return {"closed": True}
    active(ctx)
    check(row["recipient"] == ctx.uid and row["state"] == "pending" and row["expires"] > now())
    await ctx.load([row["sender"]])
    check(await permitted(ctx, row) is not None)
    query = {"_id": key, "state": "pending", "expires": {"$gt": now()}, **expected}
    if row["kind"] == "friend":
        check(
            (await db.contacts.update_one(query, {"$set": {"state": "active", "at": now()}})).matched_count,
            "Заявка изменилась",
            409,
        )
        return {"accepted": True}
    check(
        (await db.contacts.update_one(query, {"$set": {"state": "joining"}})).matched_count,
        "Приглашение изменилось",
        409,
    )
    try:
        if row["kind"] == "game":
            result = await join(ctx, await game_for(ctx, ctx.users[row["sender"]], row["subject"]), body)
        else:
            await accept_club(ctx, row)
            result = {"club": str(row["subject"])}
    except Exception:
        await db.contacts.update_one({"_id": key, "state": "joining"}, {"$set": {"state": "pending"}})
        raise
    await db.contacts.update_one({"_id": key, "state": "joining"}, {"$set": {"state": "closed", "at": now()}})
    return result
