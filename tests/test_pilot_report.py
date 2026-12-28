from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId
from pymongo.errors import ExecutionTimeout

from app.main import app
from app.ops import pilot
from test_live_api import env, local_mongo

pytestmark = pytest.mark.asyncio


async def test_pilot_access_window_and_empty_period(env, monkeypatch):
    db, client, _, users = env
    assert (await client.get("/ops/pilot")).status_code == 403
    users[0]["is_super_admin"] = True
    for days in ("0", "31", "invalid"):
        assert (await client.get(f"/ops/pilot?days={days}")).status_code == 422
    response = await client.get("/ops/pilot?days=7")
    assert response.status_code == 200
    assert "no-store" in response.headers["cache-control"]
    data = response.json()
    assert datetime.fromisoformat(data["end"]) - datetime.fromisoformat(data["start"]) == timedelta(days=7)
    # The fixture contains a full game tomorrow.
    assert not any(data["games"].values())
    assert data["players"] == {"unique": 0, "returning": 0}
    monkeypatch.setitem(app.state._state, "role", "reader")
    assert (await client.get("/ops/pilot")).status_code == 405


async def test_pilot_counts_only_matching_games_and_never_returns_identities(env):
    db, client, _, users = env
    owner, a, b, c = [u["_id"] for u in users[:4]]
    users[0]["is_super_admin"] = True
    now = datetime.now(UTC)
    game, old, free, cancelled, running = [ObjectId() for _ in range(5)]
    common = {"start_at": now - timedelta(days=1), "created_by": owner, "max_players": 4, "title": "private title"}
    await db.games.insert_many([
        {**common, "_id": game, "status": "payment_collection", "payment_details": {"recipient": "private name"}},
        {**common, "_id": old, "status": "closed", "start_at": now - timedelta(days=9), "total_cost": 0},
        {**common, "_id": free, "status": "closed", "created_by": b, "collection": {}},
        {**common, "_id": cancelled, "status": "cancelled"},
        {**common, "_id": running, "status": "game_started"},
    ])

    async def participant(gid, uid, status="confirmed", kind="player", payment=None):
        pid = ObjectId()
        await db.participants.insert_one({
            "_id": pid, "game_id": gid, "status": status, "type": kind,
            "user_id": uid, "display_name": "private player",
        })
        if payment:
            await db.payments.insert_one({"game_id": gid, "participant_id": pid, "status": payment, "amount": 1234567})

    await participant(game, a, payment="paid")
    await participant(game, b, payment="pending")
    await participant(game, None, kind="friend", payment="not_played")
    await participant(game, c, "reserve")
    await participant(game, owner, "declined")
    await participant(old, a, payment="paid")
    await participant(old, c, "reserve", payment="paid")
    await participant(free, b, payment="not_played")  # A mark alone does not mean there was a collection.
    await participant(free, None, kind="guest")
    await participant(cancelled, c)
    await participant(running, c)

    short = (await client.get("/ops/pilot?days=7")).json()
    assert short["games"] == dict(scheduled=4, cancelled=1, finished=2, places=8, confirmed=5, reserve=1)
    assert short["players"] == {"unique": 2, "returning": 1}
    assert short["organizers"] == {"unique": 2, "returning": 0}
    assert short["collections"] == dict(started=1, closed=0, payers=2, paid=1)

    response = await client.get("/ops/pilot")
    assert "private" not in response.text and "1234567" not in response.text
    assert all(str(value) not in response.text for value in (a, b, c, owner, game, old))
    data = response.json()
    assert data["games"] == dict(scheduled=5, cancelled=1, finished=3, places=12, confirmed=6, reserve=2)
    assert data["players"] == {"unique": 2, "returning": 2}
    assert data["organizers"] == {"unique": 2, "returning": 1}
    assert data["collections"] == dict(started=2, closed=1, payers=4, paid=3)


async def test_no_truncation_or_invented_capacity_for_old_games(env):
    db, client, _, users = env
    users[0]["is_super_admin"] = True
    await db.games.insert_many([
        {"status": "finished", "start_at": datetime.now(UTC) - timedelta(days=2), "max_players": None}
        for _ in range(105)
    ])
    data = (await client.get("/ops/pilot")).json()
    assert data["games"]["finished"] == 105
    assert data["games"]["places"] == 0
    assert data["organizers"]["unique"] == 0


async def test_live_uses_kickoff_not_draft_and_counts_one_correction_per_final(env):
    db, _, _, _ = env
    now = datetime.now(UTC)
    start = now - timedelta(days=7)

    async def insert(state, actions, *, at=start, schema=1):
        await db.games.insert_one({
            "status": "cancelled" if state == "aborted" else "finished" if state == "final" else "game_started",
            "start_at": at, "max_players": 10,
            "live": {"schema_version": schema, "state": state, "events": [
                {"type": action, "payload": {"reason": "private"}} for action in actions
            ]},
        })

    await insert("aborted", ["Create", "Abort"])
    await insert("aborted", ["StartSession", "Abort"])
    await insert("running", ["StartSession", "UndoEvent"])
    await insert("final", ["StartSession", "StartNext", "FinalizeSession"])
    await insert("final", ["StartSession", "CorrectEvent", "FinalizeSession", "ReviseGoal"])
    await insert("final", ["StartSession", "FinalizeSession"], schema=2)
    await insert("final", ["StartSession", "FinalizeSession"], at=now)
    await insert("final", ["StartSession", "FinalizeSession"], at=start - timedelta(seconds=1))

    report = await pilot.pilot_report(db, start, now)
    assert report.games.scheduled == 6
    assert report.live.model_dump() == dict(started=4, finalized=2, corrected_finals=1, aborted=1)


async def test_timeout_is_not_an_empty_pilot(env, monkeypatch):
    _, client, _, users = env
    users[0]["is_super_admin"] = True
    monkeypatch.setattr(pilot, "pilot_report", AsyncMock(side_effect=ExecutionTimeout("sensitive details")))
    response = await client.get("/ops/pilot")
    assert response.status_code == 503
    assert "sensitive" not in response.text
