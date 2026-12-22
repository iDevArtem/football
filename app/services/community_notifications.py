"""Opt-in community digest. Resolve visibility at delivery time, including quiet hours."""

from datetime import timedelta
from html import escape
from zoneinfo import ZoneInfo

from app.config.settings import get_settings
from app.db import mongo
from app.services.community import Audience, matches, now, permitted, restricted
from app.services.delivery import deliver
from app.services.dm_notifications import notify_user_dm
from app.shared.contracts import oid


async def has_news(ctx, user, since):
    uid = user["_id"]
    card = user["community"]
    db = ctx.db
    stamp = int(now().timestamp() * 1000)
    if card.get("alerts"):
        async for row in db.contacts.find(
            {"recipient": uid, "state": "pending", "expires": {"$gt": now()}, "at": {"$gt": since}}
        ):
            await ctx.load([row["sender"]])
            if await permitted(ctx, row) is not None:
                return True
        async for row in db.calls.find(
            {
                "expires": {"$gt": stamp},
                "updated": {"$gt": since},
                "cancelled": {"$ne": True},
                "hidden": {"$ne": True},
            }
        ):
            if row["owner"] == uid:
                for other, item in row["responses"].items():
                    if item["at"] > since and item["state"] == "pending":
                        await ctx.load([oid(other)])
                        person = ctx.users[oid(other)]
                        if person and ctx.visible(person, row):
                            return True
            else:
                item = row["responses"].get(str(uid))
                if item and item["state"] in ("accepted", "rejected") and item["at"] > since:
                    await ctx.load([row["owner"]])
                    if ctx.visible(user, row):
                        return True
    if card.get("call_alerts"):
        async for row in db.calls.find(
            {
                "expires": {"$gt": stamp},
                "at": {"$gt": since},
                "cancelled": {"$ne": True},
                "hidden": {"$ne": True},
                "owner": {"$ne": uid},
            }
        ):
            if not matches(row, city=card["city"]) or (
                row["position"] and row["position"] != card["position"]
            ):
                continue
            if card.get("available") and not matches(card, start=row["start"], end=row["end"]):
                continue
            await ctx.load([row["owner"]])
            if (
                ctx.visible(user, row)
                and sum(r["state"] in ("joined", "accepted", "joining") for r in row["responses"].values())
                < row["places"]
            ):
                return True
    return False


async def community_job(bot):
    db = mongo.get_db()
    settings = get_settings()
    stamp = now()
    await db.calls.update_many(
        {"expires": {"$lte": int(stamp.timestamp() * 1000)}, "expired": {"$ne": True}},
        {"$set": {"expired": True}},
    )
    if not 9 <= stamp.astimezone(ZoneInfo(settings.default_timezone)).hour < 21:
        return
    query = {
        "bot_started": True,
        "is_active": {"$ne": False},
        "$or": [{"community.alerts": True}, {"community.call_alerts": True}],
    }
    async for account in db.users.find(query, {"community_digest": 1}):
        uid = account["_id"]
        ctx = Audience(db)
        await ctx.load([uid])
        user = ctx.users[uid]
        if not user or restricted(user):
            continue
        since = account.get("community_digest", stamp - timedelta(days=1))
        news = await has_news(ctx, user, since)
        match = {"_id": uid, "community_digest": account.get("community_digest")}
        if news:
            async def send():
                if not await db.users.find_one({**query, **match}, {"_id": 1}):
                    return True
                link = escape(settings.webapp_url.rstrip("/") + "/cabinet/community")
                return await notify_user_dm(
                    bot, db, uid, f'Новые события в футбольном сообществе. <a href="{link}">Открыть</a>'
                )

            if not await deliver(db, "community", uid, uid, account.get("community_digest"), send):
                continue
        await db.users.update_one(match, {"$set": {"community_digest": stamp}})
