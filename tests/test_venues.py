import asyncio
import socket
import subprocess
import time
from datetime import UTC, date, datetime, timedelta
from unittest.mock import AsyncMock
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest
import pytest_asyncio
from bson import ObjectId
from fastapi import HTTPException, Request
from httpx import ASGITransport, AsyncClient
from pymongo import AsyncMongoClient, MongoClient

from app.api.dependencies import get_current_user, get_optional_user
from app.db import mongo
from app.main import app
from app.repositories.venues import VenueRepository, stamp
from app.services import venue_notifications
from app.services.booking import Plan, Reserve, instant, local, preview, queue_change, reserve
from app.shared.calendars import CalendarScope


def test_local_clock():
    zone = ZoneInfo("Europe/Berlin")
    with pytest.raises(HTTPException):
        instant(date(2025, 3, 30), "02:30", zone, None)
    d = date(2025, 10, 26)
    with pytest.raises(HTTPException):
        instant(d, "02:30", zone, None)
    assert instant(d, "02:30", zone, 1) - instant(d, "02:30", zone, 0) == 3600000
    assert local(instant(d, "03:30", zone, None), zone).hour == 3


@pytest.fixture(scope="module", params=[False, True], ids=["single", "replica"])
def instance(tmp_path_factory, request, mongod_executable):
    root = tmp_path_factory.mktemp("venues")
    with socket.socket() as sock:
        sock.bind(("127.0.0.1", 0))
        port = sock.getsockname()[1]
    cmd = [
        mongod_executable,
        "--bind_ip",
        "127.0.0.1",
        "--port",
        str(port),
        "--dbpath",
        str(root),
        "--nounixsocket",
        "--logpath",
        str(root / "mongo.log"),
    ]
    if request.param:
        cmd += ["--replSet", "calendar"]
    proc = subprocess.Popen(cmd)
    try:
        with MongoClient("127.0.0.1", port, directConnection=True, serverSelectionTimeoutMS=10000) as conn:
            assert conn.admin.command("getCmdLineOpts")["parsed"]["storage"]["dbPath"] == str(root)
            if request.param:
                conn.admin.command(
                    "replSetInitiate",
                    {"_id": "calendar", "members": [{"_id": 0, "host": f"127.0.0.1:{port}"}]},
                )
                for _ in range(150):
                    if conn.admin.command("hello")["isWritablePrimary"]:
                        break
                    time.sleep(0.1)
                else:
                    pytest.fail("temporary replica did not elect a primary")
        yield port, request.param
    finally:
        if proc.poll() is None:
            proc.terminate()
        proc.wait(timeout=20)


def key():
    return uuid4().hex


class Pilot:
    def __init__(self, c, db):
        self.c = c
        self.db = db
        self.url = "/venues"
        self.day = (datetime.now(UTC).date() + timedelta(days=4)).isoformat()

    async def send(self, path, who=0, code=200, **body):
        res = await self.c.post(
            self.url + path,
            json={"key": key(), **body} if path != "/preview" else body,
            headers={"test": str(who)},
        )
        if code:
            assert res.status_code == code, res.text
            return res.json()
        return res

    async def view(self, who=0, path=""):
        response = await self.c.get(self.url + path, headers={"test": str(who)})
        assert response.is_success, response.text
        return response.json()

    async def space(self, **changes):
        obj = {"name": "Поле", "capacity": 12, "rate": 60000, "sports": ["Футбол"], **changes}
        return (await self.send("/settings", 1, space=obj, version=(await self.view())["config"]))["id"]

    async def offer(self, sid, who=2, **changes):
        plan = {"space": sid, "date": self.day, "time": "18:00", "duration": 60, **changes}
        price = await self.send("/preview", who, **plan)
        return {"plan": plan, "quote": price["quote"], "key": key()}, price["rows"]

    async def reserve(self, sid, who=2, **changes):
        body, _ = await self.offer(sid, who, **changes)
        return (await self.send("/reserve", who, **body))["ids"][0]

    async def command(self, bid, action, revision, who=1, code=200, **data):
        return await self.send("/bookings/" + bid, who, code, action=action, revision=revision, **data)


