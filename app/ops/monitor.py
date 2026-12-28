"""Bounded process metrics. No tokens, user identifiers, URLs or request bodies."""
import re
from collections import deque
from math import ceil
from time import monotonic

from fastapi import Depends
from fastapi.responses import JSONResponse

from app.api.dependencies import require_admin
from app.db import mongo
from app.shared.capacity import LIMITS, warning_bytes

LIVE = re.compile(r"/games/[0-9a-fA-F]{24}/live/?")
samples = deque(maxlen=20000)


def p95(items):
    return sorted(items)[ceil(len(items) * 0.95) - 1] if items else 0


class Traffic:
    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http":
            return await self.app(scope, receive, send)
        path = scope["path"]
        kind = "write" if scope["method"] != "GET" else "live" if LIVE.fullmatch(path) else "read"
        if getattr(scope["app"].state, "role", "writer") == "reader" and not (
            kind == "live" or scope["method"] == "GET" and path in ("/health", "/ops/status")
        ):
            return await JSONResponse({"detail": "Только просмотр LIVE"}, 405)(scope, receive, send)
        start = monotonic()
        size, status = 0, 500

        async def measure(message):
            nonlocal size, status
            if message["type"] == "http.response.start":
                status = message["status"]
            elif message["type"] == "http.response.body":
                size += len(message.get("body", b""))
            await send(message)

        try:
            await self.app(scope, receive, measure)
        finally:
            if path not in ("/health", "/ops/status"):
                elapsed = round((monotonic() - start) * 1000, 2)
                samples.append((start, kind, elapsed, size, status))


async def capacity_report(db):
    result = {}
    for name, limit in LIMITS.items():
        threshold = warning_bytes(name)
        cursor = await db[name].aggregate([
            {"$project": {"bytes": {"$bsonSize": "$$ROOT"}}},
            {"$group": {"_id": None, "max_bytes": {"$max": "$bytes"},
                        "warning_count": {"$sum": {"$cond": [{"$gte": ["$bytes", threshold]}, 1, 0]}}}},
            {"$unset": "_id"},
        ])
        counts = await anext(cursor, {"max_bytes": 0, "warning_count": 0})
        result[name] = {**counts, "limit_bytes": limit, "warning_bytes": threshold}
    return result


async def status(_admin=Depends(require_admin), capacity: bool = False):
    db = mongo.get_db()
    rows = [r for r in samples if r[0] >= monotonic() - 300]
    result = {}
    for kind in ("read", "live", "write"):
        calls = [r for r in rows if r[1] == kind]
        result[kind] = {"count": len(calls), "p95_ms": p95([r[2] for r in calls]),
                        "p95_bytes": p95([r[3] for r in calls]),
                        "errors": sum(r[4] >= 500 for r in calls)}
    jobs = db.football_deliveries
    oldest = await jobs.find_one({"state": "pending"}, sort=[("created", 1)])
    report = {"requests": result, "transactions": mongo.transactions,
              "deliveries": {"oldest_pending": oldest["created"] if oldest else None,
                             "failed": await jobs.count_documents({"state": "failed"})}}
    if capacity:
        report["capacity"] = await capacity_report(db)
    return report
