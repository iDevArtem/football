"""API and conditional writes on an isolated, disposable local mongod."""

import asyncio
import socket
import subprocess
import time
from datetime import UTC, datetime, timedelta
from uuid import uuid4

import pytest
import pytest_asyncio
from bson import ObjectId
from httpx import ASGITransport, AsyncClient
from pymongo import AsyncMongoClient

from app.api.dependencies import get_current_user, get_optional_user
from app.config.settings import get_settings
from app.db import mongo
from app.main import app
from app.repositories.games import GameRepository
from app.repositories.participants import ParticipantRepository


@pytest.fixture(scope="module")
def local_mongo(tmp_path_factory, mongod_executable):
    root = tmp_path_factory.mktemp("live")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    proc = subprocess.Popen(
        [
            mongod_executable,
            "--dbpath",
            str(root),
            "--bind_ip",
            "127.0.0.1",
            "--port",
            str(port),
            "--nounixsocket",
            "--logpath",
            str(root / "mongo.log"),
        ]
    )
    try:
        for _ in range(150):
            if proc.poll() is not None:
                pytest.fail((root / "mongo.log").read_text()[-1200:])
            with socket.socket() as probe:
                if probe.connect_ex(("127.0.0.1", port)) == 0:
                    break
            time.sleep(0.05)
        yield port
    finally:
        if proc.poll() is None:
            proc.terminate()
        proc.wait(timeout=15)


@pytest_asyncio.fixture
async def env(local_mongo, monkeypatch):
    db_client = AsyncMongoClient("127.0.0.1", local_mongo, tz_aware=True, serverSelectionTimeoutMS=2500)
    db = db_client["test_" + uuid4().hex]
    await mongo.create_indexes(db)
    monkeypatch.setattr(mongo, "_db", db)
    monkeypatch.setenv("LIVE_ENABLED", "true")
    monkeypatch.setenv("LIVE_GAME_IDS", "*")
    users = [{"_id": ObjectId(), "display_name": f"Player {i}", "is_active": True} for i in range(18)]
    await db.users.insert_many(users)
    game = await GameRepository(db).create_game(
        title="Test",
        start_at=datetime.now(UTC) + timedelta(days=1),
        created_by=users[0]["_id"],
        is_public=True,
    )
    for user in users[1:16]:
        await ParticipantRepository(db).join_player(game, user)
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[0])
    monkeypatch.setitem(app.dependency_overrides, get_optional_user, lambda: users[0])
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        try:
            yield db, client, "/games/" + str(game["_id"]), users
        finally:
            await db_client.close()


@pytest.mark.asyncio
async def test_live_access_and_conflicts(env):
    _db, client, path, users = env
    live = path + "/live"
    detail = (await client.get(path)).json()
    assert detail["live_summary"]["can_create"]
    create = {"command_id": uuid4().hex, "expected_roster_key": detail["live_summary"]["roster_key"]}
    first = await client.post(live, json=create)
    assert first.status_code == 201, first.text
    assert (await client.post(live, json=create)).json()["replayed"]
    assert (await client.post(live, json={**create, "command_id": uuid4().hex})).status_code == 409
    app.dependency_overrides[get_current_user] = lambda: users[-1]
    assert (await client.get(live)).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: users[1]
    snap = (await client.get(live)).json()
    assert snap["allowed_actions"] == []
    assert "attendance" not in snap and "payment" not in str(snap)
    assert snap["people"][1]["is_masked"]


def command(snapshot, name, **payload):
    return {
        "command_id": uuid4().hex,
        "session_id": snapshot["session_id"],
        "expected_version": snapshot["version"],
        "type": name,
        "payload": payload,
    }


async def send(client, live, snapshot, name, **payload):
    response = await client.post(live + "/commands", json=command(snapshot, name, **payload))
    assert response.is_success, response.text
    return response.json()["snapshot"]