@pytest_asyncio.fixture
async def pilot(instance, monkeypatch):
    port, replica = instance
    async with AsyncMongoClient("127.0.0.1", port, directConnection=True, tz_aware=True) as conn:
        db = conn["test_" + key()]
        await mongo.create_indexes(db)
        monkeypatch.setattr(mongo, "_db", db)
        monkeypatch.setattr(mongo, "transactions", await mongo.supports_transactions(db))
        assert mongo.transactions == replica
        users = [
            {"_id": ObjectId(), "display_name": "Private " + str(i), "is_super_admin": i == 0}
            for i in range(4)
        ]
        await db.users.insert_many(users)

        def login(request: Request):
            return users[int(request.headers["test"])]

        for dep in (get_current_user, get_optional_user):
            monkeypatch.setitem(app.dependency_overrides, dep, login)
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as c:
            p = Pilot(c, db)
            p.users = users
            p.venue = {
                "name": "Арена",
                "city": "Киев",
                "address": "Парк",
                "lat": 50.5,
                "lng": 30.5,
                "managers": [str(users[1]["_id"])],
            }
            await p.send("", 2, 403, venue=p.venue)
            p.url += "/" + (await p.send("", venue=p.venue))["id"]
            yield p


@pytest.mark.asyncio
async def test_race_replay_partial_and_move(pilot):
    p = pilot
    a, b = await p.space(), await p.space()
    payloads = [(await p.offer(a, i, time=t))[0] for i, t in [(2, "18:00"), (3, "18:30")]]
    results = await asyncio.gather(*(p.send("/reserve", i + 2, 0, **data) for i, data in enumerate(payloads)))
    assert sorted(r.status_code for r in results) == [200, 409]
    i = next(i for i, r in enumerate(results) if r.is_success)
    replay = await p.send("/reserve", i + 2, **payloads[i])
    assert replay == results[i].json()
    await p.send("/reserve", i + 2, 409, **payloads[i], partial=True)
    bid = replay["ids"][0]
    await p.reserve(a, time="19:30")
    plan, rows = await p.offer(a, count=3, time="18:30")
    assert bool(rows[0]["conflict"]) and not rows[1]["conflict"]
    await p.send("/reserve", 2, 409, **plan)
    assert len((await p.send("/reserve", 2, partial=True, **plan))["ids"]) == 2
    await p.reserve(b)
    if mongo.transactions:
        move, _ = await p.offer(b, i + 2, move=bid)
        await p.send("/reserve", i + 2, 409, **move)
        assert next(r for r in (await p.view())["bookings"] if r["id"] == bid)["space"] == a
        dest = b
    else:
        await p.send("/preview", i + 2, 409, move=bid, space=b, time="16:00", date=p.day, duration=60)
        dest = a
    assert await p.reserve(dest, i + 2, move=bid, time="16:00") == bid
    assert next(r for r in (await p.view())["bookings"] if r["id"] == bid)["space"] == dest
    assert not (await p.view(3 - i))["clients"]


@pytest.mark.asyncio
async def test_request_and_payments(pilot, monkeypatch):
    p = pilot
    sid = await p.space(
        manual=True, deposit=50, cancel_hours=240, tariffs=[{"start": "18:30", "end": "20:00", "rate": 80000}]
    )
    await p.send("/alerts", 2, enabled=True)
    bid = await p.reserve(sid)
    rival = await p.reserve(sid, 3)
    assert len((await p.view(2))["bookings"]) == 1
    await p.command(bid, "approve", 1, who=2, code=403)
    await p.command(bid, "approve", 1)
    await p.command(rival, "approve", 1, code=409)
    b = (await p.view(2))["bookings"][0]
    assert b["amount"] == 70000 and b["due"] == 35000 and b["state"] == "held" and "history" not in b
    await p.command(bid, "pay", 2, amount=10000)
    await p.command(bid, "pay", 3, amount=25000)
    assert (await p.view(2))["bookings"][0]["state"] == "confirmed"
    await p.command(bid, "cancel", 4, who=2)
    assert (await p.view())["bookings"][0]["cancel_requested"]
    await p.command(bid, "cancel", 5)
    await p.command(bid, "refund", 6, amount=36000, code=409)
    await p.command(bid, "refund", 6, amount=35000)
    await p.command(rival, "approve", 1)
    await p.db.venues.update_one({}, {"$set": {f"bookings.{rival}.until": 0}})
    await p.command(rival, "pay", 2, amount=35000)
    assert (await p.view(3))["bookings"][0]["state"] == "expired"
    assert not (await p.offer(sid))[1][0]["conflict"]
    dm = AsyncMock()
    monkeypatch.setattr(venue_notifications, "notify_user_dm", dm)
    await venue_notifications.venue_job(None)
    await venue_notifications.venue_job(None)
    assert dm.await_count == 1
    link = dm.await_args.kwargs["link"]
    assert link.start_param == "rental_" + p.url.split("/")[-1]
    assert link.path == p.url + "?tab=bookings&player=1"
    assert not await p.db.payments.count_documents({})


