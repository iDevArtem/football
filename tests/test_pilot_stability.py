"""Regressions from the pilot review, using the isolated LIVE database fixture."""

import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
from bson import ObjectId
from fastapi import HTTPException
from test_live_api import env, local_mongo

from app.api.dependencies import get_current_user, get_optional_user
from app.api.routers.games import CreateGameRequest, create_game_for_user
from app.config.settings import Settings
from app.main import app
from app.footbolink import PRODUCT
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository
from app.services.scheduler import check_and_start_due_games_job, open_friends_job

pytestmark = pytest.mark.asyncio


async def test_timer_rechecks_date_and_manual_suppression_before_writing(env, monkeypatch):
    db, _, path, _ = env
    gid = ObjectId(path.split("/")[-1])
    repo = GameRepository(db)
    now = datetime.now(UTC)
    await db.games.update_one({"_id": gid}, {"$set": {
        "friends_allowed_after": now - timedelta(hours=1),
        "max_players": 20,
    }})
    # Simulate work selected before each change to the timetable.
    friends = await repo.games_to_open_friends()
    await repo.update_start_at(str(gid), now - timedelta(seconds=5))
    due = await repo.games_to_auto_start()
    assert len(due) == len(friends) == 1
    assert not await repo.games_to_open_friends()
    await repo.update_start_at(str(gid), now + timedelta(days=2))
    await repo.close_friends(str(gid))
    with monkeypatch.context() as m:
        m.setattr(GameRepository, "games_to_auto_start", AsyncMock(return_value=due))
        m.setattr(GameRepository, "games_to_open_friends", AsyncMock(return_value=friends))
        await open_friends_job(None)
        await check_and_start_due_games_job(None)
    updated = await repo.get(str(gid))
    assert updated["status"] == "registration_open" and not updated["friends_allowed"]
    await repo.update_friends_open_after_hours(str(gid), 0)
    await open_friends_job(None)
    assert (await repo.get(str(gid)))["friends_allowed"]
    await repo.update_start_at(str(gid), now)
    await check_and_start_due_games_job(None)
    assert (await repo.get(str(gid)))["status"] == "game_started"
    assert not await repo.update_start_at(str(gid), now + timedelta(days=1))
    assert (await repo.get(str(gid)))["start_at"] <= now


async def test_kickoff_blocks_self_service_even_when_scheduler_has_not_ticked(env, monkeypatch):
    db, client, path, users = env
    gid = ObjectId(path.split("/")[-1])
    await db.games.update_one({"_id": gid}, {"$set": {
        "start_at": datetime.now(UTC) - timedelta(minutes=1), "friends_allowed": True,
        "friends_allowed_after": datetime.now(UTC) - timedelta(hours=1),
    }})
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[-1])
    assert (await client.post(path + "/join")).status_code == 409
    assert (await client.post(path + "/friends", json={"friend_name": "Запасной"})).status_code == 409
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[1])
    assert (await client.post(path + "/leave")).status_code == 409
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[0])
    assert (await client.post("/admin" + path + "/participants",
                              json={"user_id": str(users[-1]["_id"])})).is_success


async def test_join_requires_current_price_time_and_place(env, monkeypatch):
    db, client, path, users = env
    gid = ObjectId(path.split("/")[-1])
    actor = users[-1]
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: actor)
    for change in ({"hourly_rate": 1200}, {"start_at": datetime.now(UTC) + timedelta(days=3)},
                   {"location": {"title": "Другое поле"}}):
        old = (await client.get(path)).json()["join_version"]
        await db.games.update_one({"_id": gid}, {"$set": change})
        res = await client.post(path + "/join", params={"version": old})
        assert res.status_code == 409 and "условия" in res.json()["detail"].lower()
        assert not await db.participants.find_one({"game_id": gid, "user_id": actor["_id"]})
    current = (await client.get(path)).json()["join_version"]
    assert (await client.post(path + "/join", params={"version": current})).status_code == 200


async def test_last_place_requires_reserve_consent_and_keeps_manual_slots_out_of_queue(env, monkeypatch):
    db, client, path, users = env
    gid = ObjectId(path.split("/")[-1])
    await db.games.update_one({"_id": gid}, {"$set": {"max_players": 15}})
    actor = users[-1]
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: actor)
    no_reserve = path + "/join?allow_reserve=false"
    conflict = await client.post(no_reserve)
    assert conflict.status_code == 409 and conflict.json()["code"] == "reserve_required"
    assert not await db.participants.find_one({"user_id": actor["_id"]})
    # A legacy client may still join the reserve directly.
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[-2])
    manual = (await client.post(path + "/join")).json()
    await ParticipantRepository(db).move_to_reserve(gid, manual["id"])
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: actor)
    accepted = (await client.post(path + "/join?allow_reserve=true")).json()
    assert accepted["status"] == "reserve"
    assert (await client.post(no_reserve)).json()["id"] == accepted["id"]
    row, = (await client.get("/games/my")).json()
    assert [(p["id"], p["queue_number"]) for p in row["participants"] if "queue_number" in p] == [
        (accepted["id"], 1)]
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[-2])
    row, = (await client.get("/games/my")).json()
    assert [p["queue_number"] for p in row["participants"] if "queue_number" in p] == [None]


