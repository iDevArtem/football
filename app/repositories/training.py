"""One Footbolink calendar per provider. A version protects attendance, passes and orders together."""

from fastapi import HTTPException
from pymongo.errors import DuplicateKeyError

from app.footbolink import CALENDAR
from app.services.booking import uid
from app.services.training import MIN, advance, schedule
from app.shared.capacity import check_capacity
from app.shared.contracts import check, digest, oid


def initial(owner):
    return {
        "_id": owner, "version": 0, "profile": None, "checks": {}, "offers": {},
        "lessons": {}, "tickets": {}, "orders": {}, "outbox": {}, "receipts": {}, "rents": [],
    }


def rent_id(reference):
    return reference["venue"] + "/" + reference["booking"]


def refresh_calendar(doc, now):
    active = list(schedule(doc, now))
    doc["rents"] = [rent_id(x["rental"]) for x in active if x.get("rental")]
    check(len(set(doc["rents"])) == len(doc["rents"]), "Бронь уже связана", 409)
    limits = {"requested": "start", "held": "until", "performed": "deadline"}
    due = [o[limits[o["state"]]] for o in doc["orders"].values() if o["state"] in limits]
    for o in doc["orders"].values():
        if o["state"] in ("held", "confirmed", "performed"):
            until = doc["checks"].get(o["terms"]["category"], {}).get("until")
            if until and until > now:
                due.append(until)
    reminders = [x["start"] - 60 * MIN for x in active if x["state"] in ("open", "confirmed")
                 and x["start"] > now and x.get("reminded") != x["start"]]
    doc["due"] = min(due + reminders, default=None)
    return due


async def guard_rental(db, rental, user, start, end, now):
    """Fence venue changes until the provider CAS finishes, even on standalone MongoDB."""
    vid, bid = oid(rental["venue"]), rental["booking"]
    raw = await db.venues.find_one({"_id": vid})
    view = CALENDAR.require(raw)
    b = view["bookings"].get(bid)
    check(b and b["owner"] == user and b["space"] in view["spaces"], "Бронь недоступна", 404)
    check(b["state"] == "confirmed" and not b.get("game") and not b.get("cancel_requested")
          and (b["start"], b["end"]) == (start, end),
          "Нужна подтверждённая свободная бронь на это же время", 409)
    token = uid()
    field = "training_guards." + bid
    until = now + 30_000
    saved = await db.venues.update_one(
        {"_id": vid, "version": raw["version"],
         "$or": [{field: {"$exists": False}}, {field + ".until": {"$lte": now}}]},
        {"$set": {field: {"token": token, "until": until}}, "$inc": {"version": 1}},
    )
    check(saved.matched_count, "Бронь меняется, повторите запрос", 409)
    return vid, field, token, until


async def guard_venue_change(db, raw, ids, now):
    if not ids:
        return
    guards = raw.get("training_guards", {})
    check(all(guards.get(bid, {}).get("until", 0) <= now for bid in ids), "Бронь меняется", 409)
    refs = [str(raw["_id"]) + "/" + bid for bid in ids]
    linked = await db.football_training.find_one({"rents": {"$in": refs}}, {"_id": 1})
    check(not linked, "Сначала перенесите или отмените связанную тренировку или услугу.", 409)


async def write(db, owner, actor, intent, body, change):
    token = digest([actor, body.key])
    signature = digest([intent, body.model_dump()])
    col = db.football_training
    if not await col.find_one({"_id": owner}, {"_id": 1}):
        check(actor == owner and intent in ("new", "profile"), "Запись недоступна", 404)
        try:
            await col.insert_one(initial(owner))
        except DuplicateKeyError:
            pass
    for _ in range(6):
        cursor = await col.aggregate([{"$match": {"_id": owner}}, {"$set": {"now": {"$toLong": "$$NOW"}}}])
        doc = await anext(cursor)
        now = doc.pop("now")
        receipt = doc["receipts"].get(token)
        if receipt:
            check(receipt["hash"] == signature, "Ключ уже использован", 409)
            return receipt["result"]
        advance(doc, now)
        deadlines = [o[k] for o in doc["orders"].values() for k in ["until", "deadline"]
                     if o.get(k, 0) > now and o["state"] in ("held", "performed")]
        leases = []

        async def bind(reference, start, end):
            if reference:
                leases.append(await guard_rental(db, reference, actor, start, end, now))

        try:
            result = await change(doc, now, bind)
            doc["receipts"][token] = {"hash": signature, "result": result}
            due = refresh_calendar(doc, now)
            deadlines.extend(lease[3] for lease in leases)
            deadlines.extend(due)
            deadlines.extend(x["start"] for x in schedule(doc, now) if x["start"] > now)
            query = {"_id": owner, "version": doc["version"]}
            if deadlines:
                query["$expr"] = {"$lt": [{"$toLong": "$$NOW"}, min(deadlines)]}
            doc["version"] += 1
            check_capacity("football_training", doc, "Архив заполнен. Обратитесь к администратору.",
                           update=intent not in ("new", "offer", "request", "ticket"))
            try:
                if (await col.replace_one(query, doc)).matched_count:
                    return result
            except DuplicateKeyError as exc:
                raise HTTPException(409, "Бронь уже связана") from exc
        finally:
            for vid, field, tag, _ in leases:
                await db.venues.update_one(
                    {"_id": vid, field + ".token": tag},
                    {"$unset": {field: ""}, "$inc": {"version": 1}},
                )
    raise HTTPException(409, "Расписание изменилось, повторите запрос")