def test_manager_with_personal_booking_gets_both_changes():
    doc = {"outbox": {}}
    actor = str(ObjectId())
    venue = str(ObjectId())
    queue_change(doc, actor, personal=False)
    tag = doc["outbox"][actor]
    assert venue_notifications.booking_link(venue, tag).start_param == "venue_work_" + venue
    queue_change(doc, actor, personal=False)
    assert doc["outbox"][actor] == tag
    queue_change(doc, actor, personal=True)
    assert venue_notifications.booking_link(venue, doc["outbox"][actor]).start_param == "bookings_" + venue


@pytest.mark.asyncio
async def test_blocks_access_rates_and_reviews(pilot):
    p = pilot
    sid = await p.space(buffer=15)
    await p.send("/settings", 1, 403, version=2, venue={**p.venue, "managers": [str(p.users[2]["_id"])]})
    await p.send("/settings", 2, 403, version=2, client={"name": "Test"})
    await p.send("/preview", 2, 403, space=sid, time="12:00", duration=60, date=p.day, block=True)
    block = await p.reserve(sid, 1, block=True, note="Уход за полем")
    assert (await p.offer(sid, time="19:00"))[1][0]["conflict"]
    assert not (await p.offer(sid, time="19:15"))[1][0]["conflict"]
    intervals = await p.view(2, "/calendar/" + sid + "?day=" + p.day)
    assert any(t["state"] == "busy" for t in intervals) and "Уход" not in str(intervals)
    await p.command(block, "cancel", 1)
    stale, _ = await p.offer(sid)
    await p.send(
        "/settings", 1, version=2, id=str(p.users[2]["_id"]), client={"name": "Частный", "rate": 12300}
    )
    await p.send("/reserve", 2, 409, **stale)
    bid = await p.reserve(sid)
    assert (await p.view(2))["bookings"][0]["amount"] == 12300
    await p.send("/settings", 0, 409, version=3, venue={**p.venue, "holidays": [p.day]})
    view = await p.view(3)
    assert not view["bookings"] and "Частный" not in str(view) and "managers" not in view["venue"]
    await p.command(bid, "review", 1, 2, 403, note="Супер", stars=5)
    await p.db.venues.update_one({}, {"$set": {f"bookings.{bid}.end": 0}})
    await p.command(bid, "complete", 1)
    await p.command(bid, "review", 2, 2, note="Супер", stars=5)
    assert not (await p.view(3))["reviews"]
    await p.command(bid, "publish", 3, 0)
    assert (await p.view(3))["rating"] == 5
    await p.command(bid, "review", 4, 2, 403, note="Повтор", stars=5)


@pytest.mark.asyncio
async def test_game_independence_series_and_permissions(pilot):
    p = pilot
    sid = await p.space()
    skip = (date.fromisoformat(p.day) + timedelta(weeks=1)).isoformat()
    bid = await p.reserve(sid, count=3, skip=[skip])
    own = (await p.view(2))["bookings"]
    assert len(own) == 2 and own[1]["start"] - own[0]["start"] >= 13 * 86400000
    game = {
        "created_by": p.users[2]["_id"],
        "status": "registration_open",
        "start_at": datetime.fromtimestamp(own[0]["start"] / 1000, UTC),
        "duration_minutes": 60,
    }
    gid = (await p.db.games.insert_one(game)).inserted_id
    await p.command(bid, "link", 1, 3, 404, game=str(gid))
    await p.command(bid, "link", 1, 2, game=str(gid))
    assert str(gid) not in str(await p.view(1))
    await p.db.games.update_one({}, {"$set": {"status": "cancelled"}})
    assert (await p.view(2))["bookings"][0]["state"] == "confirmed"
    assert await p.reserve(sid, 2, move=bid, future=True, time="16:00") == bid
    moved = (await p.view(2))["bookings"]
    assert [x["start"] for x in moved] == [x["start"] - 7200000 for x in own]
    await p.command(bid, "cancel", 3, 2, future=True)
    assert all(x["state"] == "cancelled" for x in (await p.view(2))["bookings"])
    await p.send("/settings", 0, version=2, venue={**p.venue, "managers": []})
    assert not (await p.view(1))["manage"]
    await p.send("/settings", 1, 403, version=3, client={"name": "Test"})
    assert not (await p.view(1))["clients"]


