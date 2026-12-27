"""Live notifications for the signed-in player. Never copy another player's inbox or outbox."""

from datetime import timedelta
from typing import Annotated

from fastapi import APIRouter
from pydantic import Field

from app.api.routers import calls
from app.api.routers.community import Session, dt, millis, terms
from app.footbolink import CALENDAR
from app.repositories.club_memberships import request_stamp
from app.services import training
from app.services.booking import manages
from app.services.club_permissions import can_manage_requests
from app.services.community import OPEN, now, paired, permitted, restricted
from app.shared.availability import status
from app.shared.contracts import Input, digest, oid

router = APIRouter(prefix="/community/inbox", tags=["community"])
READ_LIMIT = 2000
DAY = 86_400_000


def stamp(dt):
    return int(dt.timestamp() * 1000)


def notice(kind, group, target, at, *, revision=None, **fields):
    # Stable for a particular invitation/decision, independent of display names and read state.
    key = digest([kind, group, target, at, revision])
    return {"id": key, "kind": kind, "group": group, "target": target, "at": at, **fields}


async def contacts(ctx, since):
    rows = await ctx.db.contacts.find({"$and": [
        {"$or": [{"sender": ctx.uid}, {"recipient": ctx.uid}]},
        {"$or": [
            {"state": "pending", "expires": {"$gt": now()}},
            {"kind": "friend", "state": "active", "sender": ctx.uid, "at": {"$gte": since}},
        ]},
    ]}).to_list()
    await ctx.load([u for row in rows for u in (row["sender"], row["recipient"])])
    for row in rows:
        info = await permitted(ctx, row)
        if info is None:
            continue
        incoming = row["recipient"] == ctx.uid
        person = ctx.users[row["sender"] if incoming else row["recipient"]]
        kind = row["kind"]
        if row["state"] == "active":
            group = "updates"
        elif not incoming:
            group = "sent"
        else:
            group = "requests" if kind == "friend" else "invites"
        expires = stamp(row["expires"]) if group != "updates" else None
        if "game" in info:
            info["game"] = await terms(ctx, info["game"])
            expires = min(expires, info["game"]["start"])
        yield notice(kind, group, row["_id"], stamp(row["at"]),
                     name=ctx.response_name(ctx.me, person), revision=info.get("game", {}).get("version"),
                     expires=expires, **info)


async def responses(ctx, ts):
    actor = str(ctx.uid)
    rows = await ctx.db.calls.find({
        "hidden": {"$ne": True}, "cancelled": {"$ne": True}, "expires": {"$gt": ts},
        "$or": [{"owner": ctx.uid}, {"responses." + actor + ".state": {"$in": ["pending", "accepted", "rejected"]}}],
    }).to_list()
    await ctx.load([r["owner"] for r in rows] + [
        oid(key) for r in rows if r["owner"] == ctx.uid for key, x in r["responses"].items()
        if x["state"] == "pending"
    ])
    for row in rows:
        if not ctx.visible(ctx.me, row) or calls.state(row) not in ("open", "filled"):
            continue
        target = str(row["_id"])
        info = dict(title=row["description"], start=row["start"], area=row["area"],
                    city=row["city"], expires=row["expires"], price=row["price"], payer=row["payer"])
        if row["owner"] == ctx.uid:
            left = calls.state(row) == "open"
            for key, reply in row["responses"].items():
                if reply["state"] != "pending":
                    continue
                other = ctx.users.get(oid(key))
                if paired(ctx.me, other) and ctx.visible(other, row):
                    yield notice("reply", "requests", target, stamp(reply["at"]), revision=reply["key"],
                                 key=reply["key"], available=left, name=ctx.response_name(ctx.me, other), **info)
        else:
            reply = row["responses"][actor]
            view = await calls.render_call(ctx, row)
            state = reply["state"]
            offer = view.get("offer")
            yield notice("call", "sent" if state == "pending" else "updates", target, stamp(reply["at"]),
                         revision=[reply["key"], state, offer and offer["version"], view.get("training")],
                         state=state, key=reply["key"], name=view["name"], game=offer, training=view.get("training"),
                         public_game=view.get("public_game"), **info)


async def memberships(ctx, since):
    managed = [cid for cid, m in ctx.members[ctx.uid].items() if can_manage_requests(m)]
    rows = await ctx.db.club_memberships.find({"$or": [
        {"club_id": {"$in": managed}, "status": "pending"},
        {"user_id": ctx.uid, "status": "pending"},
        {"user_id": ctx.uid, "joined_via": "request", "status": {"$in": ["active", "rejected"]},
         "updated_at": {"$gte": since}},
    ]}).to_list()
    if not rows:
        return
    clubs = {c["_id"]: c async for c in ctx.db.clubs.find(
        {"_id": {"$in": [m["club_id"] for m in rows]}, "is_active": True}, {"name": 1, "visibility": 1}
    )}
    users = {u["_id"]: u async for u in ctx.db.users.find(
        {"_id": {"$in": [m["user_id"] for m in rows if m["club_id"] in managed]}},
        {"display_name": 1},
    )}
    for m in rows:
        club = clubs.get(m["club_id"])
        if not club:
            continue
        own = m["user_id"] == ctx.uid
        if own and m["status"] != "active" and club.get("visibility") != "public":
            continue
        group = "requests" if not own else "sent" if m["status"] == "pending" else "updates"
        at = request_stamp(m)
        yield notice("membership", group, str(m["_id"]), at, state=m["status"], revision=m["status"],
                     club=str(m["club_id"]), title=club["name"],
                     name=users.get(m["user_id"], {}).get("display_name") or "Игрок")