async def test_only_personal_game_views_include_my_balance_without_netting_a_friend_refund(env, monkeypatch):
    db, client, path, users = env
    gid = ObjectId(path.split("/")[-1])
    await db.games.update_one({"_id": gid}, {"$set": {"status": "payment_collection", "price": 65}})
    player, friend, other = await db.participants.find({}).sort("position", 1).limit(3).to_list()
    await db.participants.update_one({"_id": friend["_id"]}, {"$set": {
        "type": "friend", "added_by_user_id": users[1]["_id"], "user_id": None}})
    for p, amount, net, status in [(player, 65, 4000, "pending"), (friend, 0, 1500, "not_played"),
                                   (other, 65, 6500, "paid")]:
        await db.payments.insert_one({
            "game_id": gid, "participant_id": p["_id"], "amount": amount, "status": status,
            "settlement": {"product": PRODUCT, "currency": "UAH", "version": 1,
                           "received": net, "returned": 0, "parts": {"card": net, "cash": 0, "other": 0}},
        })
    for index, expected in [(1, {"debt": 2500, "refund_due": 1500, "friends": 1}),
                            (3, {"debt": 0, "refund_due": 0, "friends": 0}), (0, None), (-1, None)]:
        monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[index])
        monkeypatch.setitem(app.dependency_overrides, get_optional_user, lambda: users[index])
        assert (await client.get(path)).json().get("my_payment") == expected
        for url in ("/games/my", "/games?scope=my"):
            rows = (await client.get(url)).json()
            assert len(rows) == (0 if index == -1 else 1)
            for row in rows:
                assert row.get("my_payment") == expected
                assert all("payment_status" not in p for p in row["participants"])
        public, = (await client.get("/games/public")).json()
        assert "my_payment" not in public


async def test_leave_requires_an_entry_and_repeating_a_real_leave_is_safe(env, monkeypatch):
    db, client, path, users = env
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[-1])
    for action in ("/leave", "/decline"):
        assert (await client.post(path + action)).status_code == 409
    assert not await db.participants.find_one({"user_id": users[-1]["_id"]})
    assert (await client.post(path + "/join")).is_success
    for action in ("/leave", "/decline"):
        assert (await client.post(path + action)).json()["status"] == "declined"


async def test_normal_game_creation_retries_are_scoped_to_draft_and_owner(env, monkeypatch):
    db, client, _, users = env
    body = {"title": "Retry", "start_at": (datetime.now(UTC) + timedelta(days=2)).isoformat(),
            "creation_key": "same-request-123"}
    first, second = await asyncio.gather(*(client.post("/games", json=body) for _ in range(2)))
    assert first.status_code == second.status_code == 201
    assert first.json()["id"] == second.json()["id"]
    assert (await client.post("/admin/games", json=body)).json()["id"] == first.json()["id"]
    assert (await client.post("/games", json={**body, "max_players": 10})).status_code == 409
    assert (await client.post("/games", json={**body, "creation_key": "other-request-456"})).is_success
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[-1])
    assert (await client.post("/games", json=body)).json()["id"] != first.json()["id"]
    assert await db.games.count_documents({"title": "Retry"}) == 3


async def test_personal_current_and_nearest_match_precede_a_large_club_schedule(env, monkeypatch):
    db, client, path, users = env
    now = datetime.now(UTC)
    gid = ObjectId(path.split("/")[-1])
    await db.games.update_one({"_id": gid}, {"$set": {"status": "game_started", "start_at": now}})
    actor = users[1]
    club = ObjectId()
    await db.clubs.insert_one({"_id": club, "name": "Клуб", "is_active": True})
    await db.club_memberships.insert_one({"club_id": club, "user_id": actor["_id"],
                                          "status": "active", "roles": ["player"]})
    game = await db.games.find_one({"_id": gid})
    future = [{**game, "_id": ObjectId(), "club_id": club, "status": "registration_open",
               "start_at": now + timedelta(days=i)} for i in range(1, 102)]
    await db.games.insert_many(future)
    # The last date is also a personal registration and should survive the cut.
    await ParticipantRepository(db).join_player(future[-1], actor, keep_active=True)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: actor)
    monkeypatch.setitem(app.dependency_overrides, get_optional_user, lambda: actor)
    for url in ("/games/my", "/games?scope=my"):
        result = await client.get(url)
        assert result.is_success, result.text
        ids = [row["id"] for row in result.json()]
        assert len(set(ids)) == len(ids) == 100
        assert str(gid) in ids and str(future[0]["_id"]) in ids
        assert str(future[-1]["_id"]) in ids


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


async def test_yard_concurrent_last_places_and_changed_terms(env):
    from app.repositories.participants import RegistrationClosed
    from app.services.game_registration import join_terms

    db, _, path, users = env
    gid = ObjectId(path.split("/")[-1])
    repo = ParticipantRepository(db)
    old = await db.games.find_one({"_id": gid})
    await db.games.update_one({"_id": gid}, {"$set": {"reserve_limit": 1}})
    with pytest.raises(RegistrationClosed, match="Условия игры изменились"):
        await repo.join_player(old, users[-1], keep_active=True, expected_terms=join_terms(old))
    await db.games.update_one({"_id": gid}, {"$set": {"max_players": 16}})
    game = await db.games.find_one({"_id": gid})
    results = await asyncio.gather(*(
        repo.join_player(game, user, keep_active=True, expected_terms=join_terms(game))
        for user in (users[0], users[-2], users[-1])
    ), return_exceptions=True)
    assert sorted(row["status"] for row in results if isinstance(row, dict)) == ["confirmed", "reserve"]
    assert sum(isinstance(row, RegistrationClosed) for row in results) == 1
    assert await db.participants.count_documents({"game_id": gid, "status": "confirmed"}) == 16
    assert await db.participants.count_documents({"game_id": gid, "status": "reserve"}) == 1