@pytest.mark.asyncio
async def test_manual_client_full_prepayment_and_holiday(pilot):
    p = pilot
    holiday = (date.fromisoformat(p.day) + timedelta(weeks=1)).isoformat()
    sid = await p.space(holidays=[holiday], deposit=100, manual=True)
    cid = (await p.send("/settings", 1, version=2, client={"name": "Тренер", "rate": 55555, "space": sid}))[
        "id"
    ]
    body, rows = await p.offer(sid, 1, count=2, client=cid)
    assert rows[0]["amount"] == rows[0]["due"] == 55555 and rows[1]["conflict"]
    bid = (await p.send("/reserve", 1, partial=True, **body))["ids"][0]
    await p.command(bid, "pay", 1, amount=55000)
    assert (await p.view(1))["bookings"][0]["state"] == "held"
    await p.command(bid, "pay", 2, amount=555)
    assert (await p.view(1))["bookings"][0]["state"] == "confirmed"
    assert not (await p.view(2))["bookings"]


@pytest.mark.asyncio
async def test_approval_checks_price_snapshot_and_visibility(pilot):
    p = pilot
    sid = await p.space(
        manual=True,
        tariffs=[
            {"start": "18:00", "end": "19:00", "rate": 45000},
            {"date": p.day, "start": "18:00", "end": "19:00", "rate": 70000},
        ],
    )
    bid = await p.reserve(sid)
    assert (await p.view(2))["bookings"][0]["amount"] == 70000
    s = (await p.view(1))["spaces"][sid]
    s["tariffs"] = []
    await p.send("/settings", 1, version=2, id=sid, space=s)
    await p.command(bid, "approve", 1, code=409)
    await p.command(bid, "reject", 1)
    assert (await p.view(2))["bookings"][0]["state"] == "rejected"
    await p.send("/settings", 0, version=3, venue={**p.venue, "published": False})
    assert (await p.c.get(p.url, headers={"test": "3"})).status_code == 404
    assert (await p.view(2))["bookings"][0]["amount"] == 70000
    await p.send("/preview", 2, 404, space=sid, time="18:00", duration=60, date=p.day)


@pytest.mark.asyncio
async def test_shared_hall_is_busy_but_private_across_products(pilot, monkeypatch):
    p = pilot
    sid = await p.space(buffer=15)
    stale, _ = await p.offer(sid, 3)
    bid = await p.reserve(sid)
    raw = await p.db.venues.find_one({})
    assert raw["bookings"][bid]["product"] == "footbolink"
    assert raw["bookings"][bid]["sport_code"] == "football"
    assert raw["spaces"][sid]["sports"] == ["football"]

    # Same account, same hall, another product. Even the Footbolink admin sees only occupancy.
    owner = str(p.users[2]["_id"])
    foreign = {
        "published": True, "managers": [owner], "listing": {sid: True},
        "clients": {owner: {"name": "Закрытый клиент"}}, "receipts": {},
        "alerts": [owner], "outbox": {owner: "private-event"},
    }
    other = {
        **raw["bookings"][bid], "product": "other", "sport_code": "volleyball",
        "note": "Закрытая бронь", "review": {"state": "publish", "stars": 1, "text": "Закрытый отзыв"},
    }
    await p.db.venues.update_one({}, {"$set": {
        "channels.other": foreign, f"bookings.{bid}": other,
        f"spaces.{sid}.sports": ["football", "volleyball"],
        "channels.footbolink.clients": {},
    }})
    for who in (0, 1, 2, 3):
        data = await p.view(who)
        assert not data["clients"] and not data["bookings"] and not data["reviews"]
        assert not data["votes"] and not data["personal"] and not data["alerts"]
        assert data["spaces"][sid]["sports"] == ["football"]
        assert data["manage"] == (who in (0, 1))
        assert data["busy"] == ([{
            "space": sid, "start": other["start"], "end": other["end"] + 900000,
        }] if who in (0, 1) else [])
        assert bid not in str(data) and "Закрыт" not in str(data)
        await p.command(bid, "cancel", 1, who, 404)
    intervals = await p.view(3, "/calendar/" + sid + "?day=" + p.day)
    assert {"start": other["start"], "end": other["end"] + 900000, "state": "busy"} in intervals
    await p.send("/reserve", 3, 409, **stale)
    assert (await p.offer(sid, time="19:00"))[1][0]["conflict"]
    await p.send("/preview", 2, 404, space=sid, move=bid, time="16:00", date=p.day, duration=60)
    await p.send("/settings", 0, 409, version=2, venue={**p.venue, "holidays": [p.day]})
    space = (await p.view())["spaces"][sid]
    await p.send("/settings", 1, version=2, id=sid, space={**space, "rate": 70000})
    await p.reserve(sid, time="19:15")
    dm = AsyncMock()
    monkeypatch.setattr(venue_notifications, "notify_user_dm", dm)
    await venue_notifications.venue_job(None)
    dm.assert_not_awaited()
    after = await p.db.venues.find_one({})
    assert after["channels"]["other"] == foreign
    assert after["bookings"][bid] == other
    assert after["spaces"][sid]["sports"] == ["football", "volleyball"]