async def prepare(client, path):
    summary = (await client.get(path)).json()["live_summary"]
    live = path + "/live"
    response = await client.post(
        live, json={"command_id": uuid4().hex, "expected_roster_key": summary["roster_key"]}
    )
    snap = response.json()["snapshot"]
    snap = await send(
        client, live, snap, "SetAttendance", attendance={p["id"]: "present" for p in snap["people"]}
    )
    snap = await send(client, live, snap, "ShuffleTeams", count=3, size=5)
    assert len({p for t in snap["teams"] for p in t["players"]}) == 15
    return await send(client, live, snap, "ReadySession")


@pytest.mark.asyncio
async def test_my_live_games(env, monkeypatch):
    db, client, path, users = env
    feed = "/games/my?live_only=true"
    gid = path.split("/")[-1]
    assert [g["id"] for g in (await client.get(feed)).json()] == [gid]
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[1])
    assert (await client.get(feed)).json() == []
    assert (await client.get("/games/my")).json()[0]["id"] == gid

    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[0])
    await prepare(client, path)
    await GameRepository(db).create_game(
        title="Before", start_at=datetime.now(UTC), created_by=users[0]["_id"], is_public=True
    )
    games = (await client.get(feed)).json()
    assert len(games) == 2 and games[0]["id"] == gid
    assert "live" not in games[0] and "live_summary" not in games[0]
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[1])
    assert [g["id"] for g in (await client.get(feed)).json()] == [gid]
    monkeypatch.setitem(app.dependency_overrides, get_current_user, lambda: users[0])
    assert (await client.post("/admin" + path + "/finish", json={})).is_success
    assert gid not in [g["id"] for g in (await client.get(feed)).json()]


