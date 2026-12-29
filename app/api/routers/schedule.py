"""Personal non-game dates. Games retain their own access rules in /games/my."""

from fastapi import APIRouter

from app.api.routers.community import Session, millis
from app.footbolink import CALENDAR
from app.services.training import order_state
from app.shared.availability import status

router = APIRouter(tags=["schedule"])


async def personal_training(db, actor, now):
    def upcoming(source, condition, *fields):
        rows = {"$filter": {"input": {"$objectToArray": "$" + source}, "as": "x", "cond": {
            "$and": [{"$gt": ["$$x.v.end", now]}, condition],
        }}}
        return {"$map": {"input": rows, "as": "x", "in": {
            key: "$$x.v." + key for key in ("id", "start", "end", "state", *fields)
        }}}

    member = "$$x.v.players." + actor + ".state"
    lessons = upcoming("lessons", {"$in": [member, ["main", "reserve"]]}, "title")
    lessons["$map"]["in"]["entry"] = member
    orders = upcoming("orders", {"$eq": ["$$x.v.client", actor]}, "until", "deadline", "rental")
    orders["$map"]["in"]["terms"] = {"title": "$$x.v.terms.title", "category": "$$x.v.terms.category"}
    cursor = await db.football_training.aggregate([
        {"$match": {"_id": {"$ne": actor}}},
        {"$project": {"lessons": lessons, "orders": orders, "checks": 1}},
        {"$match": {"$or": [{"lessons.0": {"$exists": True}}, {"orders.0": {"$exists": True}}]}},
    ])
    async for doc in cursor:
        for lesson in doc["lessons"]:
            if lesson["state"] in ("open", "running"):
                yield {"kind": "lesson", **lesson}
        for order in doc["orders"]:
            state = order_state(doc, order, now)
            if state in ("requested", "held", "confirmed", "disputed"):
                yield {
                    "kind": "order", "id": order["id"], "title": order["terms"]["title"],
                    "category": order["terms"]["category"], "start": order["start"], "end": order["end"],
                    "state": state, "rental": order.get("rental"),
                }


@router.get("/schedule")
async def schedule(ctx: Session):
    actor, now = str(ctx.uid), millis()
    rows = [row async for row in personal_training(ctx.db, actor, now)]
    async for venue in await CALENDAR.booking_rows(ctx.db.venues, actor, schedule_at=now):
        for booking in venue["bookings"]:
            state = status(booking, now)
            if state in ("requested", "held", "confirmed"):
                rows.append({
                    "kind": "booking", "venue": str(venue["_id"]), "title": venue["name"],
                    "id": booking["id"], "state": state, "start": booking["start"], "end": booking["end"],
                    "game": booking.get("game"), "cancel_requested": bool(booking.get("cancel_requested")),
                })
    return sorted(rows, key=lambda row: row["start"])