@pytest.mark.asyncio
async def test_football_listing_and_direct_access(pilot):
    p = pilot
    hall = await p.space(sports=[" ФУТБОЛ "])
    court = await p.space()
    hidden = await p.space()
    await p.db.venues.update_one({}, {"$set": {
        f"spaces.{court}.sports": ["tennis"], f"spaces.{court}.name": "Корт",
    }, "$unset": {f"channels.footbolink.listing.{hidden}": ""}})
    catalog = (await p.c.get("/venues", headers={"test": "3"})).json()["items"]
    assert len(catalog) == 1 and list(catalog[0]["spaces"]) == [hall]
    plan = {"space": hall, "date": p.day, "time": "18:00", "duration": 60}
    await p.send("/preview", 3, 422, **plan, product="other")
    for who in (0, 3):
        assert list((await p.view(who))["spaces"]) == [hall]
        for sid in (court, hidden):
            res = await p.c.get(p.url + "/calendar/" + sid + "?day=" + p.day, headers={"test": str(who)})
            assert res.status_code == 404
            await p.send("/preview", who, 404, **{**plan, "space": sid})
            await p.send("/reserve", who, 404, plan={**plan, "space": sid}, quote="fake")
    space = (await p.view())["spaces"][hall]
    await p.send("/settings", 1, 404, id=court, space=space, version=4)
    await p.send("/settings", 1, 422, space={**space, "sports": ["tennis"]}, version=4)
    await p.db.venues.update_one({}, {"$rename": {"channels.footbolink": "channels.other"}})
    for who in (0, 1, 3):
        headers = {"test": str(who)}
        assert (await p.c.get("/venues", headers=headers)).json()["items"] == []
        assert (await p.c.get(p.url, headers=headers)).status_code == 404
        await p.send("/preview", who, 404, **plan)
        await p.send("/alerts", who, 404, enabled=True)


@pytest.mark.asyncio
async def test_old_calendar_keeps_receipts_and_owner_access(pilot, monkeypatch):
    p = pilot
    sid = await p.space()
    await p.send("/alerts", 2, enabled=True)
    body, _ = await p.offer(sid)
    result = await p.send("/reserve", 2, **body)
    bid = result["ids"][0]
    raw = await p.db.venues.find_one({})
    channel = raw.pop("channels")["footbolink"]
    for field in ("published", "managers"):
        raw["venue"][field] = channel.pop(field)
    raw["spaces"][sid].update(published=channel.pop("listing")[sid], sports=["Футбол", "Теннис"])
    raw.update(channel)
    del raw["bookings"][bid]["product"], raw["bookings"][bid]["sport_code"]
    await p.db.venues.replace_one({"_id": raw["_id"]}, raw)
    assert (await p.view(2))["bookings"][0]["id"] == bid
    assert await p.send("/reserve", 2, **body) == result
    await p.command(bid, "pay", 1, amount=100)
    dm = AsyncMock()
    monkeypatch.setattr(venue_notifications, "notify_user_dm", dm)
    await venue_notifications.venue_job(None)
    dm.assert_awaited_once()
    assert (await p.db.venues.find_one({}))["spaces"][sid]["sports"] == ["Футбол", "Теннис"]
    await p.db.venues.update_one({}, {"$set": {f"spaces.{sid}.sports": ["Теннис"]}})
    assert not (await p.view(2))["spaces"]
    assert (await p.c.get(p.url, headers={"test": "3"})).status_code == 404
    await p.command(bid, "cancel", 2, 2)
    await p.command(bid, "refund", 3, amount=100)
    assert (await p.view(2))["bookings"][0]["refunded"] == 100


