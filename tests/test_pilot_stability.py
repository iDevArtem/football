"""Regressions from the pilot review, using the isolated LIVE database fixture."""

import asyncio
from datetime import UTC, datetime, timedelta

import pytest
from bson import ObjectId
from fastapi import HTTPException
from test_live_api import env, local_mongo

from app.api.dependencies import get_optional_user
from app.api.routers.games import CreateGameRequest, create_game_for_user
from app.config.settings import Settings
from app.main import app
from app.repositories.games import GameRepository

pytestmark = pytest.mark.asyncio


@pytest.mark.parametrize("live", [False, True])
async def test_private_payments_and_whole_game_summary(env, live):
    db, client, path, users = env
    gid = ObjectId(path.split("/")[-1])
    game = {"status": "payment_collection", "total_cost": 130, "price": 65,
            "payment_details": {"card_number": "123456789", "recipient": "Test"}}
    if live:
        game["live"] = {"state": "final", "played": [], "version": 1}
    await db.games.update_one({"_id": gid}, {"$set": game})
    players = await db.participants.find({"game_id": gid}).sort("position", 1).to_list()
    await db.participants.update_many({"position": {"$gt": 2}}, {"$set": {"status": "removed"}})
    await db.payments.insert_many([
        {"game_id": gid, "participant_id": p["_id"], "status": "paid", "payment_method": "cash",
         "amount": 65, "confirmed_by_user": True} for p in players[:3]
    ])

    async def view(user):
        app.dependency_overrides[get_optional_user] = lambda: user
        response = await client.get(path)
        assert response.status_code == 200, response.text
        return response.json()

    private = {"payment_method", "payment_status", "payment_amount", "payment_parts",
               "confirmed_by_admin", "confirmed_by_user"}
    for viewer in (None, users[-1], users[3]):
        card = await view(viewer)
        assert len(card["participants"]) == 2
        assert all(private.isdisjoint(row) for row in card["participants"])
        assert "payment_summary" not in card and not card["payment_details"]["card_number"]

    card = await view(users[1])
    mine, other = card["participants"]
    assert mine["payment_status"] == "paid" and private.isdisjoint(other)
    assert card["payment_summary"] == {
        "paid": 2, "playing": 2, "charged_minor": 13000, "collected_minor": 13000,
    }
    owner = await view(users[0])
    assert owner["payment_summary"] == card["payment_summary"]
    assert all(row["payment_amount"] == 65 for row in owner["participants"])

    friend, absent = players[2:4]
    await db.participants.update_one({"_id": friend["_id"]}, {"$set": {
        "type": "friend", "status": "reserve", "user_id": None, "added_by_user_id": users[1]["_id"],
    }})
    await db.participants.update_one({"_id": absent["_id"]}, {"$set": {"status": "confirmed"}})
    await db.payments.insert_one({"game_id": gid, "participant_id": absent["_id"], "amount": 65,
                                  "status": "not_played", "settlement": {"parts": {"cash": 6500}}})
    await db.payments.update_one({"participant_id": players[1]["_id"]}, {"$set": {
        "status": "pending", "settlement": {"parts": {"card": 1000, "cash": 50, "other": 0}},
    }})
    await db.games.update_one({"_id": gid}, {"$set": {"status": "closed", "total_cost": 194}})
    card = await view(users[1])
    assert card["participants"][2]["payment_status"] == "paid"
    assert all(private.isdisjoint(card["participants"][i]) for i in (1, 3))
    assert card["payment_summary"] == {
        "paid": 2, "playing": 3, "charged_minor": 19500, "collected_minor": 14050,
    }


async def test_closed_without_a_collection_has_no_progress(env):
    db, client, path, _ = env
    await db.games.update_one({}, {"$set": {"status": "closed"}})
    assert "payment_summary" not in (await client.get(path)).json()