@pytest.mark.asyncio
async def test_series_payment_and_safe_card(env):
    from app.bot.collection import _payment_roster
    from app.bot.keyboards import verify_roster_keyboard
    from app.services.render import format_game_caption, format_game_message

    db, client, path, users = env
    live, admin = path + "/live", "/admin" + path
    snap = await prepare(client, path)
    r = await client.post(
        admin + "/participants/guest", json={"display_name": "Guest secret", "status": "reserve"}
    )
    assert r.is_success, r.text
    guest = r.json()["id"]
    r = await client.post(live + "/commands", json=command(snap, "StartSession", pair=["A", "B"]))
    assert r.json()["detail"]["code"] == "ROSTER_CHANGED"
    snap = (await client.get(live)).json()
    assert snap["roster_changed"]
    snap = await send(client, live, snap, "ReconcileRoster", roster_key=snap["roster_key"])
    teams = snap["teams"]
    missing = teams[0]["players"][0]
    snap = await send(client, live, snap, "SetAttendance", attendance={guest: "present", missing: "absent"})
    teams[0]["players"][0] = guest
    teams[0].update(captain=guest, keeper=guest, name="A <1>")
    snap = await send(client, live, snap, "SetTeams", teams=teams, size=5)
    snap = await send(client, live, snap, "ReadySession")
    snap = await send(client, live, snap, "GrantOperator", user_id=str(users[-1]["_id"]))
    assert "RecordGoal" not in snap["allowed_actions"]
    app.dependency_overrides[get_current_user] = lambda: users[-1]
    snap = await send(client, live, snap, "StartSession", pair=["A", "B"])
    assert snap["state"] == "running" and not snap["manager"]
    assert "attendance" not in snap
    snap = await send(client, live, snap, "PauseClock", clock="period")
    first_remaining = snap["clocks"]["period"]["remaining_ms"]
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://second") as second:
        second_view = (await second.get(live)).json()
        assert second_view["clocks"]["period"]["deadline"] is None
        snap = await send(second, live, second_view, "AdjustClock", clock="period", delta_ms=10000)
        assert snap["clocks"]["period"]["remaining_ms"] == first_remaining + 10000
    snap = await send(client, live, snap, "ResumeClock", clock="period")
    snap = await send(client, live, snap, "RecordGoal", match_id=1, team_id="A")
    goal = command(snap, "RecordGoal", match_id=1, team_id="A")
    responses = await asyncio.gather(*(client.post(live + "/commands", json=goal) for _ in range(2)))
    assert sorted(r.json()["replayed"] for r in responses) == [False, True]
    snap = responses[0].json()["snapshot"]
    assert snap["matches"][0]["score"] == [2, 0]
    assert (
        await client.post(live + "/commands", json={**goal, "payload": {"match_id": 1, "team_id": "B"}})
    ).status_code == 409
    app.dependency_overrides[get_current_user] = lambda: users[0]
    assert (await client.post(admin + "/finish", json={})).status_code == 409
    snap = await send(client, live, snap, "RevokeOperator")
    app.dependency_overrides[get_current_user] = lambda: users[-1]
    assert (await client.get(live)).status_code == 403
    assert (await client.post(live + "/commands", json=goal)).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: users[0]
    snap = await send(client, live, snap, "AdjustClock", clock="change", delta_ms=10000)
    snap = await send(client, live, snap, "StartNext", pair=["A", "C"])
    for team in ("A", "C"):
        snap = await send(client, live, snap, "RecordGoal", match_id=2, team_id=team)
    # Simulate a process resuming after the deadline with only the persisted state.
    await db.games.update_one({}, {"$set": {"live.clocks.period.deadline": int(time.time() * 1000) - 5000}})
    late = await client.post(live + "/commands", json=command(snap, "RecordGoal", match_id=2, team_id="C"))
    assert late.status_code == 409
    snap = (await client.get(live)).json()
    assert [(r["id"], r["points"]) for r in snap["standings"]] == [("A", 4), ("C", 1), ("B", 0)]
    snap = await send(client, live, snap, "EndSession")
    final = command(snap, "FinalizeSession")
    assert (await client.post(live + "/commands", json=final)).is_success
    assert (await client.post(live + "/commands", json=final)).json()["replayed"]
    assert await db.payments.count_documents({}) == 0
    detail = (await client.get(path)).json()
    assert detail["status"] == "finished" and guest in detail["live_summary"]["played"]
    assert detail["live_summary"]["attendance"][missing] == "absent"
    gid = detail["id"]
    repo = GameRepository(db)
    game = await repo.get(gid)
    assert "receipts" not in game["live"]
    participants = await _payment_roster(db, gid, game)
    assert "LIVE играл" in str(verify_roster_keyboard(gid, participants, {missing}))
    r = await client.post(
        admin + "/payment/start",
        json={
            "excluded_participant_ids": [missing],
            "duration_minutes": 120,
            "hourly_rate": 600,
            "card_number": "123456789",
            "card_recipient": "secret",
        },
    )
    assert r.json()["price_per_player"] == 80, r.text
    assert (await db.payments.find_one({"participant_id": ObjectId(guest)}))["amount"] == 80
    game = await repo.get(gid)
    for render in (format_game_caption, format_game_message):
        card = render(game, participants, await db.payments.find({}).to_list())
        assert "A &lt;1&gt;" in card and "4 очк." in card and "game_" + gid in card
        assert not any(value in card for value in ["secret", "123456789", "Player"])
    payments_before = await db.payments.find({}).to_list()
    snap = (await client.get(live)).json()
    revision = command(snap, "ReviseGoal", match_id=1, team_id="B", reason="Пропущен гол")
    corrected = (await client.post(live + "/commands", json=revision)).json()["snapshot"]
    assert (await client.post(live + "/commands", json=revision)).json()["replayed"]
    assert corrected["result"]["revision"] == 2
    assert corrected["matches"][0]["score"] == [2, 1]
    assert payments_before == await db.payments.find({}).to_list()
    published = await repo.get(gid)
    assert "corrections" not in published["live"]
    card = format_game_message(published, participants, payments_before)
    assert "Пропущен" not in card and "3:2" in card
    app.dependency_overrides[get_optional_user] = lambda: users[1]
    other = (await client.get(path)).json()
    assert "attendance" not in other["live_summary"]
    assert sum("payment_amount" in p for p in other["participants"]) == 1
    assert all(
        "payment_status" not in p for p in other["participants"] if p["user_id"] != str(users[1]["_id"])
    )