@pytest.mark.asyncio
async def test_two_products_one_account_race_for_physical_hall(pilot):
    p = pilot
    sid = await p.space()
    vid = p.url.split("/")[-1]
    other = VenueRepository(CalendarScope("other", "volleyball"))
    listing = other.calendar.initial({**p.venue, "published": True})["channels"]["other"]
    listing["listing"][sid] = True
    await p.db.venues.update_one({}, {"$set": {
        "channels.other": listing, f"spaces.{sid}.sports": ["football", "volleyball"],
    }})
    actor = p.users[2]
    body, _ = await p.offer(sid)
    view = await other.read(p.db, vid)
    plan = Plan(**body["plan"])
    offer, _, _ = preview(view, plan, actor, stamp(), mongo.transactions)
    # Even an identical key from the same account belongs only to the issuing app.
    request = Reserve(key=body["key"], plan=plan, quote=offer["quote"])

    async def change(doc, now, _session):
        return reserve(doc, request, actor, now, mongo.transactions)

    async def book_elsewhere():
        try:
            await other.write(p.db, vid, actor, "reserve", request, change)
        except HTTPException as exc:
            return exc.status_code
        return 200

    here, there = await asyncio.gather(p.send("/reserve", 2, 0, **body), book_elsewhere())
    assert sorted([here.status_code, there]) == [200, 409]
    raw = await p.db.venues.find_one({})
    assert len(raw["bookings"]) == 1
    booking = next(iter(raw["bookings"].values()))
    assert booking["product"] == ("footbolink" if here.is_success else "other")
    assert booking["sport_code"] == ("football" if here.is_success else "volleyball")
    assert bool((await p.view(2))["bookings"]) == here.is_success
    assert bool((await other.read(p.db, vid))["bookings"]) == (there == 200)


@pytest.mark.asyncio
async def test_manager_as_player_uses_public_terms_and_sees_only_personal_bookings(pilot):
    p = pilot
    sid = await p.space(manual=True)
    other = await p.reserve(sid, 2)
    plan = {"space": sid, "date": p.day, "time": "19:00", "duration": 60}
    headers = {"test": "1"}
    quote = await p.c.post(p.url + "/preview?player=1", headers=headers, json=plan)
    assert quote.status_code == 200
    body = {"plan": plan, "quote": quote.json()["quote"]}
    bid = (await p.send("/reserve?player=1", 1, **body))["ids"][0]
    managed = await p.c.get("/venues?work=1", headers=headers)
    assert [row["id"] for row in managed.json()["items"]] == [p.url.split("/")[-1]]
    assert (await p.c.get("/venues?work=1", headers={"test": "2"})).json()["items"] == []
    assert (await p.c.get("/venues?work=1&player=1", headers=headers)).status_code == 422
    personal = await p.view(1, "?player=1")
    assert not personal["manage"] and not personal["clients"]
    assert [(b["id"], b["state"]) for b in personal["bookings"]] == [(bid, "requested")]
    assert not (await p.view(0, "?player=1"))["admin"]
    assert {b["id"] for b in (await p.view(1))["bookings"]} == {other, bid}
    await p.send(f"/bookings/{other}?player=1", 1, 404, action="approve", revision=1)
    await p.send(f"/bookings/{bid}?player=1", 1, 403, action="approve", revision=1)
    await p.command(bid, "approve", 1, 1)
    assert (await p.view(1, "?player=1"))["bookings"][0]["state"] == "confirmed"
