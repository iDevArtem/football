"""Public sports facilities, private booking calendars and delegated administration."""

from datetime import date
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from pydantic import field_validator

from app.api.dependencies import get_current_user, get_optional_user
from app.db import mongo
from app.footbolink import CALENDAR, PRODUCT, SPORT
from app.repositories.games import EDITABLE_REGISTRATION_STATUSES
from app.repositories.venues import VenueRepository, stamp
from app.services.booking import (
    Action,
    Client,
    Plan,
    Reserve,
    Space,
    Token,
    Venue,
    act,
    get_space,
    manages,
    preview,
    queue_change,
    reserve,
    uid,
)
from app.shared.availability import MIN, free_intervals, occupies, parts, status
from app.shared.contracts import Id, Input, check, oid, safe_text

router = APIRouter(prefix="/venues", tags=["venues"])
venues = VenueRepository(CALENDAR)
Account = Annotated[dict, Depends(get_current_user)]
Visitor = Annotated[dict | None, Depends(get_optional_user)]


def visible(doc, user, *, player=False):
    actor = str(user["_id"]) if user else ""
    return (
        (doc["venue"]["published"] and any(s["published"] for s in doc["spaces"].values()))
        or (not player and manages(doc, user))
        or any(b["owner"] == actor for b in doc["bookings"].values())
    )


def card(doc, user, now, detail=False, *, player=False):
    actor = str(user["_id"]) if user else ""
    manager = not player and manages(doc, user)
    admin = not player and bool(user and user.get("is_super_admin"))
    venue = doc["venue"].copy()
    if not admin:
        venue.pop("managers")
    bookings = []
    reviews = []
    for b in doc["bookings"].values():
        review = b.get("review")
        if review and review["state"] == "publish" and doc["spaces"].get(b["space"], {}).get("published"):
            reviews.append({"space": b["space"], **review})
        if manager or b["owner"] == actor:
            item = {**b, "mine": b["owner"] == actor, "state": status(b, now)}
            if not manager:
                item.pop("owner")
                item.pop("history")
            if not item["mine"]:
                item.pop("game", None)
                item["history"] = [
                    {
                        k: value
                        for k, value in h.items()
                        if k != "game" and not (h["action"] == "review" and k == "note" and not admin)
                    }
                    for h in b["history"]
                ]
                if not admin and review and review["state"] != "publish":
                    item.pop("review")
            bookings.append(item)
    booked = {b["space"] for b in bookings}
    spaces = {
        key: s
        for key, s in doc["spaces"].items()
        if manager or key in booked or s["published"] and venue["published"]
    }
    data = {
        "id": str(doc["_id"]),
        "venue": venue,
        "manage": manager,
        "admin": admin,
        "spaces": spaces,
        "rating": round(sum(r["stars"] for r in reviews) / len(reviews), 1) if reviews else None,
        "votes": len(reviews),
        "personal": sum(b["mine"] for b in bookings),
    }
    if detail:
        data.update(
            config=doc["config"],
            transactions=mongo.transactions,
            alerts=actor in doc["alerts"],
            reviews=reviews,
            bookings=sorted(bookings, key=lambda b: b["start"]),
            clients=doc["clients"] if manager else {},
            # The weekly grid needs occupied times, never the other product's booking details.
            busy=[
                {"space": b["space"], "start": b["start"], "end": b["end"] + b["buffer"] * MIN}
                for b in doc["external"]
                if b["space"] in spaces and occupies(b, now)
            ] if manager else [],
        )
    return data


@router.get("")
async def catalog(user: Visitor, response: Response, player: bool = False, work: bool = False):
    check(not (player and work), "Выберите один раздел", 422)
    response.headers["Cache-Control"] = "private, no-store"
    db = mongo.get_db()
    admin = not player and bool(user and user.get("is_super_admin"))
    now = stamp()
    query = {} if user else {"$or": [
        {f"{CALENDAR.channel}.published": True},
        {"channels": {"$exists": False}, "venue.published": True},
    ]}
    items = []
    async for raw in db.venues.find(query).sort("venue.name", 1):
        doc = CALENDAR.project(raw)
        if doc and (manages(doc, user) if work else visible(doc, user, player=player)):
            items.append(card(doc, user, now, player=player))
    return {"admin": admin, "items": items}


