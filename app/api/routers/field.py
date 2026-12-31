"""City field: show the game's recruitment settings and each player's current search."""
from typing import Literal
from uuid import uuid4

from bson import ObjectId
from fastapi import APIRouter
from pydantic import Field, field_validator

from app.api.dependencies import require_verified_user
from app.api.routers.community import Session, active, millis
from app.footbolink import CALENDAR
from app.repositories.venues import VenueRepository
from app.services.booking import get_space
from app.services.community import OPEN, Level, Position, Window, adult, game_for, matches, now, paired, rate, restricted
from app.services.field import active_search, entries, has_open_places, public_suggestions, schedule, visible_entry
from app.shared.contracts import Id, Input, Short, check, oid, safe_text

router = APIRouter(prefix="/community", tags=["community"])


class Pitch(Input):
    venue: Id
    space: Id


class LookingForGame(Window):
    intent: Literal["play", "team", "practice"]
    city: Short
    area: Short
    description: str = Field(min_length=2, max_length=280)
    position: Position | None = None
    level: Level | None = None
    places: int = Field(ge=1, le=60)
    price: int = Field(ge=0, le=100000)
    payer: Literal["player", "organizer"] = "player"
    club: Id | None = None
    pitch: Pitch | None = None
    expires: int
    _safe = field_validator("description", "city", "area")(safe_text)


class Recruitment(Input):
    area: str = Field(default="", max_length=64)
    description: str = Field(default="", max_length=280)
    position: Position | None = None
    level: Level | None = None
    _safe = field_validator("description", "area")(safe_text)


async def audience(ctx, club, expires, end):
    if club:
        check(club in ctx.members[ctx.uid])
    else:
        check(adult(ctx.me), "Для публикации в городе укажите возрастную группу от 18 лет")
        await require_verified_user(ctx.account)
    check(millis() < expires <= end <= millis() + 90 * 86400000, "Проверьте срок, максимум 90 дней", 422)


async def publication_limit(ctx):
    await rate(ctx.db, ctx.uid, "field", 60)
    count = await ctx.db.games.count_documents({"recruitment.owner": ctx.uid, "start_at": {"$gt": now()},
                                               "status": {"$in": OPEN}})
    if await ctx.db.users.find_one({"_id": ctx.uid, **active_search()}, {"_id": 1}):
        count += 1
    check(count < 5, "У вас уже пять активных публикаций", 429)


@router.put("/me/looking-for-game")
async def start_search(body: LookingForGame, ctx: Session):
    active(ctx)
    club = oid(body.club) if body.club else None
    await audience(ctx, club, body.expires, body.end)
    if body.pitch:
        doc = await VenueRepository(CALENDAR).read(ctx.db, body.pitch.venue)
        get_space(doc, body.pitch.space, manager=False)
        check(matches(doc["venue"], body.city), "Площадка находится в другом городе", 422)
    await publication_limit(ctx)
    # Use a fresh public key so old links never expose the account or a later search.
    key = ObjectId()
    status = {**body.model_dump(), "key": key, "club": club, "city_key": body.city.casefold(),
              "at": now(), "suggestions": {}}
    result = await ctx.db.users.update_one(
        {"_id": ctx.uid, "$or": [{"looking_for_game": None}, {"looking_for_game.expires": {"$lte": millis()}}]},
        {"$set": {"looking_for_game": status}},
    )
    check(result.matched_count, "Поиск уже включён. Сначала завершите текущий поиск.", 409)
    return {"id": str(key)}


@router.put("/games/{game_id}/recruitment")
async def recruit(game_id: Id, body: Recruitment, ctx: Session):
    active(ctx)
    game = await game_for(ctx, ctx.me, oid(game_id))
    check(game, "Игра недоступна для набора", 409)
    club = None if game.get("is_public") else game.get("club_id")
    check(club or game.get("is_public"), "Для клича по городу сделайте игру открытой", 409)
    check(game.get("city"), "Укажите город игры", 422)
    terms = schedule(game)
    await audience(ctx, club, terms["start"], terms["end"])
    current = game.get("recruitment")
    city_key = game["city"].casefold()
    if current:
        check(not current.get("hidden"), "Публикация скрыта модератором", 409)
        if current["club"] == club and current["city_key"] == city_key:
            return {"id": game_id}
    check(not body.description or len(body.description) >= 2, "Введите хотя бы два символа", 422)
    await publication_limit(ctx)
    settings = {**body.model_dump(), "owner": ctx.uid, "club": club, "city_key": city_key, "at": now()}
    result = await ctx.db.games.update_one(
        {"_id": game["_id"], "recruitment": current, "city": game["city"], "start_at": game["start_at"],
         "status": {"$in": OPEN}, "is_public": game.get("is_public"), "club_id": game.get("club_id")},
        {"$set": {"recruitment": settings}},
    )
    check(result.matched_count, "Условия игры изменились", 409)
    return {"id": game_id}


