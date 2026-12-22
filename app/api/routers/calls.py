"""One conditional write per decision, including the final available response."""

from typing import Literal
from uuid import uuid4

from fastapi import APIRouter
from pydantic import Field, field_validator

from app.api.dependencies import require_verified_user
from app.api.routers.community import (
    Confirm,
    Session,
    active,
    create_once,
    dt,
    join,
    millis,
    terms,
)
from app.api.routers.games import CreateGameRequest
from app.services.community import (
    Level,
    Position,
    Window,
    adult,
    game_for,
    matches,
    now,
    paired,
    rate,
    restricted,
)
from app.shared.contracts import Id, Input, Short, check, oid, safe_text

router = APIRouter(prefix="/community/calls", tags=["community"])


class Call(Window):
    intent: Literal["players", "keeper", "play", "team", "organize", "practice", "help"]
    direction: Literal["seek", "offer"]
    city: Short
    area: Short
    description: str = Field(min_length=2, max_length=280)
    position: Position | None = None
    level: Level | None = None
    places: int = Field(ge=1, le=60)
    price: int = Field(ge=0, le=100000)
    payer: Literal["player", "organizer"] = "player"
    club: Id | None = None
    game: Id | None = None
    expires: int
    _safe = field_validator("description", "city", "area")(safe_text)


def state(row):
    if row.get("hidden"):
        return "hidden"
    if row.get("cancelled"):
        return "cancelled"
    if row["expires"] <= millis():
        return "expired"
    if (
        sum(r["state"] in ("accepted", "joined", "joining") for r in row["responses"].values())
        >= row["places"]
    ):
        return "filled"
    return "open"


async def read_call(ctx, key):
    row = await ctx.db.calls.find_one({"_id": oid(key)})
    check(row, "Клич недоступен", 404)
    await ctx.load([row["owner"]])
    check(ctx.visible(ctx.me, row), "Клич недоступен", 404)
    return row


async def commit(ctx, row, changes, *, timed=True):
    query = {"_id": row["_id"], "version": row["version"]}
    if timed:
        query["$expr"] = {"$gt": ["$expires", {"$toLong": "$$NOW"}]}
    result = await ctx.db.calls.update_one(
        query, {"$set": {**changes, "updated": now()}, "$inc": {"version": 1}}
    )
    check(result.matched_count, "Клич изменился или срок истёк. Обновите список.", 409)


@router.post("")
async def create(body: Call, ctx: Session):
    active(ctx)
    club = oid(body.club) if body.club else None
    if club:
        check(club in ctx.members[ctx.uid])
    else:
        check(adult(ctx.me), "Выберите общий клуб")
        await require_verified_user(ctx.account)
    check(
        millis() < body.expires <= body.end and body.end <= millis() + 90 * 86400000,
        "Проверьте срок, максимум 90 дней",
        422,
    )
    game = None
    if body.game:
        game = await game_for(ctx, ctx.me, oid(body.game))
        check(game and (game.get("is_public") or game.get("club_id") == club or not game.get("club_id")))
        check(
            body.expires <= int(game["start_at"].timestamp() * 1000), "Закройте клич до начала встречи", 422
        )
    db = ctx.db
    await rate(db, ctx.uid, "call", 60)
    busy = {"owner": ctx.uid, "expires": {"$gt": millis()}, "cancelled": {"$ne": True}}
    check(await db.calls.count_documents(busy) < 5, "У вас уже пять активных кличей", 429)
    check(
        not await db.calls.find_one(
            {**busy, "description": body.description, "city": body.city, "start": body.start}
        ),
        "Такой клич уже есть",
        409,
    )
    row = {
        **body.model_dump(),
        "owner": ctx.uid,
        "club": club,
        "game": game["_id"] if game else None,
        "responses": {},
        "at": now(),
        "updated": now(),
        "version": 1,
    }
    await db.calls.insert_one(row)
    return {"id": str(row["_id"])}


async def invitation(ctx, row):
    if not row["game"]:
        return None
    game = await game_for(ctx, ctx.users[row["owner"]], row["game"])
    if not game:
        return None
    if adult(ctx.me):
        return game
    cid = game.get("club_id")
    if (
        cid
        and cid in ctx.shared(ctx.me, ctx.users[row["owner"]])
        and ctx.manages(ctx.users[row["owner"]], cid)
    ):
        return game
    return None


