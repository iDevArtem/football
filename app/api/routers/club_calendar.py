"""Club squads and recurring calendar. Every published date is a regular Game."""

from datetime import timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, HTTPException
from pydantic import Field

from app.api.routers.community import Session, create_once, dt, millis
from app.api.routers.games import CreateGameRequest
from app.config.settings import get_settings
from app.footbolink import SPORT
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.users import UserRepository
from app.services.club_permissions import can_manage_club_games
from app.services.community import Window, now
from app.shared.contracts import Id, Input, Short, check, digest, oid

router = APIRouter(prefix="/community/clubs/{club_id}", tags=["clubs"])


async def access(ctx, club_id, write=False):
    cid = oid(club_id)
    admin = ctx.account.get("is_super_admin", False)
    member = ctx.members[ctx.uid].get(cid)
    if not member:
        check(admin and await ctx.db.clubs.find_one({"_id": cid, "is_active": True}))
    manage = can_manage_club_games(member, admin)
    check(not write or manage)
    return cid, manage


class Team(Input):
    id: Id | None = None
    version: int = 0
    title: Short
    home: str = Field(default="", max_length=120)
    players: list[Id] = Field(max_length=200)
    coaches: list[Id] = Field(max_length=30)
    archived: bool = False


class Season(Window):
    title: Short


class Series(Input):
    title: Short
    team: Id | None = None
    start: int = Field(gt=0, le=4102444800000)
    weeks: int = Field(ge=1, le=52)
    interval: int = Field(ge=1, le=4)
    capacity: int = Field(ge=2, le=60)
    duration: int = Field(ge=15, le=480)
    rate: int = Field(ge=0, le=100000)
    home: str = Field(default="", max_length=120)
    public: bool = False


def dates(item):
    zone = ZoneInfo(get_settings().default_timezone)
    first = dt(item["start"]).astimezone(zone)
    return [first + timedelta(weeks=item["interval"] * i) for i in range(item["weeks"])]


async def members(ctx, cid):
    rows = await ClubMembershipRepository(ctx.db).list_by_club(cid, status="active")
    return {str(m["user_id"]): m for m in rows}


@router.get("")
async def calendar(club_id: str, ctx: Session):
    cid, manage = await access(ctx, club_id)
    db = ctx.db
    roster = await members(ctx, cid)
    users = await UserRepository(db).list_by_ids([oid(i) for i in roster]) if roster else []
    people = [
        {
            "id": str(u["_id"]),
            "name": u.get("display_name") or u.get("first_name") or "Игрок",
            "coach": "coach" in roster[str(u["_id"])]["roles"],
        }
        for u in users
        if u.get("is_active", True)
    ]
    teams = []
    async for t in db.club_teams.find({"club": cid, "archived": False}):
        team = {k: t[k] for k in ("title", "version", "home")}
        team.update(id=str(t["_id"]), players=[], coaches=[], since={})
        for spell in t["spells"]:
            uid = spell["user"]
            role = spell["role"]
            if (
                spell.get("left")
                or uid not in roster
                or (role == "coaches" and "coach" not in roster[uid]["roles"])
            ):
                continue
            if roster[uid].get("last_exit_at") and roster[uid]["last_exit_at"] >= spell["joined"]:
                continue
            team[role].append(uid)
            team["since"][role + uid] = spell["joined"]
        teams.append(team)
    games = []
    published = set()
    fields = {
        "title": 1,
        "start_at": 1,
        "status": 1,
        "team_id": 1,
        "source_key": 1,
        "live.state": 1,
        "live.matches.score": 1,
        "live.result.withdrawn": 1,
    }
    query = {"club_id": cid, "live.sport_code": {"$in": [SPORT, None]}}
    async for game in db.games.find(query, fields).sort("start_at", 1):
        live = game.get("live", {})
        valid = (
            live.get("state") == "final"
            and not live.get("result", {}).get("withdrawn")
            and game["status"] != "cancelled"
        )
        matches = live.get("matches", []) if valid else []
        published.add(game.get("source_key"))
        games.append(
            {
                "id": str(game["_id"]),
                "team": str(game["team_id"]) if game.get("team_id") else None,
                "title": game["title"],
                "start": int(game["start_at"].timestamp() * 1000),
                "status": game["status"],
                "matches": len(matches),
                "goals": sum(sum(m["score"]) for m in matches),
            }
        )
    seasons = [
        {k: s[k] for k in Season.model_fields}
        async for s in db.club_seasons.find({"club": cid}).sort("start", -1)
    ]
    series = []
    if manage:
        async for item in db.club_series.find({"club": cid, "stopped": False}):
            pending = [d for i, d in enumerate(dates(item)) if d > now() and source(item, i) not in published]
            if pending:
                series.append(
                    {
                        "id": str(item["_id"]),
                        "title": item["title"],
                        "next": pending[0],
                        "remaining": len(pending),
                    }
                )
    return {
        "manage": manage,
        "people": people,
        "teams": teams,
        "games": games,
        "seasons": seasons,
        "series": series,
    }


