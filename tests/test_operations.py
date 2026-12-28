import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from bson import ObjectId
from pymongo import AsyncMongoClient

from app.db import mongo
from app.db.runtime import WriterLease
from app.repositories.club_memberships import ClubMembershipRepository, LastOwnerError
from test_venues import instance
from test_live_api import env, local_mongo, prepare, send

pytestmark = pytest.mark.asyncio


@pytest_asyncio.fixture
async def db(instance):
    client = AsyncMongoClient("127.0.0.1", instance[0], directConnection=True, tz_aware=True)
    try:
        yield client["ops_" + str(ObjectId())]
    finally:
        await client.close()


async def test_one_writer_and_compatible_schema(db):
    a, b = WriterLease(db), WriterLease(db)
    await a.start()
    try:
        with pytest.raises(RuntimeError, match="writer"):
            await b.start()
        with pytest.raises(RuntimeError, match="schema"):
            await mongo.ensure_schema(db, reader=True)
        await mongo.ensure_schema(db)
        await mongo.ensure_schema(db)
        await mongo.ensure_schema(db, reader=True)
        await db.footbo_runtime.update_one({"_id": "schema"}, {"$set": {"version": 100}})
        with pytest.raises(RuntimeError, match="Unknown"):
            await mongo.ensure_schema(db)
    finally:
        await a.stop()
    await b.start()
    await b.stop()


async def test_owners_cannot_leave_together(db):
    club = ObjectId()
    a, b = ObjectId(), ObjectId()
    repo = ClubMembershipRepository(db)
    await db.club_memberships.insert_many([
        {"club_id": club, "user_id": uid, "status": "active", "roles": ["owner"]} for uid in (a, b)
    ])
    result = await asyncio.gather(repo.remove_member(club, a), repo.update_roles(club, b, ["player"]),
                                  return_exceptions=True)
    assert sum(isinstance(x, LastOwnerError) for x in result) == 1
    assert await db.club_memberships.count_documents({"status": "active", "roles": "owner"}) == 1


async def test_reader_expiry_requires_writer(env, monkeypatch):
    from app.config.settings import get_settings
    from app.main import app

    database, client, path, users = env
    snap = await prepare(client, path)
    url = path + "/live"
    snap = await send(client, url, snap, "StartSession", pair=["A", "B"])
    monkeypatch.setitem(app.state._state, "role", "reader")
    monkeypatch.setattr(get_settings(), "footbo_role", "reader")
    assert (await client.post(url, json={})).status_code == 405
    assert (await client.get("/games/my")).status_code == 405
    assert (await client.get("/ops/status")).status_code == 403
    assert (await client.get(url)).json()["version"] == snap["version"]
    await database.games.update_one({}, {"$set": {"live.clocks.period.deadline": 1}})
    assert (await client.get(url)).status_code == 409
    assert (await database.games.find_one({}))["live"]["version"] == snap["version"]
    app.state.role = "writer"
    monkeypatch.setattr(get_settings(), "footbo_role", "writer")
    result = await asyncio.gather(client.get(url), client.get(url))
    assert {r.json()["version"] for r in result} == {snap["version"] + 1}


async def test_retry_lease_crash_and_concurrent_jobs(db):
    from app.services.delivery import deliver, MAX_ATTEMPTS

    send = AsyncMock(side_effect=[False, True])
    async def work():
        return await deliver(db, "test", "area", "person", "event", send)

    assert not any(await asyncio.gather(work(), work()))
    send.assert_awaited_once()
    jobs = db.football_deliveries
    task = await jobs.find_one({})
    assert task["due"] > datetime.now(UTC) and task["state"] == "pending"
    past = datetime.now(UTC) - timedelta(seconds=1)
    await jobs.update_one({}, {"$set": {"due": past, "lease": "crashed-worker"}})
    assert await work()
    # Lost response after success but before clearing the source tag.
    assert await work()
    assert send.await_count == 2
    await jobs.update_one({}, {"$set": {"state": "pending", "due": past, "attempts": MAX_ATTEMPTS}})
    assert not await work()
    assert (await jobs.find_one({}))["state"] == "failed"
    from app.ops.reminders import retry
    assert await retry(db, task["_id"])
    assert not await retry(db, task["_id"])
    send.side_effect = [True]
    assert await work()
    assert send.await_count == 3


