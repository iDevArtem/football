"""Deliver private calendar changes only after an explicit opt-in, outside calendar writes."""

from app.db import mongo
from app.footbolink import CALENDAR
from app.services.delivery import deliver
from app.services.dm_notifications import MiniAppLink, notify_user_dm
from app.shared.contracts import oid


def booking_link(venue, tag):
    path = f"/venues/{venue}?tab=bookings"
    if tag.startswith("personal:"):
        return MiniAppLink("Мои брони", f"rental_{venue}", path + "&player=1")
    if tag.startswith("work:"):
        return MiniAppLink("Журнал броней", f"venue_work_{venue}", path + "&work=1")
    # Legacy batches and simultaneous changes may include both personal and managed bookings.
    return MiniAppLink("Проверить бронирования", f"bookings_{venue}", path)


async def venue_job(bot):
    db = mongo.get_db()
    prefix = CALENDAR.channel + "."
    pending = {"$exists": True, "$ne": {}}
    query = {"$or": [
        {prefix + "outbox": pending},
        {"channels": {"$exists": False}, "outbox": pending},
    ]}
    async for doc in db.venues.find(query, {"outbox": 1, prefix + "outbox": 1}):
        legacy = "channels" not in doc
        path = "" if legacy else prefix
        channel = doc if legacy else doc["channels"][CALENDAR.product]
        for actor, tag in channel["outbox"].items():
            field = path + "outbox." + actor
            match = {"_id": doc["_id"], field: tag, path + "alerts": actor}
            if legacy:
                match["channels"] = {"$exists": False}
            async def send():
                if not await db.venues.find_one(match, {"_id": 1}):
                    return True
                return await notify_user_dm(
                    bot, db, oid(actor), "Изменения в календаре площадки.",
                    link=booking_link(doc["_id"], tag),
                )

            if await deliver(db, "venue", doc["_id"], actor, tag, send):
                await db.venues.update_one(
                    {"_id": doc["_id"], field: tag}, {"$unset": {field: ""}, "$inc": {"version": 1}}
                )