@pytest.mark.asyncio
async def test_two_connections_same_version_and_cancel(env, local_mongo):
    from copy import deepcopy

    from app.repositories.live import commit
    from app.repositories.participants import RegistrationClosed
    from app.services.live import apply

    db, client, path, users = env
    live = path + "/live"
    snap = await prepare(client, path)
    stale_game = await db.games.find_one({})
    snap = await send(client, live, snap, "StartSession", pair=["A", "B"])
    with pytest.raises(RegistrationClosed):
        await ParticipantRepository(db).join_player(stale_game, users[-1], keep_active=True)
    with pytest.raises(ValueError):
        await GameRepository(db).update_format(str(stale_game["_id"]), teams_count=2)
    game = await db.games.find_one({})
    now = int(time.time() * 1000)

    async def save(conn, team):
        state = deepcopy(game["live"])
        apply(state, "RecordGoal", {"match_id": 1, "team_id": team}, now)
        return await commit(conn, game, state, now, "RecordGoal", actor=str(users[0]["_id"]))

    async with AsyncMongoClient("127.0.0.1", local_mongo) as other:
        results = await asyncio.gather(save(db, "A"), save(other[db.name], "B"))
        assert sum(bool(r) for r in results) == 1
        game = await db.games.find_one({})
        assert sum(game["live"]["current_match"]["score"]) == 1
        assert await GameRepository(other[db.name]).cancel_game(str(game["_id"]))
        assert not await save(db, "A")
    snap = (await client.get(live)).json()
    assert snap["state"] == "aborted" and all(c["deadline"] is None for c in snap["clocks"].values())


@pytest.mark.asyncio
async def test_flags_view_revision_and_draft_finish(env, monkeypatch):
    _db, client, path, _users = env
    settings = get_settings()
    monkeypatch.setattr(settings, "live_game_ids", str(ObjectId()))
    assert "live_summary" not in (await client.get(path)).json()
    monkeypatch.setattr(settings, "live_game_ids", path.split("/")[-1])
    snap = await prepare(client, path)
    query = {"after_version": snap["version"], "view_revision": snap["view_revision"]}
    assert (await client.get(path + "/live", params=query)).json()["unchanged"]
    monkeypatch.setattr(settings, "live_writes_enabled", False)
    response = (await client.get(path + "/live", params=query)).json()
    assert "StartSession" not in response["allowed_actions"]
    assert (await client.post("/admin" + path + "/finish", json={})).is_success
    assert (await client.get(path + "/live")).json()["state"] == "aborted"


@pytest.mark.asyncio
async def test_game_clock_format_race_and_operator_access(env):
    from app.repositories.participants import roster_lock

    db, client, path, users = env
    live = path + "/live"
    snap = await prepare(client, path)
    gid = path.split("/")[-1]
    repo = GameRepository(db)
    await db.games.update_one({}, {"$set": {"is_public": False}})
    response = await client.post(
        live + "/commands", json=command(snap, "GrantOperator", user_id=str(users[-1]["_id"]))
    )
    assert response.status_code == 409
    async with roster_lock(gid):
        edit = asyncio.create_task(repo.update_format(gid, teams_count=2))
        await asyncio.sleep(0)
        start = asyncio.create_task(
            client.post(live + "/commands", json=command(snap, "StartSession", pair=["A", "B"]))
        )
    await edit
    assert (await start).json()["detail"]["code"] == "ROSTER_CHANGED"
    assert await db.participants.count_documents({"status": "confirmed"}) == 10
    await repo.set_status(gid, "game_started")
    snap = (await client.get(live)).json()
    assert snap["roster_changed"] and snap["clocks"] == {}
    snap = await send(client, live, snap, "ReconcileRoster", roster_key=snap["roster_key"])
    snap = await send(client, live, snap, "GrantOperator", participant_id=snap["people"][0]["id"])
    app.dependency_overrides[get_current_user] = lambda: users[1]
    snap = (await client.get(live)).json()
    assert snap["is_operator"] and not snap["manager"]
    await db.participants.update_one({"user_id": users[1]["_id"]}, {"$set": {"status": "removed"}})
    assert (await client.get(live)).status_code == 403