async def matches(ctx, ts):
    # Reminders are projected from current personal roster places, never public game listings.
    people = await ctx.db.participants.find({
        "user_id": ctx.uid, "type": "player", "status": {"$in": ["confirmed", "reserve"]},
    }, {"game_id": 1, "status": 1}).to_list()
    places = {p["game_id"]: p for p in people}
    if not places:
        return
    async for game in ctx.db.games.find({
        "_id": {"$in": list(places)}, "status": {"$in": OPEN},
        "start_at": {"$gt": dt(ts), "$lte": dt(ts + DAY)},
    }, {"title": 1, "start_at": 1}):
        place = places[game["_id"]]
        start = stamp(game["start_at"])
        yield notice("match", "updates", str(game["_id"]), start - DAY, title=game["title"],
                     start=start, state=place["status"], revision=[str(place["_id"]), place["status"]])


async def lessons_and_orders(ctx, ts):
    actor = str(ctx.uid)
    # Only pull future direct invitations and the viewer's own orders from the per-provider documents.
    invitations = {"$filter": {"input": {"$objectToArray": "$lessons"}, "as": "lesson", "cond": {"$and": [
        {"$eq": ["$$lesson.v.state", "open"]}, {"$gt": ["$$lesson.v.start", ts]},
        {"$in": [actor, "$$lesson.v.invited"]},
    ]}}}
    orders = {"$filter": {"input": {"$objectToArray": "$orders"}, "as": "order", "cond": {"$or": [
        {"$and": [{"$eq": ["$_id", actor]}, {"$eq": ["$$order.v.state", "requested"]}]},
        {"$and": [{"$eq": ["$$order.v.client", actor]}, {"$in": ["$$order.v.state", ["held", "performed"]]}]},
    ]}}}
    cursor = await ctx.db.football_training.aggregate([
        {"$project": {"profile.name": 1, "checks": 1, "lessons": invitations, "orders": orders}},
        {"$match": {"$or": [{"lessons.0": {"$exists": True}}, {"orders.0": {"$exists": True}}]}},
    ])
    docs = await cursor.to_list()
    await ctx.load([oid(d["_id"]) for d in docs])
    for doc in docs:
        owner = doc["_id"]
        for pair in doc["lessons"]:
            lesson = pair["v"]
            if (actor in lesson["players"] or not training.lesson_access(ctx, doc, lesson, actor)
                    or not training.permit_invite(ctx, owner, actor, lesson["club"])
                    or not training.approved(doc, lesson["coach"], ts)):
                continue
            # Legacy lesson histories do not identify the recipient of an invite.
            at = lesson.get("invited_at", {}).get(actor, 0)
            yield notice("lesson", "invites", lesson["id"], at, title=lesson["title"],
                         start=lesson["start"], name=(doc.get("profile") or {}).get("name", "Организатор"),
                         revision=lesson["start"])
        doc["orders"] = {x["k"]: x["v"] for x in doc["orders"]}
        training.advance(doc, ts, notify=False)
        for order in doc["orders"].values():
            state = order["state"]
            if state in ("requested", "held", "performed"):
                yield notice("order", "requests", order["id"], order["history"][-1]["at"],
                             title=order["terms"]["title"], start=order["start"], state=state,
                             expires={"held": order.get("until"), "performed": order.get("deadline")}.get(state),
                             revision=order["revision"])


async def bookings(ctx, ts):
    actor = str(ctx.uid)
    query = {"$or": [
        {f"{CALENDAR.channel}.managers": actor},
        {"channels": {"$exists": False}, "venue.managers": actor},
    ]}
    async for raw in ctx.db.venues.find(query):
        doc = CALENDAR.project(raw)
        if not doc or not manages(doc, ctx.account):
            continue
        for b in doc["bookings"].values():
            state = status(b, ts)
            cancel = state == "confirmed" and b.get("cancel_requested")
            if state == "requested" or cancel:
                yield notice("booking", "requests", b["id"], b["history"][-1]["at"],
                             title=doc["venue"]["name"], start=b["start"], venue=str(raw["_id"]),
                             state="cancel" if cancel else state, revision=b["revision"])


@router.get("")
async def inbox(ctx: Session, summary: bool = False):
    ts = millis()
    since = now() - timedelta(days=30)
    viewer = await ctx.db.users.find_one({"_id": ctx.uid}, {"inbox_read": 1})
    seen = set((viewer or {}).get("inbox_read", []))
    sources = [memberships(ctx, since), matches(ctx, ts), bookings(ctx, ts)]
    if not restricted(ctx.me):
        sources.extend([contacts(ctx, since), responses(ctx, ts), lessons_and_orders(ctx, ts)])
    items = [item for source in sources async for item in source if not summary or item["group"] != "sent"]
    items.sort(key=lambda item: item["at"], reverse=True)
    unread = 0
    for item in items:
        item["read"] = item["group"] == "sent" or item["id"] in seen
        unread += not item["read"]
    if summary:
        return {"unread": unread}
    return {"items": items, "unread": unread, "as_of": ts}


class Read(Input):
    ids: list[Annotated[str, Field(pattern=r"^[a-f0-9]{64}$")]] = Field(min_length=1, max_length=500)


@router.post("/read")
async def mark_read(body: Read, ctx: Session):
    # Merge concurrent reads by account. Mark exactly the displayed ids, never future arrivals.
    keys = list(dict.fromkeys(body.ids))
    merged = {"$concatArrays": [
        {"$filter": {"input": {"$ifNull": ["$inbox_read", []]}, "cond": {"$not": [{"$in": ["$$this", keys]}]}}},
        keys,
    ]}
    await ctx.db.users.update_one({"_id": ctx.uid}, [{"$set": {"inbox_read": {"$slice": [merged, -READ_LIMIT]}}}])
    return {"read": True}