@router.get("/{vid}")
async def detail(vid: str, user: Visitor, response: Response, player: bool = False):
    response.headers["Cache-Control"] = "private, no-store"
    doc = await venues.read(mongo.get_db(), vid)
    check(visible(doc, user, player=player), "Объект не найден", 404)
    return card(doc, user, stamp(), True, player=player)


@router.get("/{vid}/calendar/{sid}")
async def calendar(vid: str, sid: str, day: date, user: Visitor, response: Response, player: bool = False):
    response.headers["Cache-Control"] = "private, no-store"
    doc = await venues.read(mongo.get_db(), vid)
    get_space(doc, sid, not player and manages(doc, user))
    check(2000 <= day.year <= 2100, "Проверьте дату", 422)
    return free_intervals(doc, sid, day, stamp())


class NewVenue(Input):
    key: Token
    venue: Venue


async def validate_accounts(db, ids):
    if ids:
        check(
            await db.users.count_documents(
                {"_id": {"$in": [oid(i) for i in set(ids)]}, "is_active": {"$ne": False}}
            )
            == len(set(ids)),
            "Проверьте ID аккаунтов",
            422,
        )


async def photos(db, place, previous, user):
    added = set(place.photos) - set(previous.get("photos", []))
    if added:
        count = await db.media.count_documents(
            {
                "_id": {"$in": [oid(url[7:]) for url in added]},
                "product": {"$in": [PRODUCT, None]},
                "owner_user_id": user["_id"],
                "scope": "venue",
            }
        )
        check(count == len(added), "Загрузите фотографии объекта", 422)


@router.post("")
async def register(req: NewVenue, user: Account):
    check(user.get("is_super_admin"))
    db = mongo.get_db()
    await validate_accounts(db, req.venue.managers)
    await photos(db, req.venue, {}, user)
    return await venues.create(db, user, req.key, req.venue.model_dump())


class Config(Input):
    key: Token
    version: int
    id: Id | None = None
    venue: Venue | None = None
    space: Space | None = None
    client: Client | None = None

    @field_validator("space")
    @classmethod
    def football_only(cls, space):
        if space and not all(CALENDAR.accepts(name) for name in space.sports):
            raise ValueError("Доступны только футбольные площадки")
        return space


@router.post("/{vid}/settings")
async def configure(vid: str, req: Config, user: Account):
    db = mongo.get_db()
    doc = await venues.read(db, vid)
    check(manages(doc, user))
    check(sum(v is not None for v in (req.client, req.venue, req.space)) == 1, "Выберите одну настройку", 422)
    if req.venue:
        if user.get("is_super_admin"):
            await validate_accounts(db, req.venue.managers)
        await photos(db, req.venue, doc["venue"], user)
    if req.space:
        await photos(db, req.space, doc["spaces"].get(req.id, {}), user)
    if req.client and req.id and req.id not in doc["clients"]:
        await validate_accounts(db, [req.id])

    async def change(v, now, _session):
        check(manages(v, user))
        check(v["config"] == req.version, "Настройки изменились. Обновите страницу.", 409)
        key = req.id or uid()
        if req.venue:
            data = req.venue.model_dump()
            if not user.get("is_super_admin"):
                check(not data["managers"] and data["published"] == v["venue"]["published"])
                data["managers"] = v["venue"]["managers"]
            check(
                not (v["bookings"] or v["external"]) or data["zone"] == v["venue"]["zone"],
                "Часовой пояс с бронями изменить нельзя",
                409,
            )
            for removed in set(v["venue"]["managers"]) - set(data["managers"]):
                tag = v["outbox"].get(removed, "")
                if tag.startswith("both:"):
                    v["outbox"][removed] = "personal:" + uid()
                elif not tag.startswith("personal:"):
                    v["outbox"].pop(removed, None)
            v["venue"] = data
            key = vid
        if req.space:
            check(not req.id or req.id in v["spaces"], "Площадка не найдена", 404)
            v["spaces"][key] = {**req.space.model_dump(), "sports": [SPORT]}
        if req.client:
            check(not req.client.space or req.client.space in v["spaces"])
            v["clients"][key] = req.client.model_dump()
        if req.space or req.venue:
            for b in [*v["bookings"].values(), *v["external"]]:
                if (
                    b["end"] <= now
                    or status(b, now) not in ("held", "confirmed")
                    or req.space
                    and b["space"] != key
                ):
                    continue
                s = v["spaces"].get(b["space"]) or v["physical_spaces"][b["space"]]
                check(
                    parts(v["venue"], s, b["start"], b["end"]),
                    "График пересекает действующую бронь. Сначала согласуйте перенос.",
                    409,
                )
                if b.get("owner") in v["alerts"]:
                    queue_change(v, b["owner"], personal=True)
        v["config"] += 1
        return {"id": key}

    return await venues.write(db, vid, user, "settings", req, change)