@pytest.mark.asyncio
async def test_publication_and_goal_at_document_budget(env):
    from bson import BSON

    db, client, path, users = env
    gid = path.split("/")[-1]
    live = path + "/live"
    snap = await prepare(client, path)
    snap = await send(client, live, snap, "StartSession", pair=["A", "B"])
    repo = GameRepository(db)
    await repo.add_inline_message(gid, "test", users[0]["_id"])
    game = await db.games.find_one({})
    assert game["inline_messages"][0]["inline_message_id"] == "test"
    limit = 8 * 1024**2 - 256 * 1024
    padding = limit - len(BSON.encode({**game, "padding": ""})) - 850
    await db.games.update_one({}, {"$set": {"padding": "x" * padding}})
    goal = command(snap, "RecordGoal", match_id=1, team_id="A")
    _, response = await asyncio.gather(
        repo.add_linked_message(gid, -10, 100, "x" * 550), client.post(live + "/commands", json=goal)
    )
    game = await db.games.find_one({})
    assert len(BSON.encode(game)) <= limit
    assert bool(game["messages"]) != response.is_success
    snap = (await client.get(live)).json()
    assert snap["capacity_warning"]
    assert (
        await client.post(live + "/commands", json=command(snap, "RecordGoal", match_id=1, team_id="A"))
    ).json()["detail"]["code"] == "SESSION_CAPACITY"
    snap = await send(client, live, snap, "EndSession", reason="Конец")
    final = await send(client, live, snap, "FinalizeSession")
    assert final["state"] == "final"


def _replay_in_new_process(port, database, user_id, path, body):
    """Start with no in-memory session, locks or command receipts from the previous worker."""

    async def replay():
        async with AsyncMongoClient("127.0.0.1", port, serverSelectionTimeoutMS=2500) as client:
            mongo._db = client[database]
            user = await mongo.get_db().users.find_one({"_id": user_id})
            app.dependency_overrides[get_current_user] = lambda: user
            async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:
                result = await http.post(path + "/commands", json=body)
                assert result.is_success, result.text
                data = result.json()
                return data["snapshot"], data["replayed"]

    return asyncio.run(replay())


@pytest.mark.asyncio
async def test_restart_and_replay_after_lost_response(env, local_mongo):
    from concurrent.futures import ProcessPoolExecutor
    from multiprocessing import get_context

    db, client, path, users = env
    live = path + "/live"
    snap = await prepare(client, path)
    snap = await send(client, live, snap, "StartSession", pair=["A", "B"])
    deadline = snap["clocks"]["period"]["deadline"]
    goal = command(snap, "RecordGoal", match_id=1, team_id="A")
    for already_applied in (False, True):
        with ProcessPoolExecutor(max_workers=1, mp_context=get_context("spawn")) as pool:
            restored, replayed = await asyncio.wait_for(
                asyncio.get_running_loop().run_in_executor(
                    pool, _replay_in_new_process, local_mongo, db.name, users[0]["_id"], live, goal
                ),
                timeout=30,
            )
        assert replayed is already_applied
        assert restored["version"] == snap["version"] + 1
        assert restored["current_match"]["score"] == [1, 0]
        assert restored["clocks"]["period"]["deadline"] == deadline
    events = (await db.games.find_one({}))["live"]["events"]
    assert sum(event["type"] == "RecordGoal" for event in events) == 1


async def played_game(env):
    db, client, path, users = env
    snap = await prepare(client, path)
    live = path + "/live"
    snap = await send(client, live, snap, "StartSession", pair=["A", "B"])
    ordered = [pid for t in snap["teams"] for pid in t["players"]]
    players = {
        str(p["_id"]): next(u for u in users if u["_id"] == p["user_id"])
        async for p in db.participants.find({})
    }
    snap = await send(client, live, snap, "RecordGoal", match_id=1, team_id="A")
    snap = await send(
        client,
        live,
        snap,
        "AttributeGoal",
        event_id=snap["goals"][0]["id"],
        scorer_id=ordered[0],
        assist_id=ordered[1],
    )
    snap = await send(client, live, snap, "EndSession", reason="Матч окончен")
    app.dependency_overrides[get_current_user] = lambda: players[ordered[0]]
    assert (await client.get("/football/me")).json()["history"] == []
    app.dependency_overrides[get_current_user] = lambda: users[0]
    snap = await send(client, live, snap, "FinalizeSession")
    return snap, ordered, [players[pid] for pid in ordered]