def field_keeper(ctx, player):
    if player["_id"] == ctx.uid:
        if (ctx.account.get("player_profile") or {}).get("primary_position") == "GK":
            return True
    elif not ctx.listed(ctx.me, player):
        return False
    return (player.get("community") or {}).get("position") == "GK"


def filled(row):
    return row.get("direct") and row["confirmed"] >= row["places"]


def on_field(ctx, row):
    return row.get("public") or not filled(row) or row["owner"] == ctx.uid or row.get("playing")


async def read_entry(ctx, key, *, include_public=False):
    async for row in entries(ctx, ctx.uid, keys=[oid(key)], include_public=include_public):
        if visible_entry(ctx, row):
            return row
    check(False, "Запись на поле недоступна", 404)


async def render_entry(ctx, row):
    ordinary = row.get("direct") and not row["has_call"]
    owner = None if ordinary else ctx.users[row["owner"]]
    mine = ctx.uid == row["owner"]
    data = {k: row.get(k) for k in LookingForGame.model_fields if k != "club"}
    data.update(id=str(row["_id"]), mine=mine, state="filled" if filled(row) else "open", direction="seek",
                name="Организатор" if ordinary else (owner.get("community") or {}).get("alias", "Игрок"),
                club=ctx.clubs.get(row["club"], {}).get("name"), left=row["places"])
    if not ordinary and field_keeper(ctx, owner):
        data["keeper"] = True
    if row.get("direct"):
        if row.get("playing") and field_keeper(ctx, ctx.me):
            data["my_keeper"] = True
        data["description"] = row["description"] if row["recruiting"] else ""
        data["area"] = row["area"] or row["venue"] or "Место уточняется"
        data.update(recruiting=row["recruiting"], has_call=row["has_call"], is_public=row["public"])
        data.update({k: row[k] for k in ("live_active", "live_score", "live_minute") if k in row})
        data.update(direct=True, game_id=data["id"], game_title=row["title"], left=max(0, row["places"] - row["confirmed"]),
                    **{k: row[k] for k in ("kind", "game_status", "author_playing", "playing", "rate", "price_pending",
                                           "flexible_capacity", "target_players", "payment_timing")})
        return data
    data["searching"] = True
    if mine:
        data["replies"] = []
        suggestions = await public_suggestions(ctx, row)
        for uid, item in row["responses"].items():
            other = ctx.users.get(oid(uid))
            if item["state"] != "withdrawn" and paired(owner, other) and ctx.visible(other, row):
                data["replies"].append({"name": ctx.response_name(owner, other), "key": item["key"],
                                        "state": item["state"], **suggestions.get(uid, {})})
    elif response := row["responses"].get(str(ctx.uid)):
        data["response"] = response["state"]
    return data


