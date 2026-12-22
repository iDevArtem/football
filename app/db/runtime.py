"""A single writer owns bootstrap, Telegram polling and scheduled work."""
import asyncio
import logging
import os
from contextlib import suppress
from datetime import UTC, datetime
from time import monotonic
from uuid import uuid4

from pymongo.errors import DuplicateKeyError
from pymongo.write_concern import WriteConcern

logger = logging.getLogger(__name__)
LEASE = 60
RENEW = 10


class WriterLease:
    def __init__(self, db):
        self.collection = db.get_collection("footbo_runtime", write_concern=WriteConcern("majority", wtimeout=5000))
        self.owner = uuid4().hex
        self.until = 0
        self.task = None

    async def update(self, *, acquire=False):
        before = monotonic()
        query = {"_id": "writer"}
        if acquire:
            query["$expr"] = {"$lte": ["$until", "$$NOW"]}
        else:
            query.update(owner=self.owner, **{"$expr": {"$gt": ["$until", "$$NOW"]}})
        update = [{"$set": {"owner": self.owner, "until": {"$add": ["$$NOW", LEASE * 1000]}}}]
        if acquire:
            # $expr cannot be used for upsert. Seed once, never reset a live lease.
            try:
                await self.collection.update_one(
                    {"_id": "writer"}, {"$setOnInsert": {"until": datetime(1970, 1, 1, tzinfo=UTC)}}, upsert=True
                )
            except DuplicateKeyError:
                pass
        result = await self.collection.update_one(query, update)
        if not result.matched_count:
            raise RuntimeError("Footbolink writer unavailable. Check the active process or wait for lease expiry.")
        self.until = before + LEASE - RENEW

    async def start(self):
        await asyncio.wait_for(self.update(acquire=True), RENEW)
        self.task = asyncio.create_task(self._watch())

    async def _watch(self):
        while True:
            await asyncio.sleep(RENEW)
            try:
                if monotonic() + RENEW < self.until:
                    await asyncio.wait_for(self.update(), RENEW)
                    continue
            except Exception:
                logger.warning("Writer lease renewal failed")
                if monotonic() + 2 * RENEW < self.until:
                    continue
            # Stop polling, scheduled jobs and in-flight requests before another writer can start.
            logger.critical("Writer lease lost, stopping this process")
            os._exit(1)

    async def stop(self):
        if self.task:
            self.task.cancel()
            with suppress(asyncio.CancelledError):
                await self.task
            await self.collection.delete_one({"_id": "writer", "owner": self.owner})