@pytest.mark.asyncio
async def test_votes_require_playing_hide_results_and_close_once(env, monkeypatch):
    _db, client, path, _users = env
    snap, ids, players = await played_game(env)
    endpoint = "/football" + path + "/votes"
    assert (await client.get(endpoint)).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: players[-1]
    assert (await client.get(endpoint)).status_code == 403
    assert not (await client.get("/football/me")).json()["history"]
    app.dependency_overrides[get_current_user] = lambda: players[0]
    response = await client.get(endpoint)
    assert "no-store" in response.headers["Cache-Control"]
    vote = response.json()
    assert len(vote["players"]) == 10 and sum(p["self"] for p in vote["players"]) == 1
    assert "Игрок " in str(vote["players"]) and "user_id" not in str(vote)

    def ballot(i):
        return {"session_id": snap["session_id"], "target_id": ids[i]}

    for i in [0, 12]:
        assert (await client.post(endpoint, json=ballot(i))).status_code == 422
    scores = dict.fromkeys(["PAC", "SHO", "PAS", "DRI", "DEF", "PHY"], 7)
    for invalid in [True, 11, 0, 5.5]:
        assert (
            await client.post(endpoint, json={**ballot(1), "scores": {**scores, "PAC": invalid}})
        ).status_code == 422
    grade = {**ballot(1), "scores": scores}
    assert (await client.post(endpoint, json=grade)).status_code == 200
    assert (await client.post(endpoint, json=grade)).status_code == 200
    assert (await client.post(endpoint, json={**grade, "scores": {**scores, "PAC": 10}})).status_code == 409
    attempts = await asyncio.gather(*(client.post(endpoint, json=ballot(i)) for i in (1, 2)))
    assert sorted(r.status_code for r in attempts) == [200, 409]
    chosen = 1 if attempts[0].status_code == 200 else 2

    def login(index):
        app.dependency_overrides[get_current_user] = lambda: players[index]

    for i in [3, 4]:
        login(i)
        assert (await client.post(endpoint, json=ballot(chosen))).status_code == 200
    app.dependency_overrides[get_current_user] = lambda: players[1]
    hidden = (await client.get(endpoint)).json()
    assert "winners" not in hidden and not hidden["rated"] and not hidden["my_mvp"]
    assert (await client.get("/football/me")).json()["ratings"] == {"raters": 0, "scores": None}
    monkeypatch.setattr("app.api.routers.football.now_ms", lambda: vote["deadline"])
    closed = (await client.get(endpoint)).json()
    assert closed["closed"] and closed["winners"] == [ids[chosen]]
    assert (await client.post(endpoint, json=ballot(0))).status_code == 409
    profile = (await client.get("/football/me")).json()
    assert profile["history"][0]["feedback"] == profile["ratings"] == {"raters": 1, "scores": scores}
    assert "grades" not in str(profile) and str(players[0]["_id"]) not in str(profile)
    app.dependency_overrides[get_current_user] = lambda: players[chosen]
    assert "mvp" in [a["code"] for a in (await client.get("/football/me")).json()["achievements"]]


