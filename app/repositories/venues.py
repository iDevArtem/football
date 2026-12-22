"""One versioned calendar aggregate per complex, including receipts and notification intent."""

from datetime import UTC, datetime

from bson import BSON
from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from app.db import mongo
from app.footbolink import CALENDAR
from app.repositories.training import guard_venue_change
from app.shared.calendars import CalendarScope
from app.shared.contracts import check, digest, oid


def stamp():
    return int(datetime.now(UTC).timestamp() * 1000)


class VenueRepository:
    """A server-selected application shares one physical calendar and version with other writers."""

    def __init__(self, calendar: CalendarScope):
        self.calendar = calendar

    async def read(self, db, vid, session=None):
        doc = await db.venues.find_one({"_id": oid(vid)}, session=session)
        return self.calendar.require(doc)

    async def create(self, db, user, key, venue):
        check(user.get("is_super_admin"))
        # Preserve original Footbolink creation receipts. Other applications have distinct keys.
        identity = [str(user["_id"]), key]
        token = digest(identity if self.calendar.legacy else [self.calendar.product, *identity])
        doc = {
            **self.calendar.initial(venue),
            "config": 1,
            "version": 1,
            "creation": token,
            "initial": digest(venue),
        }
        try:
            await db.venues.insert_one(doc)
        except DuplicateKeyError:
            doc = await db.venues.find_one({"creation": token})
            self.calendar.require(doc)
            check(doc["initial"] == digest(venue), "Повтор с другими параметрами", 409)
        return {"id": str(doc["_id"])}

    async def write(self, db, vid, user, scope, body, change):
        """Replay by actor and key. Never commit a stale view, even without MongoDB transactions."""
        token = digest([str(user["_id"]), body.key])
        fingerprint = digest([scope, body.model_dump()])

        async def attempt(session):
            # Read the database clock with the same snapshot as the calendar.
            cursor = await db.venues.aggregate(
                [{"$match": {"_id": oid(vid)}}, {"$set": {"db_now": {"$toLong": "$$NOW"}}}], session=session
            )
            doc = await anext(cursor, None)
            view = self.calendar.require(doc)
            receipt = view["receipts"].get(token)
            if receipt:
                check(receipt["hash"] == fingerprint, "Этот ключ уже использован с другими параметрами", 409)
                return receipt["result"]
            now = doc.pop("db_now")
            deadlines = [
                b["until"] for b in doc["bookings"].values() if b["state"] == "held" and b["until"] > now
            ]
            result = await change(view, now, session)
            if self.calendar == CALENDAR and (
                scope == "reserve" and body.plan.move
                or scope.startswith("booking:") and body.action in ("link", "cancel")
            ):
                await guard_venue_change(db, doc, result["ids"], now)
            view["receipts"][token] = {"hash": fingerprint, "result": result}
            self.calendar.merge(doc, view)
            query = {"_id": doc["_id"], "version": doc["version"]}
            doc["version"] += 1
            size_limit = 13_000_000 if scope == "reserve" else 15_500_000
            check(len(BSON.encode(doc)) < size_limit, "Архив объекта заполнен. Обратитесь к администратору.", 409)
            # Do not commit after crossing a payment deadline while computing the update.
            deadlines.extend(
                b["until"] for b in doc["bookings"].values() if b["state"] == "held" and b["until"] > now
            )
            if deadlines:
                query["$expr"] = {"$lt": [{"$toLong": "$$NOW"}, min(deadlines)]}
            updated = await db.venues.replace_one(query, doc, session=session)
            return result if updated.matched_count else None

        for _ in range(6):
            if mongo.transactions:
                async with db.client.start_session() as session:
                    result = await session.with_transaction(attempt)
            else:
                result = await attempt(None)
            if result is not None:
                return result
        raise HTTPException(409, "Календарь изменился. Повторите запрос.")
