"""Training reminders and deadlines. No participant, location or payment details in Telegram."""

from html import escape

from app.config.settings import get_settings
from app.db import mongo
from app.repositories.training import refresh_calendar
from app.repositories.venues import stamp
from app.services.booking import uid
from app.services.community import Audience, paired, restricted
from app.services.delivery import deliver
from app.services.dm_notifications import notify_user_dm
from app.services.training import MIN, advance
from app.shared.contracts import oid


def reminders(doc, now):
    for item in [*doc["lessons"].values(), *doc["orders"].values()]:
        if item["state"] not in ("open", "confirmed"):
            continue
        if now < item["start"] <= now + 60 * MIN and item.get("reminded") != item["start"]:
            item["reminded"] = item["start"]
            players = [item["client"]] if "client" in item else [
                k for k, p in item["players"].items() if p["state"] == "main"
            ]
            for actor in [doc["_id"], *players]:
                doc["outbox"][actor] = uid()


async def training_job(bot):
    db = mongo.get_db()
    now = stamp()
    url = escape(get_settings().webapp_url.rstrip("/") + "/training?tab=mine")
    pending = {"$or": [{"due": {"$lte": now}}, {"outbox": {"$ne": {}}}]}
    async for doc in db.football_training.find(pending):
        owner = doc["_id"]
        before = (dict(doc["outbox"]), doc.get("due"))
        advance(doc, now)
        reminders(doc, now)
        refresh_calendar(doc, now)
        if before != (doc["outbox"], doc["due"]):
            result = await db.football_training.replace_one(
                {"_id": owner, "version": doc["version"]}, {**doc, "version": doc["version"] + 1}
            )
            if not result.matched_count:
                continue
        for actor, tag in doc["outbox"].items():
            field = "outbox." + actor
            match = {"_id": owner, field: tag}

            async def send():
                if not await db.users.find_one(
                    {"_id": oid(actor), "training_alerts": True, "bot_started": True}, {"_id": 1}
                ):
                    return True
                ctx = Audience(db)
                await ctx.load([oid(owner), oid(actor)])
                a, b = ctx.users[oid(owner)], ctx.users[oid(actor)]
                if not (b and not restricted(b) and (owner == actor or paired(a, b))):
                    return True
                if not await db.football_training.find_one(match, {"_id": 1}):
                    return True
                return await notify_user_dm(bot, db, oid(actor),
                                            f'Тренировки и услуги · изменения или начало в течение часа. '
                                            f'<a href="{url}">Открыть расписание</a>')

            if await deliver(db, "training", owner, actor, tag, send):
                await db.football_training.update_one(match, {"$unset": {field: ""}, "$inc": {"version": 1}})