@pytest.mark.asyncio
async def test_revisions_and_privacy_in_active_clubs(env):
    db, client, path, users = env
    snap, _ids, players = await played_game(env)
    club = ObjectId()
    await db.clubs.insert_one({"_id": club, "is_active": True, "name": "Test club"})
    await db.club_memberships.insert_many(
        [{"club_id": club, "user_id": p["_id"], "status": "active"} for p in players[:2]]
    )
    await db.games.update_one({}, {"$set": {"club_id": club, "status": "payment_collection", "price": 123}})
    owner, viewer = players[:2]
    url = "/football/" + str(owner["_id"])
    app.dependency_overrides[get_current_user] = lambda: viewer
    assert (await client.get(url)).json() == {}
    app.dependency_overrides[get_current_user] = lambda: owner
    me = (await client.get("/football/me")).json()
    assert me["stats"]["won"] == me["stats"]["goals"] == 1 and len(me["achievements"]) == 3
    assert me["clubs"] == [{"id": str(club), "name": "Test club"}]
    assert (
        await client.put("/football/me", json={"visibility": {"profile": [str(ObjectId())]}})
    ).status_code == 403
    prefs = {
        "formats": [5],
        "level": "pro",
        "height_cm": 178,
        "self_scores": dict.fromkeys(["PAC", "SHO", "PAS", "DRI", "DEF", "PHY"], 10),
        "visibility": {"profile": [str(club)], "history": [str(club)], "stats": [str(club)]},
    }
    assert (await client.put("/football/me", json={"visibility": {"history": [str(club)]}})).is_success
    app.dependency_overrides[get_current_user] = lambda: viewer
    only_history = (await client.get(url)).json()
    assert set(only_history) == {"history"}
    assert only_history["history"][0]["games"][0]["score"] == [1, 0]
    for private in ("time_ms", "goals", "assists", "feedback", "mvp", "timed_matches"):
        assert private not in str(only_history)
    app.dependency_overrides[get_current_user] = lambda: owner
    assert (await client.put("/football/me", json=prefs)).is_success
    assert (await client.get("/football/me")).json()["ratings"]["raters"] == 0
    app.dependency_overrides[get_current_user] = lambda: viewer
    shared = (await client.get(url)).json()
    assert set(shared) == {"stats", "profile", "history"}
    assert "height_cm" not in str(shared) and "grades" not in str(shared) and shared["stats"]["won"] == 1
    await db.games.update_one({}, {"$set": {"is_public": False}})
    hidden = (await client.get(url)).json()
    assert not hidden["history"] and not hidden["stats"]["meetings"]
    await db.club_memberships.update_one({"user_id": viewer["_id"]}, {"$set": {"status": "left"}})
    assert (await client.get(url)).status_code == 403
    fix = {
        "match_id": 1,
        "event_id": snap["goals"][0]["id"],
        "team_id": "A",
        "void": True,
        "reason": "Судья отменил",
    }
    live = path + "/live"
    assert (await client.post(live + "/commands", json=command(snap, "ReviseGoal", **fix))).status_code == 403
    app.dependency_overrides[get_current_user] = lambda: users[0]
    before = [p async for p in db.participants.find({})]
    revised = await send(client, live, snap, "ReviseGoal", **fix)
    assert revised["result"]["revision"] == 2 and revised["corrections"][0]["reason"] == fix["reason"]
    game = await db.games.find_one({})
    assert game["status"] == "payment_collection" and game["price"] == 123
    assert before == [p async for p in db.participants.find({})]
    app.dependency_overrides[get_current_user] = lambda: owner
    assert "corrections" not in (await client.get(live)).json()
    after = (await client.get("/football/me")).json()
    assert after["stats"]["drawn"] == 1 and after["stats"]["goals"] is None
    assert [a["code"] for a in after["achievements"]] == ["debut"]
    assert not await GameRepository(db).cancel_game(str(game["_id"]))
    assert (await client.get("/football/me")).json()["history"] == after["history"]


@pytest.mark.asyncio
async def test_cancel_finished_game_without_collection_hides_history_and_votes(env):
    db, client, path, _ = env
    _, _, players = await played_game(env)
    app.dependency_overrides[get_current_user] = lambda: players[0]
    game = await db.games.find_one({})
    assert game["status"] == "finished"
    assert (await client.get("/football/me")).json()["history"]
    assert await GameRepository(db).cancel_game(str(game["_id"]))
    assert not (await client.get("/football/me")).json()["history"]
    assert (await client.get("/football" + path + "/votes")).status_code == 404