@pytest.mark.parametrize("second", ["create", "transfer", "retry"])
async def test_only_one_slot_left(env, monkeypatch, second):
    from app.api.routers import admin

    db, _, path, users = env
    owner = {**users[1], "email_verified": True}
    uid = owner["_id"]
    repo = GameRepository(db)
    settings = Settings(_env_file=None, max_active_games_per_user=5)
    start = datetime.now(UTC) + timedelta(days=1)
    for i in range(4):
        await repo.create_game(created_by=uid, title=f"Existing {i}", start_at=start)

    async def create():
        req = CreateGameRequest(title="New", start_at=start, is_public=True)
        return await create_game_for_user(db, req, owner, settings,
                                          source_key="series:1" if second == "retry" else None)

    async def transfer():
        gid = path.split("/")[-1]
        return await admin.transfer_ownership(
            gid, admin.TransferOwnershipRequest(new_owner_user_id=str(uid)),
            auth=(users[0], await repo.get(gid)), settings=settings,
        )

    original = GameRepository.count_active_by_owner
    counted, release = asyncio.Event(), asyncio.Event()

    async def slow_count(self, user_id):
        count = await original(self, user_id)
        counted.set()
        await release.wait()
        return count

    monkeypatch.setattr(GameRepository, "count_active_by_owner", slow_count)
    first = asyncio.create_task(create())
    await asyncio.wait_for(counted.wait(), timeout=3)
    other = asyncio.create_task(transfer() if second == "transfer" else create())
    await asyncio.sleep(0.05)
    release.set()
    created, result = await asyncio.gather(first, other, return_exceptions=True)
    assert not isinstance(created, BaseException)
    assert await original(repo, uid) == 5
    if second == "retry":
        assert result[0]["_id"] == created[0]["_id"]
    else:
        assert isinstance(result, HTTPException) and result.status_code == 400
        assert "лимит" in result.detail


async def test_zero_limit_and_admin_exemption(env):
    db, _, _, users = env
    settings = Settings(_env_file=None, max_active_games_per_user=0)
    request = CreateGameRequest(title="New", start_at=datetime.now(UTC) + timedelta(days=1))
    with pytest.raises(HTTPException, match="лимит"):
        await create_game_for_user(db, request, users[1], settings)
    game, _, _ = await create_game_for_user(db, request, {**users[1], "role": "admin"}, settings)
    assert game["created_by"] == users[1]["_id"]


async def test_public_feed_prioritizes_upcoming_and_paginates_ties(env):
    db, client, _, _ = env
    await db.games.update_one({}, {"$set": {"is_public": False}})
    now = datetime.now(UTC)
    future = [{"_id": ObjectId(), "is_public": True, "title": f"Match {i}",
               "status": "registration_open", "start_at": now + timedelta(hours=1 + i // 3)}
              for i in range(101)]
    await db.games.insert_many([*reversed(future), *[
        {"title": f"Past {i}", "status": "payment_collection", "is_public": True,
         "start_at": now - timedelta(hours=i + 1)} for i in range(105)
    ]])
    public = (await client.get("/games/public")).json()
    assert len(public) == 100 and public[0]["title"] == "Match 0"
    assert (await client.get("/games?scope=public")).json() == public
    await db.games.insert_one({"title": "LIVE", "status": "game_started", "is_public": True,
                               "start_at": now - timedelta(minutes=10)})
    params = {"paged": True, "limit": 34}
    titles = []
    for _ in range(8):
        page = (await client.get("/games/public", params=params)).json()
        titles.extend(g["title"] for g in page["items"])
        if not page["next"]:
            break
        params["cursor"] = page["next"]
        if len(titles) == 34:
            # A publication before the cursor must not displace or repeat any row on page two.
            await db.games.insert_one({"title": "Inserted", "status": "registration_open", "is_public": True,
                                       "start_at": now + timedelta(minutes=5)})
    assert titles == ["LIVE", *(g["title"] for g in future), *(f"Past {i}" for i in range(105))]
    assert (await client.get("/games/public?cursor=bad")).status_code == 400
    assert (await client.get("/games/public?limit=101")).status_code == 422
