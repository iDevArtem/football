"""One conditional write per decision, including the final available response."""

from typing import Literal
from uuid import uuid4

from fastapi import APIRouter
from pydantic import Field, ValidationError, field_validator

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
from app.api.routers.games import CreateGameRequest, GameKind
from app.services.game_registration import minimum_players
from app.services.game_calls import public_suggestions, refresh_recruitment, schedule
from app.services.render import GAME_KINDS
from app.footbolink import CALENDAR
from app.repositories.venues import VenueRepository
from app.services.booking import get_space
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


class Pitch(Input):
    venue: Id
    space: Id


class Call(Window):
    searching: bool = False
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
    pitch: Pitch | None = None
    expires: int
    _safe = field_validator("description", "city", "area")(safe_text)


def state(row):
    if row.get("hidden"):
        return "hidden"
    if row.get("cancelled") or row.get("unavailable"):
        return "cancelled"
    if row["expires"] <= millis():
        return "expired"
    if row.get("direct"):
        return "filled" if row.get("confirmed", 0) >= row["places"] else "open"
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
    await refresh_recruitment(ctx, [row], ctx.uid)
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
    if body.searching:
        check(not body.game and body.direction == "seek" and body.intent in ("play", "team", "practice"),
              "Выберите игру, команду или тренировку", 422)
    return await publish(body, ctx)


class Recruitment(Input):
    area: str = Field(default="", max_length=64)
    description: str = Field(default="", max_length=280)
    position: Position | None = None
    level: Level | None = None
    _safe = field_validator("description", "area")(safe_text)


@router.post("/recruit/{game_id}")
async def recruit(game_id: str, body: Recruitment, ctx: Session):
    active(ctx)
    game = await game_for(ctx, ctx.me, oid(game_id))
    check(game, "Игра недоступна для набора", 409)
    club = None if game.get("is_public") else game.get("club_id")
    check(club or game.get("is_public"), "Для городского клича откройте игру в афише", 409)
    check(game.get("city"), "Укажите город игры", 422)
    existing = await ctx.db.calls.find_one({
        "game": game["_id"], "direct": True, "club": club, "owner": ctx.uid,
        "cancelled": {"$ne": True}, "hidden": {"$ne": True}, "expires": {"$gt": millis()},
        "city_key": game["city"].casefold(),
    })
    if existing:
        return {"id": str(existing["_id"])}
    values = schedule(game)
    try:
        call = Call(**values, expires=values["start"], direction="seek",
                    intent="keeper" if body.position == "GK" else "players",
                    description=body.description or GAME_KINDS[game.get("kind", "match")] + " · Нужны игроки",
                    position=body.position, level=body.level, area=body.area or "Район уточняется",
                    city=game["city"], club=str(club) if club else None, game=game_id)
    except ValidationError as exc:
        check(False, exc.errors()[0]["msg"], 422)
    return await publish(call, ctx, direct=True)


