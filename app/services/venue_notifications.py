"""Deliver private calendar changes only after an explicit opt-in, outside calendar writes."""

from html import escape

from app.config.settings import get_settings
from app.db import mongo
from app.footbolink import CALENDAR
from app.services.delivery import deliver
from app.services.dm_notifications import notify_user_dm
from app.shared.contracts import oid


async def venue_job(bot):
    db = mongo.get_db()
    base = escape(get_settings().webapp_url.rstrip("/"))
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
                    bot, db, oid(actor),
                    f'Изменения в календаре площадки. <a href="{base}/venues/{doc["_id"]}">Проверить бронирования</a>',
                )

            if await deliver(db, "venue", doc["_id"], actor, tag, send):
                await db.venues.update_one(
                    {"_id": doc["_id"], field: tag}, {"$unset": {field: ""}, "$inc": {"version": 1}}
                )