class Alerts(Input):
    key: Token
    enabled: bool


@router.post("/{vid}/alerts")
async def alerts(vid: str, req: Alerts, user: Account):
    actor = str(user["_id"])

    async def change(doc, now, _session):
        check(visible(doc, user))
        ids = set(doc["alerts"])
        if req.enabled:
            ids.add(actor)
        else:
            ids.discard(actor)
            doc["outbox"].pop(actor, None)
        doc["alerts"] = sorted(ids)
        return {"enabled": req.enabled}

    return await venues.write(mongo.get_db(), vid, user, "alerts", req, change)


@router.post("/{vid}/preview")
async def quote(vid: str, req: Plan, user: Account, player: bool = False):
    doc = await venues.read(mongo.get_db(), vid)
    return preview(doc, req, user, stamp(), mongo.transactions, player=player)[0]


@router.post("/{vid}/reserve")
async def book(vid: str, req: Reserve, user: Account, player: bool = False):
    async def change(doc, now, _session):
        result = reserve(doc, req, user, now, mongo.transactions, player=player)
        if not req.plan.block and not req.plan.client and not req.plan.move:
            actor = str(user["_id"])
            doc["clients"].setdefault(
                actor,
                {
                    "name": user.get("display_name") or user.get("first_name") or "Игрок",
                    "contact": "",
                    "rate": None,
                    "space": None,
                },
            )
        return result

    return await venues.write(mongo.get_db(), vid, user, "player:reserve" if player else "reserve", req, change)


@router.post("/{vid}/bookings/{bid}")
async def action(vid: str, bid: Id, req: Action, user: Account, player: bool = False):
    db = mongo.get_db()

    async def change(doc, now, session):
        if req.action == "review":
            try:
                safe_text(req.note)
            except ValueError:
                check(False, "Уберите контакты и ссылки из отзыва", 422)
        if req.action == "link":
            b = doc["bookings"].get(bid)
            check(b and b["owner"] == str(user["_id"]), "Бронь не найдена", 404)
            check(req.game, "Выберите игру", 422)
            game = await db.games.find_one(
                {
                    "_id": oid(req.game),
                    "created_by": user["_id"],
                    "live.sport_code": {"$in": [SPORT, None]},
                    "status": {
                        "$in": EDITABLE_REGISTRATION_STATUSES
                    },
                },
                {"start_at": 1, "duration_minutes": 1},
                session=session,
            )
            check(game, "Игра недоступна", 403)
            check(
                b["start"] == int(game["start_at"].timestamp() * 1000)
                and b["end"] == b["start"] + game["duration_minutes"] * MIN,
                "Время игры и брони должно совпадать",
                409,
            )
        return act(doc, bid, req, user, now, player=player)

    return await venues.write(db, vid, user, ("player:booking:" if player else "booking:") + bid, req, change)