async def publish(body, ctx, *, direct=False):
    active(ctx)
    club = oid(body.club) if body.club else None
    if club:
        check(club in ctx.members[ctx.uid])
    else:
        check(adult(ctx.me), "Городской клич доступен игрокам с указанной возрастной группой от 18 лет")
        await require_verified_user(ctx.account)
    check(
        millis() < body.expires <= body.end and body.end <= millis() + 90 * 86400000,
        "Проверьте срок, максимум 90 дней",
        422,
    )
    game = None
    if body.game:
        game = await game_for(ctx, ctx.me, oid(body.game))
        if direct:
            check(game and (game.get("club_id") == club if club else game.get("is_public"))
                  and game["city"] == body.city and schedule(game)["start"] == body.start,
                  "Условия игры изменились", 409)
        check(game and (game.get("is_public") or game.get("club_id") == club or not game.get("club_id")))
        check(
            body.expires <= int(game["start_at"].timestamp() * 1000), "Закройте клич до начала встречи", 422
        )
    db = ctx.db
    if body.pitch:
        check(not body.game, "Выберите площадку или привяжите игру", 422)
        doc = await VenueRepository(CALENDAR).read(db, body.pitch.venue)
        get_space(doc, body.pitch.space, manager=False)
        check(matches(doc["venue"], body.city), "Площадка находится в другом городе", 422)
    await rate(db, ctx.uid, "call", 60)
    busy = {"owner": ctx.uid, "expires": {"$gt": millis()}, "cancelled": {"$ne": True}}
    check(await db.calls.count_documents(busy) < 5, "У вас уже пять активных кличей", 429)
    check(
        not await db.calls.find_one(
            {**busy, "description": body.description, "city": body.city, "start": body.start,
             **({"game": game["_id"], "club": club} if direct else {})}
        ),
        "Такой клич уже есть",
        409,
    )
    row = {
        **body.model_dump(),
        "direct": direct,
        "city_key": body.city.casefold(),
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


def invitation_blocker(ctx, owner, game):
    if not game:
        return "unavailable"
    cid = game.get("club_id")
    if not adult(ctx.me) and not (
        cid and cid in ctx.shared(ctx.me, owner) and ctx.manages(owner, cid)
    ):
        return "age" if not (ctx.me.get("football") or {}).get("age_group") else "club"
    if not (ctx.me.get("community") or {}).get("invites"):
        return "invites"
    return None


def field_keeper(ctx, player):
    # The vacancy belongs to the call. Only use positions visible to this viewer.
    if player["_id"] == ctx.uid:
        if (ctx.account.get("player_profile") or {}).get("primary_position") == "GK":
            return True
    elif not ctx.listed(ctx.me, player):
        return False
    return (player.get("community") or {}).get("position") == "GK"


async def render_call(ctx, row):
    owner = ctx.users[row["owner"]]
    mine = ctx.uid == row["owner"]
    status = state(row)
    response = row["responses"].get(str(ctx.uid))
    data = {k: row.get(k) for k in Call.model_fields if k not in ("game", "club", "pitch")}
    if row.get("pitch"):
        data["pitch"] = row["pitch"]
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
    if row.get("direct"):
        if field_keeper(ctx, owner):
            data["keeper"] = True
        if row.get("playing") and field_keeper(ctx, ctx.me):
            data["my_keeper"] = True
        data.update(direct=True, left=max(0, row["places"] - row.get("confirmed", 0)))
        if status in ("open", "filled"):
            data.update(game_id=str(row["game"]), **{k: row[k] for k in
                        ("kind", "author_playing", "playing", "rate", "flexible_capacity", "target_players", "payment_timing")})
        return data
    if field_keeper(ctx, owner):
        data["keeper"] = True
    if response and response["state"] in ("accepted", "joining", "joined") and field_keeper(ctx, ctx.me):
        data["my_keeper"] = True
    if mine:
        data["game_id"] = str(row["game"]) if row["game"] else None
        data["replies"] = []
        suggestions = await public_suggestions(ctx, row) if row.get("searching") else {}
        for uid, item in row["responses"].items():
            other = ctx.users.get(oid(uid))
            if item["state"] != "withdrawn" and paired(owner, other) and ctx.visible(other, row):
                reply = {"name": ctx.response_name(owner, other), "key": item["key"], "state": item["state"]}
                if item["state"] in ("accepted", "joining", "joined") and field_keeper(ctx, other):
                    reply["keeper"] = True
                if uid in suggestions:
                    reply.update(suggestions[uid])
                data["replies"].append(reply)
    elif response and response["state"] in ("accepted", "joined") and status in ("open", "filled"):
        if row.get("game"):
            game = await game_for(ctx, owner, row["game"])
            blocker = invitation_blocker(ctx, owner, game)
            if not blocker:
                data["offer"] = await terms(ctx, game)
            elif game and game.get("is_public"):
                data["public_game"] = str(game["_id"])
            elif response["state"] == "accepted":
                data["join_blocker"] = blocker
    return data


def on_field(ctx, row):
    # A full group stays accessible to the author and respondents, as in "My requests".
    status = state(row)
    return status == "open" or (
        status == "filled" and (row["owner"] == ctx.uid or row.get("playing") or str(ctx.uid) in row["responses"])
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
    target = None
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
    if city:
        # Older calls lack the key. Keep them in the same ordered stream and
        # apply the original Unicode comparison before loading their authors.
        query["city_key"] = {"$in": [city.strip().casefold(), None]}
    filters = {}
    if club:
        filters["club"] = oid(club)
    if following:
        filters["owner"] = {
            "$in": await ctx.db.contacts.distinct(
                "recipient", {"sender": ctx.uid, "kind": "follow", "state": "active"}
            )
        }
    query.update(filters)

    def matching(row):
        return (matches(row, city, area, position, level)
                and (budget is None or row["price"] <= budget)
                and (not start or row["start"] < end and row["end"] > start))

    rows = []
    if target:
        # Count the pinned call once, before applying the visible offset.
        query["_id"] = {"$ne": target["_id"]}
        if matching(target) and (
            not filters or await ctx.db.calls.find_one({**filters, "_id": target["_id"]}, {"_id": 1})
        ):
            if offset > 0:
                offset -= 1
            else:
                rows.append(target)

    limit = 7 if field else 31  # One extra visible call signals the next page.
    # Fetch ahead for legacy and filtered rows, but load profiles a page at a time.
    cursor = ctx.db.calls.find(query).sort([("at", -1), ("_id", -1)]).batch_size(32)
    async with cursor:
        while len(rows) < limit and (batch := await cursor.to_list(limit)):
            await refresh_recruitment(ctx, batch, ctx.uid)
            candidates = [
                r for r in batch
                if matching(r)
                and (on_field(ctx, r) if field else (mine or state(r) == "open"))
            ]
            await ctx.load([r["owner"] for r in candidates])
            for row in candidates:
                if not ctx.visible(ctx.me, row):
                    continue
                if offset > 0:
                    offset -= 1
                    continue
                rows.append(row)
                if len(rows) == limit:
                    break
    await ctx.load([oid(uid) for row in rows if row["owner"] == ctx.uid for uid in row["responses"]])
    return [await render_call(ctx, row) for row in rows]


class Decision(Confirm):
    suggestion: Id | None = None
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
    check(not row.get("direct"), "Откройте игру для записи", 409)
    check(action != "accept" or not row.get("searching"), "Откройте предложенную игру для записи", 409)
    if action in ("accept", "reject"):
        check(mine)
        uid = next((u for u, item in responses.items() if item["key"] == body.key), None)
        check(uid, "Отклик недоступен", 404)
    else:
        check(not mine)
    item = responses.get(uid)
    if action in ("withdraw", "join") and body.key:
        check(item and item["key"] == body.key, "Отклик изменился. Проверьте список.", 409)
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
        if row.get("searching"):
            check(body.suggestion, "Выберите игру", 422)
            suggested = await game_for(ctx, ctx.me, oid(body.suggestion))
            check(suggested and suggested.get("is_public"), "Выберите свою открытую игру", 409)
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
        if row.get("searching"):
            item["suggestion"] = suggested["_id"]
    elif action == "join":
        check(item and item["state"] == "accepted" and row.get("game"))
        owner = ctx.users[row["owner"]]
        game = await game_for(ctx, owner, row["game"])
        check(not invitation_blocker(ctx, owner, game))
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
    kind: GameKind = "match"
    coach: str = Field(default="", max_length=80)
    payment_timing: Literal["before", "after"] = "after"
    target_players: int | None = Field(default=None, ge=1, le=60, strict=True)
    program: str = Field(default="", max_length=500)
    title: Short
    capacity: int = Field(ge=1, le=60)
    hourly_rate: int = Field(ge=0, le=100000)
    field: Short


@router.post("/{key}/game")
async def convert(key: str, body: Conversion, ctx: Session):
    active(ctx)
    row = await read_call(ctx, key)
    check(row["owner"] == ctx.uid)
    check(not row.get("searching"), "Это поиск игры", 409)
    if row["game"]:
        return {"game": str(row["game"])}
    check(
        state(row) in ("open", "filled") and row["start"] > millis(), "Клич закрыт или начало уже прошло", 409
    )
    check(minimum_players(body.kind) <= (body.target_players or body.capacity) <= body.capacity,
          "Проверьте минимум игроков и число мест", 422)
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
            title=body.title, kind=body.kind, program=body.program, coach=body.coach,
            team_format=False, target_players=body.target_players, payment_timing=body.payment_timing,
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
