"""Opt-in API load test. Disposable local MongoDB, real auth, no Telegram or web browser."""
import asyncio
import os
from datetime import UTC, datetime, timedelta
from secrets import token_hex
from time import monotonic
from uuid import uuid4

import pytest
from bson import ObjectId
from httpx import ASGITransport, AsyncClient
from pymongo import AsyncMongoClient

from app.api.auth import create_access_token
from app.config.settings import Settings, get_settings
from app.db import mongo
from app.main import app
from app.ops.monitor import p95
from app.repositories.games import GameRepository
from test_live_api import local_mongo, command, send, prepare


@pytest.mark.skipif(os.getenv("FOOTBO_LOAD") != "1", reason="Explicit pilot benchmark")
@pytest.mark.asyncio
async def test_evening(local_mongo, monkeypatch):
    settings = Settings(_env_file=None, jwt_secret=token_hex(32), live_enabled=True, live_game_ids="*",
                        bot_token="", admin_telegram_ids="")
    monkeypatch.setitem(app.dependency_overrides, get_settings, lambda: settings)
    monkeypatch.setattr("app.api.routers.live.trigger_sync", lambda *_: None)
    connection = AsyncMongoClient("127.0.0.1", local_mongo, tz_aware=True)
    db = connection["load_" + uuid4().hex]
    monkeypatch.setattr(mongo, "_db", db)
    try:
        await mongo.ensure_schema(db)
        people = [{"_id": ObjectId(), "is_active": True, "display_name": f"Player {i}"} for i in range(200)]
        await db.users.insert_many(people)
        headers = [{"Authorization": "Bearer " + create_access_token(u["_id"], False, settings.jwt_secret)}
                   for u in people]
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://isolated") as client:
            games = []
            for n in range(10):
                client.headers.update(headers[150 + n])
                g = await GameRepository(db).create_game(
                    title=f"Football {n}", start_at=datetime.now(UTC) + timedelta(hours=1),
                    created_by=people[150 + n]["_id"], is_public=True,
                )
                await db.participants.insert_many([
                    {"game_id": g["_id"], "type": "player", "status": "confirmed", "position": j+1,
                     "user_id": people[n*15 + j]["_id"]} for j in range(15)
                ])
                path = "/games/" + str(g["_id"])
                snap = await prepare(client, path)
                live = path + "/live"
                games.append((live, await send(client, live, snap, "StartSession", pair=["A", "B"])))
            del client.headers["Authorization"]
            plan = await db.command("explain", {"find": "participants",
                "filter": {"game_id": ObjectId(g["_id"]), "status": "confirmed"}}, verbosity="executionStats")
            assert plan["executionStats"]["totalDocsExamined"] == 15
            reads, writes, sizes = [], [], []
            scores, seen = {}, {}
            start = monotonic()

            async def read(url, uid, params=None):
                before = monotonic()
                res = await client.get(url, headers=headers[uid], params=params)
                reads.append(round(1000 * (monotonic() - before), 2))
                assert res.is_success, res.text
                sizes.append(len(res.content))
                return res.json()

            async def viewer(i):
                n = i // 15
                await asyncio.sleep(i * 2.5 / 150)
                params = {}
                while monotonic() < start + 32:
                    data = await read(games[n][0], i, params)
                    params = {"after_version": data["version"], "view_revision": data["view_revision"]}
                    if not data.get("unchanged") and data["current_match"]["score"] == [1, 0]:
                        seen.setdefault(i, monotonic())
                    await asyncio.sleep(2.5 + (i % 5) * .1)

            async def browse(i):
                await asyncio.sleep((i - 160) * .25)
                for attempt in range(2):
                    if attempt:
                        await asyncio.sleep(20)
                    assert len(await read("/games/public", i)) == 10

            async def manage(n):
                url, state = games[n]
                await asyncio.sleep(3 + n * .15)
                for j in range(13):
                    if j == 4:
                        body = command(state, "RecordGoal", match_id=1, team_id="A")
                        scores[n] = monotonic()
                    else:
                        action = "PauseClock" if state["state"] == "running" else "ResumeClock"
                        body = command(state, action, clock="period")
                    before = monotonic()
                    res = await client.post(url + "/commands", headers=headers[150+n], json=body)
                    writes.append(round(1000 * (monotonic() - before), 2))
                    assert res.is_success, res.text
                    state = res.json()["snapshot"]
                    await asyncio.sleep(2)

            await asyncio.gather(*(viewer(i) for i in range(150)), *(manage(i) for i in range(10)),
                                 *(browse(i) for i in range(160, 200)))
            assert len(seen) == 150
            worst = max(round((t - scores[i // 15]) * 1000, 2) for i, t in seen.items())
            print({"reads": len(reads), "writes": len(writes), "p95_read_ms": p95(reads),
                   "p95_write_ms": p95(writes), "max_goal_ms": worst, "p95_response_bytes": p95(sizes)})
            assert p95(reads) <= 500 and p95(writes) <= 1000 and worst <= 4000
    finally:
        await connection.close()