@router.post("/teams")
async def squad(club_id: str, body: Team, ctx: Session):
    cid, _ = await access(ctx, club_id, True)
    db = ctx.db
    roster = await members(ctx, cid)
    team = (
        await db.club_teams.find_one({"_id": oid(body.id), "club": cid, "archived": False})
        if body.id
        else None
    )
    check(not body.id or team, "Команда недоступна", 404)
    spells = team["spells"] if team else []
    stamp = now()
    for role in ("players", "coaches"):
        desired = set() if body.archived else set(getattr(body, role))
        check(desired <= roster.keys(), "Состав клуба изменился", 409)
        if role == "coaches":
            check(all("coach" in roster[u]["roles"] for u in desired), "Сначала назначьте роль тренера", 409)
        for spell in spells:
            if spell["role"] == role and not spell.get("left"):
                exit_at = roster.get(spell["user"], {}).get("last_exit_at")
                if exit_at and exit_at >= spell["joined"]:
                    spell["left"] = exit_at
                elif spell["user"] in desired:
                    desired.remove(spell["user"])
                else:
                    spell["left"] = stamp
        spells.extend({"user": u, "role": role, "joined": stamp} for u in sorted(desired))
    fields = {"title": body.title, "home": body.home, "archived": body.archived, "spells": spells}
    if team:
        changed = await db.club_teams.update_one(
            {"_id": team["_id"], "version": body.version}, {"$set": fields, "$inc": {"version": 1}}
        )
        check(changed.matched_count, "Команда изменилась. Обновите состав.", 409)
        return {"id": body.id}
    check(not body.archived)
    return {"id": str((await db.club_teams.insert_one({**fields, "club": cid, "version": 1})).inserted_id)}


@router.post("/seasons")
async def season(club_id: str, body: Season, ctx: Session):
    cid, _ = await access(ctx, club_id, True)
    await ctx.db.club_seasons.insert_one({"club": cid, **body.model_dump()})
    return {"saved": True}


def source(item, index):
    return f"series:{item['_id']}:{index}"


async def publish(ctx, cid, item):
    created = []
    for i, start in enumerate(dates(item)):
        key = source(item, i)
        if start <= now() or await ctx.db.games.find_one({"source_key": key}, {"_id": 1}):
            continue
        check(
            await ctx.db.club_series.find_one({"_id": item["_id"], "stopped": False}),
            "Серия остановлена",
            409,
        )
        if item["team"]:
            check(
                await ctx.db.club_teams.find_one({"_id": oid(item["team"]), "club": cid, "archived": False}),
                "Команда в архиве",
                409,
            )
        req = CreateGameRequest(
            title=item["title"],
            start_at=start,
            club_id=str(cid),
            max_players=item["capacity"],
            duration_minutes=item["duration"],
            hourly_rate=item["rate"],
            is_public=item["public"],
            location={"title": item["home"]} if item["home"] else None,
        )
        try:
            game = await create_once(
                ctx.db, ctx.account, key, req, oid(item["team"]) if item["team"] else None
            )
        except HTTPException as exc:
            return {"created": created, "notice": str(exc.detail)}
        created.append(str(game["_id"]))
    return {"created": created}


@router.post("/series")
async def series(club_id: str, body: Series, ctx: Session):
    cid, _ = await access(ctx, club_id, True)
    check(body.start > millis(), "Первая встреча должна быть в будущем", 422)
    item = {"club": cid, **body.model_dump(), "stopped": False}
    if body.team:
        team = await ctx.db.club_teams.find_one({"club": cid, "_id": oid(body.team), "archived": False})
        check(team)
        item["home"] = body.home or team["home"]
    key = oid(digest({"club": str(cid), **body.model_dump()})[:24])
    await ctx.db.club_series.update_one({"_id": key}, {"$setOnInsert": item}, upsert=True)
    item = await ctx.db.club_series.find_one({"_id": key, "club": cid, "stopped": False})
    check(item, "Серия остановлена. Выберите новую дату начала.", 409)
    return {"id": str(item["_id"]), **await publish(ctx, cid, item)}


@router.post("/series/{key}")
async def resume(club_id: str, key: str, ctx: Session):
    cid, _ = await access(ctx, club_id, True)
    item = await ctx.db.club_series.find_one({"club": cid, "_id": oid(key), "stopped": False})
    check(item, "Серия недоступна", 404)
    return await publish(ctx, cid, item)


@router.delete("/series/{key}")
async def stop(club_id: str, key: str, ctx: Session):
    cid, _ = await access(ctx, club_id, True)
    await ctx.db.club_series.update_one({"club": cid, "_id": oid(key)}, {"$set": {"stopped": True}})
    return {"stopped": True}