@pytest.mark.asyncio
async def test_live_reserve_substitution_personal_history_and_guest(env):
    db, client, path, users = env
    live = path + "/live"
    game = await db.games.find_one({})
    await ParticipantRepository(db).join_player(game, users[16])
    reserve = await db.participants.find_one({"user_id": users[16]["_id"]})
    assert reserve["status"] == "reserve"
    reserve_id = str(reserve["_id"])
    guest = (
        await client.post(
            "/admin" + path + "/participants/guest", json={"display_name": "Guest", "status": "reserve"}
        )
    ).json()["id"]
    snap = await prepare(client, path)
    people = [p["id"] for p in snap["people"] if p["status"] == "confirmed"]
    teams = snap["teams"]
    for idx, team in enumerate(teams):
        team["players"] = people[idx * 5 : (idx + 1) * 5]
        team["ordered"] = True
    snap = await send(client, live, snap, "SetTeams", teams=teams, size=5)
    assert snap["state"] == "draft" and (await client.get(live)).json()["teams"] == teams
    snap = await send(client, live, snap, "ReadySession")
    snap = await send(client, live, snap, "StartSession", pair=["A", "B"])
    assert set(snap["bench"]["A"]) == {reserve_id, guest}
    for team_id, outgoing, incoming in [("A", people[0], reserve_id), ("B", people[5], guest)]:
        snap = await send(
            client,
            live,
            snap,
            "Substitute",
            team_id=team_id,
            match_id=1,
            outgoing_id=outgoing,
            incoming_id=incoming,
        )
    snap = await send(client, live, snap, "RecordGoal", team_id="A", match_id=1)
    snap = await send(
        client, live, snap, "AttributeGoal", event_id=snap["goals"][0]["id"], scorer_id=reserve_id
    )
    snap = await send(client, live, snap, "EndSession", reason="Готово")
    snap = await send(client, live, snap, "FinalizeSession")
    assert await db.participants.find_one({"_id": reserve["_id"]}) == reserve
    app.dependency_overrides[get_current_user] = lambda: users[16]
    view = (await client.get(live)).json()
    assert view["can_vote"] and "minutes_ms" not in view["matches"][0]
    row = (await client.get("/football/me")).json()["history"][0]
    assert row["goals"] == row["won"] == 1 and row["time_ms"] > 0
    endpoint = "/football" + path + "/votes"
    assert len((await client.get(endpoint)).json()["players"]) == 11
    assert (
        await client.post(endpoint, json={"session_id": snap["session_id"], "target_id": guest})
    ).status_code == 422


@pytest.mark.asyncio
async def test_nonfootball_live_is_excluded_from_results_and_votes(env):
    db, client, path, users = env
    _, _, players = await played_game(env)
    app.dependency_overrides[get_current_user] = lambda: players[0]
    endpoint = "/football" + path + "/votes"
    assert (await client.get("/football/me")).json()["history"]
    await db.games.update_one({}, {"$set": {"live.sport_code": "tennis"}})
    assert (await client.get("/football/me")).json()["history"] == []
    assert (await client.get(endpoint)).status_code == 404
    app.dependency_overrides[get_current_user] = lambda: users[0]
    assert (await client.get(path + "/live")).status_code == 409
    await db.games.update_one({}, {"$unset": {"live.sport_code": ""}})
    assert (await client.get(path + "/live")).json()["sport_code"] == "football"
    app.dependency_overrides[get_current_user] = lambda: players[0]
    assert (await client.get("/football/me")).json()["history"]


@pytest.mark.asyncio
async def test_operator_break_sides_and_substitute_survive_reload(env):
    _, client, path, _ = env
    live = path + "/live"
    snap = await prepare(client, path)
    snap = await send(client, live, snap, "SetRules", mode="time", periods=2, period_seconds=1500)
    snap = await send(client, live, snap, "ReadySession")
    snap = await send(client, live, snap, "StartSession", pair=["A", "B"])
    snap = await send(client, live, snap, "RecordGoal", team_id="B", match_id=1, auto_pause=True)
    reload = (await client.get(live)).json()
    assert reload["current_match"]["auto_resume_at"] == snap["goals"][0]["at"] + 10000
    snap = await send(client, live, snap, "EndPeriod", match_id=1)
    assert snap["bench"] == {"A": [], "B": []}
    snap = await send(client, live, snap, "ResumeClock", clock="change")
    snap = await send(client, live, snap, "SwapEnds", match_id=1)
    snap = (await client.get(live)).json()
    assert snap["current_match"]["ends_swapped"]
    snap = await send(client, live, snap, "StartNext")
    assert snap["current_match"]["score"] == [0, 1] and "SwapEnds" not in snap["allowed_actions"]