@router.get("/field")
async def field_feed(ctx: Session, city: str = "", area: str = "", position: str = "", level: str = "",
                     start: int = 0, end: int = 0, budget: int | None = None, club: str = "",
                     mine: bool = False, following: bool = False, offset: int = 0,
                     field: bool = False, focus: str = "", free: bool = False, chronological: bool = False,
                     searching: bool = False):
    check(not restricted(ctx.me))
    target = None
    if field:
        check(not mine, "Выберите поле или свои заявки", 422)
        if focus:
            target = await read_entry(ctx, focus, include_public=True)
            check(on_field(ctx, target), "Запись на поле недоступна", 404)
            city = target["city"]
        check(city.strip(), "Выберите город", 422)
    check((not start and not end) or 0 < start < end, "Проверьте время", 422)
    cid = oid(club) if club else None
    followed = await ctx.db.contacts.distinct(
        "recipient", {"sender": ctx.uid, "kind": "follow", "state": "active"}
    ) if following else None

    def matching(row):
        return (matches(row, city, area, position, level)
                and (not searching or row.get("searching"))
                and (not free or (row.get("direct") and has_open_places(row["game_status"], row["confirmed"], row["places"])))
                and (budget is None or row["price"] <= budget)
                and (not start or row["start"] < end and row["end"] > start))

    rows = []
    if target and matching(target) and (not cid or target["club"] == cid) and (
        followed is None or ((target.get("has_call") or target.get("searching")) and target["owner"] in followed)
    ):
        if offset > 0:
            offset -= 1
        else:
            rows.append(target)
    limit = 7 if field else 31
    async for row in entries(ctx, ctx.uid, city=city, mine=mine, following=followed, club=cid,
                             include_public=True, chronological=chronological, searches_only=searching):
        if target and row["_id"] == target["_id"]:
            continue
        if not matching(row) or not visible_entry(ctx, row):
            continue
        if filled(row) and not (row.get("public") or mine or field and on_field(ctx, row)):
            continue
        if offset > 0:
            offset -= 1
            continue
        rows.append(row)
        if len(rows) == limit:
            break
    await ctx.load([oid(uid) for row in rows if row["owner"] == ctx.uid for uid in row["responses"]])
    return [await render_entry(ctx, row) for row in rows]


class Decision(Input):
    suggestion: Id | None = None
    key: str = ""


@router.post("/field/{key}/action/{action}")
async def respond(key: Id, action: Literal["reply", "cancel", "withdraw", "reject"], body: Decision, ctx: Session):
    row = await read_entry(ctx, key)
    mine = ctx.uid == row["owner"]
    if action == "cancel":
        check(mine)
        if row.get("direct"):
            result = await ctx.db.games.update_one(
                {"_id": row["_id"], "recruitment.owner": ctx.uid, "recruitment.at": row["at"]},
                {"$unset": {"recruitment": ""}})
        else:
            result = await ctx.db.users.update_one(
                {"_id": ctx.uid, "looking_for_game.key": row["_id"]}, {"$unset": {"looking_for_game": ""}})
        check(result.matched_count, "Запись уже снята", 409)
        return {"cancelled": True}
    check(row.get("searching"), "Откройте игру для записи", 409)
    check(mine == (action == "reject"))
    uid = str(ctx.uid)
    if mine:
        uid = next((u for u, item in row["responses"].items() if item["key"] == body.key), None)
        check(uid, "Приглашение недоступно", 404)
        await ctx.load([oid(uid)])
        check(ctx.users[oid(uid)] and ctx.visible(ctx.users[oid(uid)], row))
    path = "looking_for_game.suggestions." + uid
    query = {"_id": row["owner"], "looking_for_game.key": row["_id"], **active_search()}
    item = row["responses"].get(uid)
    if action == "reply":
        active(ctx)
        check(not item or item["state"] == "withdrawn", "Вы уже приглашали этого игрока", 409)
        check(body.suggestion, "Выберите игру", 422)
        suggested = await game_for(ctx, ctx.me, oid(body.suggestion))
        check(suggested and suggested.get("is_public"), "Выберите свою открытую игру", 409)
        await rate(ctx.db, ctx.uid, "reply", 5)
        count = await ctx.db.users.count_documents({path + ".state": "pending", **active_search()})
        check(count < 20, "У вас уже 20 приглашений без ответа", 429)
        if not item:
            query["$expr"] = {"$lt": [{"$size": {"$objectToArray": "$looking_for_game.suggestions"}}, 240]}
        query[path] = item
        item = {"key": uuid4().hex, "state": "pending", "at": now(), "suggestion": suggested["_id"]}
    else:
        check(item and item["state"] == "pending" and (not body.key or item["key"] == body.key),
              "Приглашение изменилось", 409)
        query[path] = item
        item = {**item, "at": now(), "state": "rejected" if mine else "withdrawn"}
    result = await ctx.db.users.update_one(query, {"$set": {path: item, "looking_for_game.updated": now()}})
    check(result.matched_count, "Поиск или приглашение изменились. Обновите список.", 409)
    return {"state": item["state"]}