async def render_call(ctx, row):
    owner = ctx.users[row["owner"]]
    mine = ctx.uid == row["owner"]
    status = state(row)
    response = row["responses"].get(str(ctx.uid))
    data = {k: row[k] for k in Call.model_fields if k not in ("game", "club")}
    data.update(
        id=str(row["_id"]),
        mine=mine,
        state=status,
        name=(owner.get("community") or {}).get("alias", "Игрок"),
        club=ctx.clubs.get(row["club"], {}).get("name"),
        left=row["places"]
        - sum(r["state"] in ("accepted", "joined", "joining") for r in row["responses"].values()),
        response=response and response["state"],
        linked=bool(row["game"] or row.get("training")),
        training=row.get("training") if mine or response and response["state"] == "accepted" else None,
        club_id=str(row["club"]) if mine and row["club"] else None,
    )
    if mine:
        data["game_id"] = str(row["game"]) if row["game"] else None
        data["replies"] = []
        for uid, item in row["responses"].items():
            other = ctx.users.get(oid(uid))
            if item["state"] != "withdrawn" and paired(owner, other) and ctx.visible(other, row):
                data["replies"].append(
                    {"name": ctx.response_name(owner, other), "key": item["key"], "state": item["state"]}
                )
    elif response and response["state"] in ("accepted", "joined") and status in ("open", "filled"):
        game = await invitation(ctx, row)
        if game and (ctx.me.get("community") or {}).get("invites"):
            data["offer"] = await terms(ctx, game)
        elif row.get("game"):
            game = await game_for(ctx, owner, row["game"])
            if game and game.get("is_public"):
                data["public_game"] = str(game["_id"])
    return data


def on_field(ctx, row):
    # A full group stays accessible to the author and respondents, as in "My requests".
    status = state(row)
    return status == "open" or (
        status == "filled" and (row["owner"] == ctx.uid or str(ctx.uid) in row["responses"])
    )


@router.get("")
async def search_calls(
    ctx: Session,
    city: str = "",
    area: str = "",
    position: str = "",
    level: str = "",
    start: int = 0,
    end: int = 0,
    budget: int | None = None,
    club: str = "",
    mine: bool = False,
    following: bool = False,
    offset: int = 0,
    field: bool = False,
    focus: str = "",
):
    check(not restricted(ctx.me))
    if field:
        check(not mine, "Выберите поле или свои заявки", 422)
        if focus:
            target = await read_call(ctx, focus)
            check(on_field(ctx, target), "Клич недоступен", 404)
            city = target["city"]
        check(city.strip(), "Выберите город", 422)
    check((not start and not end) or 0 < start < end, "Проверьте время", 422)
    key = "responses." + str(ctx.uid)
    query = (
        {"$or": [{"owner": ctx.uid}, {key: {"$exists": True}}]}
        if mine
        else {"expires": {"$gt": millis()}, "hidden": {"$ne": True}, "cancelled": {"$ne": True}}
    )
    if budget is not None:
        query["price"] = {"$lte": budget}
    if club:
        query["club"] = oid(club)
    if following:
        query["owner"] = {
            "$in": await ctx.db.contacts.distinct(
                "recipient", {"sender": ctx.uid, "kind": "follow", "state": "active"}
            )
        }
    if start:
        query.update(start={"$lt": end}, end={"$gt": start})
    rows = await ctx.db.calls.find(query).sort([("at", -1), ("_id", -1)]).to_list()
    await ctx.load(
        [r["owner"] for r in rows] + [oid(i) for r in rows if r["owner"] == ctx.uid for i in r["responses"]]
    )
    rows = [
        r
        for r in rows
        if ctx.visible(ctx.me, r)
        and matches(r, city, area, position, level)
        and (on_field(ctx, r) if field else (mine or state(r) == "open"))
    ]
    if field and focus:
        rows.sort(key=lambda r: r["_id"] != target["_id"])
    limit = 6 if field else 30
    return [await render_call(ctx, r) for r in rows[max(offset, 0) : max(offset, 0) + limit + 1]]


class Decision(Confirm):
    key: str = ""