async def test_retry_obeys_revoked_alert(db, monkeypatch):
    from app.services import venue_notifications
    monkeypatch.setattr(mongo, "_db", db)
    send = AsyncMock(return_value=False)
    monkeypatch.setattr(venue_notifications, "notify_user_dm", send)
    actor = str(ObjectId())
    await db.venues.insert_one({"outbox": {actor: "a"}, "alerts": [actor], "version": 0})
    await venue_notifications.venue_job(None)
    assert (await db.venues.find_one({}))["outbox"][actor] == "a"
    await db.venues.update_one({}, {"$set": {"alerts": []}})
    await db.football_deliveries.update_one({}, {"$set": {"due": datetime.now(UTC)}})
    await venue_notifications.venue_job(None)
    send.assert_awaited_once()
    assert not (await db.venues.find_one({}))["outbox"]


async def test_schema_rejects_incompatible_index_before_creating_collections(db):
    await db.games.create_index("start_at", unique=True)
    with pytest.raises(RuntimeError, match="Incompatible index"):
        await mongo.ensure_schema(db)
    assert await db.list_collection_names() == ["games"]


async def test_capacity_warning_does_not_change_write_limits(monkeypatch, caplog):
    from fastapi import HTTPException
    from app.shared import capacity

    monkeypatch.setitem(capacity.LIMITS, "venues", 1000)
    monkeypatch.setattr(capacity, "CALENDAR_UPDATE_LIMIT", 1200)
    capacity.check_capacity("venues", {"private": "x" * 800}, "full")
    assert "near capacity" in caplog.text and "private" not in caplog.text
    row = {"private": "x" * 1000}
    with pytest.raises(HTTPException) as err:
        capacity.check_capacity("venues", row, "full")
    assert err.value.status_code == 409
    capacity.check_capacity("venues", row, "full", update=True)
    with pytest.raises(HTTPException):
        capacity.check_capacity("venues", {"data": "x" * 1200}, "full", update=True)


async def test_monitor_is_aggregate_only(env):
    db, client, path, users = env
    assert (await client.get("/ops/status")).status_code == 403
    users[0]["is_super_admin"] = True
    await client.get(path)
    stats = await client.get("/ops/status")
    assert stats.status_code == 200 and stats.json()["requests"]["read"]["count"] > 0
    assert path not in stats.text and str(users[0]["_id"]) not in stats.text
    assert stats.json()["deliveries"]["failed"] == 0
    assert "capacity" not in stats.json()
    stats = await client.get("/ops/status?capacity=true")
    assert set(stats.json()["capacity"]) == {"venues", "football_training", "finance_spaces"}
    assert stats.json()["capacity"]["venues"]["warning_count"] == 0
    await db.venues.insert_one({"receipts": {"private": "x" * 10_500_000}})
    report = await client.get("/ops/status?capacity=true")
    venue = report.json()["capacity"]["venues"]
    assert venue["warning_count"] == 1 and venue["max_bytes"] >= 10_500_000
    assert venue["limit_bytes"] == 13_000_000 and "private" not in report.text


async def test_source_tag_changed_while_sending_is_not_cleared(db, monkeypatch):
    from app.services import venue_notifications
    monkeypatch.setattr(mongo, "_db", db)
    actor = str(ObjectId())
    venue_id = ObjectId()
    await db.venues.insert_one({
        "_id": venue_id, "outbox": {actor: "old"}, "alerts": [actor], "version": 0,
    })

    async def change(*_, link):
        assert link.start_param == f"bookings_{venue_id}"
        await db.venues.update_one(
            {"_id": venue_id, "outbox." + actor: "old"}, {"$set": {"outbox." + actor: "new"}}
        )
        return True

    send = AsyncMock(side_effect=change)
    monkeypatch.setattr(venue_notifications, "notify_user_dm", send)
    await venue_notifications.venue_job(None)
    send.assert_awaited_once()
    assert (await db.venues.find_one({"_id": venue_id}))["outbox"] == {actor: "new"}
    await venue_notifications.venue_job(None)
    assert send.await_count == 2
    assert (await db.venues.find_one({"_id": venue_id}))["outbox"] == {}
    assert await db.football_deliveries.count_documents({"kind": "venue", "state": "done"}) == 2
