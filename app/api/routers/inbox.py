"""Live notifications for the signed-in player. Never copy another player's inbox or outbox."""

from datetime import timedelta
from typing import Annotated, Literal

from fastapi import APIRouter
from pydantic import Field

from app.services.field import active_search, player_entry, public_suggestions
from app.api.routers.community import Session, dt, millis, terms
from app.footbolink import CALENDAR
from app.repositories.club_memberships import request_stamp
from app.services import training
from app.services.club_permissions import can_manage_requests
from app.repositories.games import EDITABLE_REGISTRATION_STATUSES
from app.services.game_registration import GATHERING
from app.services.community import now, paired, permitted, restricted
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


async def contacts(ctx, since, summary=False):
    rows = await ctx.db.contacts.find({"$and": [
        {"$or": [{"sender": ctx.uid}, {"recipient": ctx.uid}]},
        {"$or": [
            {"state": "pending", "expires": {"$gt": now()}, **({"recipient": ctx.uid} if summary else {})},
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


async def suggestions(ctx, summary=False):
    actor = str(ctx.uid)
    states = ["rejected"] if summary else ["pending", "rejected"]
    rows = [player_entry(u) async for u in ctx.db.users.find({
        **active_search(),
        "$or": [{"_id": ctx.uid}, {f"looking_for_game.suggestions.{actor}.state": {"$in": states}}],
    }, {"looking_for_game": 1})]
    await ctx.load([r["owner"] for r in rows] + [
        oid(key) for r in rows if r["owner"] == ctx.uid for key, x in r["responses"].items()
        if x["state"] == "pending"
    ])
    for row in rows:
        if not ctx.visible(ctx.me, row):
            continue
        target = str(row["_id"])
        info = dict(title=row["description"], start=row["start"], area=row["area"],
                    city=row["city"], expires=row["expires"], price=row["price"], payer=row["payer"])
        if row["owner"] == ctx.uid:
            games = {} if summary else await public_suggestions(ctx, row)
            for key, reply in row["responses"].items():
                if reply["state"] != "pending":
                    continue
                other = ctx.users.get(oid(key))
                if paired(ctx.me, other) and ctx.visible(other, row):
                    yield notice("reply", "requests", target, stamp(reply["at"]), revision=reply["key"],
                                 key=reply["key"], name=ctx.response_name(ctx.me, other),
                                 invited_game=games.get(key), **info)
        else:
            reply = row["responses"][actor]
            state = reply["state"]
            owner = ctx.users[row["owner"]]
            yield notice("suggestion", "sent" if state == "pending" else "updates", target, stamp(reply["at"]),
                         revision=[reply["key"], state], state=state, key=reply["key"],
                         name=(owner.get("community") or {}).get("alias", "Игрок"), **info)


async def memberships(ctx, since, summary=False):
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
    users = {} if summary else {u["_id"]: u async for u in ctx.db.users.find(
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


async def matches(ctx, ts, since):
    # Reminders are projected from current personal roster places, never public game listings.
    people = await ctx.db.participants.find({
        "user_id": ctx.uid, "type": "player", "status": {"$in": ["confirmed", "reserve"]},
    }, {"game_id": 1, "status": 1, "created_at": 1, "joined_at": 1, "place_changed_at": 1}).to_list()
    places = {p["game_id"]: p for p in people}
    if not places:
        return
    async for game in ctx.db.games.find({
        "_id": {"$in": list(places)},
        "$or": [
            {"status": {"$in": EDITABLE_REGISTRATION_STATUSES}, "start_at": {"$gt": dt(ts)}},
            {"status": "cancelled", "cancelled_at": {"$gte": since}},
        ],
    }, {"title": 1, "start_at": 1, "status": 1, "cancelled_at": 1,
        "previous_start_at": 1, "rescheduled_at": 1, "confirmed_at": 1}):
        place = places[game["_id"]]
        start = stamp(game["start_at"])
        if game["status"] == "cancelled":
            yield notice("match", "updates", str(game["_id"]), stamp(game["cancelled_at"]),
                         title=game["title"], start=start, state="cancelled", revision="cancelled")
            continue
        # One current notice per match. A later change or the 24h reminder
        # replaces the previous version, including a return from reserve.
        reminder = start - DAY if game["status"] not in GATHERING and start - DAY <= ts else 0
        at = reminder
        changes = {}
        moved = game.get("rescheduled_at")
        joined = place.get("joined_at") or place.get("created_at")
        if moved and game.get("previous_start_at") and (not joined or moved >= joined) and stamp(moved) > reminder:
            changes["previous_start"] = stamp(game["previous_start_at"])
            at = stamp(moved)
        changed = place.get("place_changed_at")
        if changed and stamp(changed) > reminder:
            changes["place_changed"] = True
            at = max(at, stamp(changed))
        confirmed = game.get("confirmed_at")
        if confirmed and (not joined or confirmed >= joined) and stamp(confirmed) >= at:
            at = stamp(confirmed)
            changes["game_confirmed"] = True
        if at:
            revision = [str(place["_id"]), place["status"]]
            if changes.get("game_confirmed"):
                revision.append("game_confirmed")
            if changes:
                revision.append(start)
            yield notice("match", "updates", str(game["_id"]), at, title=game["title"],
                         start=start, state=place["status"], revision=revision, **changes)


InboxScope = Literal["all", "player", "work"]


async def lessons_and_orders(ctx, ts, scope: InboxScope):
    actor = str(ctx.uid)
    # Only pull future direct invitations and the viewer's own orders from the per-provider documents.
    invitations = {"$filter": {"input": {"$objectToArray": "$lessons"}, "as": "lesson", "cond": {"$and": [
        {"$eq": ["$$lesson.v.state", "open"]}, {"$gt": ["$$lesson.v.start", ts]},
        {"$in": [actor, "$$lesson.v.invited"]},
    ]}}}
    if scope == "work":
        invitations = {"$literal": []}
    orders = {"$filter": {"input": {"$objectToArray": "$orders"}, "as": "order", "cond": {"$or": [
        {"$and": [scope != "player", {"$eq": ["$_id", actor]}, {"$eq": ["$$order.v.state", "requested"]}]},
        {"$and": [scope != "work", {"$eq": ["$$order.v.client", actor]},
                  {"$in": ["$$order.v.state", ["held", "performed"]]}]},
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
    async for doc in await CALENDAR.booking_rows(ctx.db.venues, str(ctx.uid), requests_at=ts):
        for b in doc["bookings"]:
            yield notice("booking", "requests", b["id"], b["at"],
                         title=doc["name"], start=b["start"], venue=str(doc["_id"]),
                         state="cancel" if b["state"] == "confirmed" else b["state"], revision=b["revision"])


@router.get("")
async def inbox(ctx: Session, summary: bool = False, field: bool = False, scope: InboxScope = "all"):
    ts = millis()
    since = now() - timedelta(days=30)
    viewer = await ctx.db.users.find_one({"_id": ctx.uid}, {"inbox_read": 1})
    seen = set((viewer or {}).get("inbox_read", []))
    sources = []
    if scope != "work":
        sources.extend([memberships(ctx, since, summary), matches(ctx, ts, since)])
        if not restricted(ctx.me):
            sources.extend([contacts(ctx, since, summary), suggestions(ctx, summary)])
    if scope != "player":
        sources.append(bookings(ctx, ts))
    if not restricted(ctx.me):
        sources.append(lessons_and_orders(ctx, ts, scope))
    items = []
    unread = 0
    latest = None
    for source in sources:
        async for item in source:
            item["read"] = item["group"] == "sent" or item["id"] in seen
            unread += not item["read"]
            if not summary:
                items.append(item)
            elif (field and not item["read"] and item["kind"] == "match"
                  and (item["state"] == "cancelled" or item.get("previous_start") or item.get("place_changed"))
                  and (not latest or item["at"] > latest["at"])):
                latest = item
    if summary:
        return {"unread": unread, "match": latest} if latest else {"unread": unread}
    items.sort(key=lambda item: item["at"], reverse=True)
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