@router.post("/{key}/action/{action}")
async def respond(
    key: str,
    action: Literal["reply", "cancel", "withdraw", "accept", "reject", "join"],
    body: Decision,
    ctx: Session,
):
    row = await read_call(ctx, key)
    mine = ctx.uid == row["owner"]
    uid = str(ctx.uid)
    responses = row["responses"]
    status = state(row)
    check(status in ("open", "filled"), "Клич закрыт", 409)
    if action == "cancel":
        check(mine)
        await commit(ctx, row, {"cancelled": True})
        return {"cancelled": True}
    if action in ("accept", "reject"):
        check(mine)
        uid = next((u for u, item in responses.items() if item["key"] == body.key), None)
        check(uid, "Отклик недоступен", 404)
    else:
        check(not mine)
    item = responses.get(uid)
    if action == "withdraw":
        check(item and item["state"] in ("pending", "accepted"))
        await commit(ctx, row, {"responses." + uid + ".state": "withdrawn"})
        return {"withdrawn": True}
    active(ctx)
    if action == "reply":
        check(
            status == "open" and (not item or item["state"] == "withdrawn"),
            "Мест нет или отклик уже отправлен",
            409,
        )
        check(len(responses) < 240 or item, "Достигнут лимит откликов", 409)
        await rate(ctx.db, ctx.uid, "reply", 5)
        count = await ctx.db.calls.count_documents(
            {
                "responses." + uid + ".state": "pending",
                "expires": {"$gt": millis()},
                "cancelled": {"$ne": True},
            }
        )
        check(count < 20, "У вас уже 20 откликов без ответа", 429)
        item = {"key": uuid4().hex, "state": "pending", "at": now()}
    elif action == "join":
        check(item and item["state"] == "accepted" and ctx.me["community"].get("invites"))
        game = await invitation(ctx, row)
        check(game)
        await commit(ctx, row, {"responses." + uid + ".state": "joining"})
        success = False
        try:
            result = await join(ctx, game, body)
            success = True
            return result
        finally:
            await ctx.db.calls.update_one(
                {"_id": row["_id"], "responses." + uid + ".state": "joining"},
                {
                    "$set": {"responses." + uid + ".state": "joined" if success else "accepted"},
                    "$inc": {"version": 1},
                },
            )
    else:
        await ctx.load([oid(uid)])
        other = ctx.users[oid(uid)]
        check(item and item["state"] == "pending" and other and ctx.visible(other, row))
        check(action == "reject" or status == "open", "Последнее место уже занято", 409)
        item.update(state="accepted" if action == "accept" else "rejected", at=now())
    await commit(ctx, row, {"responses." + uid: item})
    return {"state": item["state"]}


class Conversion(Input):
    title: Short
    capacity: int = Field(ge=2, le=60)
    hourly_rate: int = Field(ge=0, le=100000)
    field: Short


@router.post("/{key}/game")
async def convert(key: str, body: Conversion, ctx: Session):
    active(ctx)
    row = await read_call(ctx, key)
    check(row["owner"] == ctx.uid)
    if row["game"]:
        return {"game": str(row["game"])}
    check(
        state(row) in ("open", "filled") and row["start"] > millis(), "Клич закрыт или начало уже прошло", 409
    )
    duration = (row["end"] - row["start"]) // 60000
    check(15 <= duration <= 480, "Для игры нужна длительность от 15 до 480 минут", 422)
    cid = row["club"]
    if cid:
        check(ctx.manages(ctx.me, cid), "Клубную игру создаёт организатор клуба")
    claimed = await ctx.db.calls.update_one(
        {"_id": row["_id"], "target": {"$in": [None, "game"]}, "training": None},
        {"$set": {"target": "game"}},
    )
    check(claimed.matched_count, "Клич уже связан с тренировкой", 409)
    source = "call:" + key
    existing = await ctx.db.games.find_one({"source_key": source})
    if not existing:
        req = CreateGameRequest(
            title=body.title,
            city=row["city"],
            club_id=str(cid) if cid else None,
            max_players=body.capacity,
            start_at=dt(row["start"]),
            duration_minutes=duration,
            hourly_rate=body.hourly_rate,
            location={"title": body.field, "address": ""},
            is_public=False,
        )
        existing = await create_once(ctx.db, ctx.account, source, req)
    await ctx.db.calls.update_one(
        {"_id": row["_id"], "game": None},
        {"$set": {"game": existing["_id"], "updated": now()}, "$inc": {"version": 1}},
    )
    return {"game": str(existing["_id"])}
