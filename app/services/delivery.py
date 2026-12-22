"""Durable retry state for private reminders. The source keeps its tag until acknowledgement."""
import asyncio
import logging
from datetime import UTC, datetime, timedelta
from random import uniform
from uuid import uuid4

from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.footbolink import PRODUCT
from app.shared.contracts import digest

logger = logging.getLogger(__name__)
MAX_ATTEMPTS = 6
LEASE_SECONDS = 90


async def deliver(db, kind, resource, actor, tag, send):
    """True means the current tag may be cleared (sent, superseded or no consent)."""
    jobs = db.football_deliveries
    identity = digest([PRODUCT, kind, str(resource), str(actor), str(tag)])
    now = datetime.now(UTC)
    try:
        await jobs.update_one({"_id": identity}, {"$setOnInsert": {
            "kind": kind, "created": now, "state": "pending", "due": now, "attempts": 0,
            "erase_at": now + timedelta(days=30),
        }}, upsert=True)
    except DuplicateKeyError:
        pass
    token = uuid4().hex
    claim = await jobs.find_one_and_update(
        {"_id": identity, "state": "pending", "due": {"$lte": now}, "attempts": {"$lt": MAX_ATTEMPTS}},
        {"$set": {"due": now + timedelta(seconds=LEASE_SECONDS), "lease": token}, "$inc": {"attempts": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if not claim:
        await jobs.update_one(
            {"_id": identity, "state": "pending", "due": {"$lte": now}, "attempts": {"$gte": MAX_ATTEMPTS}},
            {"$set": {"state": "failed"}, "$unset": {"erase_at": ""}},
        )
        return bool(await jobs.find_one({"_id": identity, "state": "done"}, {"_id": 1}))
    try:
        ok = await asyncio.wait_for(send(), timeout=60)
    except Exception as exc:
        logger.warning("Reminder %s failed (%s)", kind, type(exc).__name__)
        ok = False
    finished = datetime.now(UTC)
    attempt = claim["attempts"]
    update = {"$unset": {"lease": ""}}
    if ok:
        update["$set"] = {"state": "done", "erase_at": finished + timedelta(days=7)}
    elif attempt >= MAX_ATTEMPTS:
        update["$set"] = {"state": "failed"}
        update["$unset"]["erase_at"] = ""
        logger.error("Reminder %s exhausted retries, job=%s", kind, identity)
    else:
        delay = 60 * 2 ** (attempt - 1) + uniform(0, 15)
        update["$set"] = {"due": finished + timedelta(seconds=delay)}
    saved = await jobs.update_one({"_id": identity, "lease": token}, update)
    return bool(ok and saved.matched_count)
