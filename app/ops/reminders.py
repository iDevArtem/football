"""Inspect exhausted jobs in the writer console. Retrying never sends a message directly."""
import asyncio
import re
import sys
from datetime import UTC, datetime, timedelta

from pymongo import AsyncMongoClient

from app.config.settings import get_settings


async def retry(db, identity):
    if not re.fullmatch(r"[0-9a-f]{64}", identity):
        raise ValueError("Expected job ID")
    now = datetime.now(UTC)
    result = await db.football_deliveries.update_one(
        {"_id": identity, "state": "failed"},
        {"$set": {"state": "pending", "due": now, "attempts": 0, "erase_at": now + timedelta(days=30)},
         "$inc": {"requeues": 1}},
    )
    return bool(result.matched_count)


async def main():
    settings = get_settings()
    if settings.footbo_role != "writer":
        raise SystemExit("Use the writer console")
    client = AsyncMongoClient(settings.mongo_url, serverSelectionTimeoutMS=5000)
    try:
        db = client.get_default_database(settings.mongo_db_name)
        if db.name in {"admin", "config", "local"}:
            db = client[settings.mongo_db_name]
        if sys.argv[1:] == ["list"]:
            async for job in db.football_deliveries.find({"state": "failed"}).sort("created", 1).limit(100):
                print(job["_id"], job["kind"], job["created"], job["attempts"])
        elif len(sys.argv) == 3 and sys.argv[1] == "retry":
            if not await retry(db, sys.argv[2]):
                raise SystemExit("No matching failed job")
            print("Queued for eligibility check")
        else:
            raise SystemExit("Use list or retry JOB_ID")
    finally:
        await client.close()


if __name__ == "__main__":
    asyncio.run(main())
