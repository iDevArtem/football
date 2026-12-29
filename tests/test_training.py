"""Footbolink coaching and service contracts against two isolated MongoDB topologies."""

import asyncio
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
from bson import ObjectId as oid
from test_venues import instance, pilot, key

from app.repositories.venues import stamp
from app.services import training_notifications
from app.services.training import MIN, HOLD, RESPONSE

pytestmark = pytest.mark.asyncio


class Desk:
    def __init__(self, p):
        self.p = p
        self.db = p.db
        self.ids = [str(u["_id"]) for u in p.users]
        self.owner = self.ids[1]
        self.start = (stamp() // MIN + 3000) * MIN

    async def send(self, path, who=1, code=200, **data):
        response = await self.p.c.post("/training" + path, headers={"test": str(who)},
                                       json={"key": key(), **data})
        assert response.status_code == code, response.text
        return response.json()

    async def view(self, who=1):
        res = await self.p.c.get("/training", headers={"test": str(who)})
        assert res.status_code == 200, res.text
        return res.json()

    async def schedule(self, who):
        res = await self.p.c.get("/training/schedule", headers={"test": str(who)})
        assert res.status_code == 200, res.text
        return res.json()

    async def update(self, **values):
        await self.db.football_training.update_one({"_id": self.owner}, {"$set": values})

    async def doc(self):
        return await self.db.football_training.find_one({"_id": self.owner})

    async def create(self, **kw):
        return await self.send("/lessons", **{
            "format": "individual", "title": "Удары", "place": "Поле", "city": "Киев",
            "capacity": 1, "price": 5000, "zone": "Europe/Kyiv", "start": self.start,
            "duration": 60, **kw,
        })

    async def act(self, ident, action, who=1, code=200, **params):
        item = (await self.doc())["lessons"][ident]
        return await self.send(f"/{self.owner}/lessons/{ident}", who, code, action=action,
                               **{"revision": item["revision"], **params})

    async def profile(self):
        await self.send("/profile", name="Тренер", city="Киев", description="Опыт", experience="Пять лет")

    async def offer(self, **kw):
        return await self.send("/offers", **{
            "title": "Вратарь", "category": "keeper", "place": "Арена", "city": "Киев",
            "starts": [self.start, self.start + 20 * MIN], "price": 12000, "duration": 60,
            "description": "На матч", "field_required": False, **kw,
        })

    async def request(self, offer, who=2, **kw):
        return await self.send(f"/{self.owner}/orders", who, **{
            "offer": offer, "revision": 1, "start": self.start, **kw,
        })

    async def order(self, ident, action, who=1, code=200, **kw):
        rev = (await self.doc())["orders"][ident]["revision"]
        return await self.send(f"/{self.owner}/orders/{ident}", who, code,
                               action=action, **{"revision": rev, **kw})


@pytest_asyncio.fixture
async def desk(pilot):
    await pilot.db.users.update_many({}, {"$set": {"football.age_group": "25–34"}})
    return Desk(pilot)


async def test_series_fifo_single_lesson_attendance_and_payment(desk):
    d = desk
    a, b = (await d.create(count=2))["ids"]
    await d.act(a, "publish", future=True)
    await d.act(a, "program", exercises=[{"name": "Пасы", "minutes": 15}])
    assert not (await d.doc())["lessons"][b]["exercises"]
    await d.send("/tickets", code=404, player=d.ids[2], count=1, price=5000, until=d.start + MIN)
    await d.act(a, "join", 2, 422, ticket=str(oid()))
    await d.act(a, "join", 2)
    await d.act(b, "join", 2)
    await d.act(a, "join", 3)
    assert (await d.view(3))["lessons"][0]["my"]["state"] == "reserve"
    assert "tickets" not in await d.view(2)
    await d.act(a, "leave", 2)
    assert (await d.view(3))["lessons"][0]["my"]["state"] == "main"
    assert "tickets" not in await d.doc()
    await d.update(**{f"lessons.{b}.start": stamp() - MIN})
    await d.act(b, "start")
    await d.act(b, "finish", code=409)
    entry = (await d.doc())["lessons"][b]["players"][d.ids[2]]["entry"]
    await d.act(b, "attendance", player=entry, present=False)
    await d.act(b, "finish")
    await d.act(b, "review", 2, 403, note="Тест", stars=4)
    await d.send("/payments", code=422, kind="ticket", id=str(oid()), amount=5000, revision=1)
    revision = (await d.doc())["lessons"][b]["revision"]
    bill = dict(kind="lesson", id=b, player=entry, amount=5000, revision=revision, key=key())
    await d.send("/payments", **bill)
    await d.send("/payments", **bill)
    await d.send("/payments", code=409, **{**bill, "revision": revision+1, "key": key()})
    await d.send("/payments", kind="lesson", id=b, player=entry, amount=1000, revision=revision+1, refund=True)
    bills = {lesson["id"]: lesson["my"]["bill"] for lesson in (await d.view(2))["lessons"]}
    assert bills[b]["paid"] == 5000 and bills[b]["refunded"] == 1000
    assert bills[a]["paid"] == bills[a]["refunded"] == 0


async def test_overlap_holds_disputes_and_deadlines(desk):
    d = desk
    await d.profile()
    offer = (await d.offer())["id"]
    a = (await d.request(offer))["id"]
    b = (await d.request(offer, 3, start=d.start + 20 * MIN))["id"]
    await d.order(a, "accept")
    row = (await d.doc())["orders"][a]
    assert row["until"] - row["history"][-1]["at"] == HOLD
    clash = (await d.create())["id"]
    await d.act(clash, "publish", code=409)
    await d.order(b, "accept", code=409)
    await d.update(**{f"orders.{a}.until": stamp() - 1})
    await d.order(a, "confirm", 2, 409)
    await d.order(b, "accept")
    await d.order(b, "confirm", 3)
    await d.send(f"/offers/{offer}/archive")
    await d.update(**{f"orders.{b}.end": stamp() - 1})
    await d.order(b, "performed")
    row = (await d.doc())["orders"][b]
    assert row["deadline"] - row["history"][-1]["at"] == RESPONSE
    await d.order(b, "dispute", 3, note="Ошибка")
    await d.update(**{f"orders.{b}.deadline": 1})
    await d.order(b, "resolve_completed", 1, 403, note="Сам")
    await d.send("/payments", code=409, kind="order", id=b, revision=5, amount=5000)
    await d.order(b, "resolve_completed", 0, note="Проверено")
    await d.order(b, "review", 3, note="Всё хорошо", stars=5)
    await d.order(b, "review", 3, 409, note="Повтор", stars=5)
    assert (await d.view())["offers"][0]["rating"] == 5
    assert not (await d.view(0))["orders"]


async def test_qualification_age_and_hidden_profiles(desk):
    d = desk
    await d.profile()
    await d.offer(category="coach", code=403)
    ident = (await d.send("/credentials", category="coach", proof="Личный документ"))["id"]
    assert "документ" not in str(await d.view(3))
    await d.send(f"/{d.owner}/verify", 0, category="coach", request=ident,
                 until=d.start + 86400000, note="Проверено")
    offer = (await d.offer(category="coach"))["id"]
    listing = (await d.p.c.get("/training/public")).json()
    assert "Личный" not in str(listing) and listing["offers"][0]["verified"]
    await d.db.users.update_one({"_id": oid(d.ids[2])}, {"$unset": {"football": ""}})
    await d.request(offer, 2, code=403)
    lesson = (await d.create(format="group", capacity=3, coach="coach"))["id"]
    await d.act(lesson, "publish")
    await d.act(lesson, "join", 2)
    assert "players" not in (await d.view(3))["lessons"][0]
    assert d.ids[2] not in str(await d.view())
    await d.update(**{"checks.coach.until": stamp() - 100})
    assert not (await d.view(3))["offers"]
    await d.act(lesson, "join", 3, 409)


async def test_same_account_venue_cannot_be_coupled_twice(desk):
    d = desk
    sid = await d.p.space()
    bid = await d.p.reserve(sid)
    booking = (await d.p.view(2))["bookings"][0]
    rental = dict(venue=d.p.url.split("/")[-1], booking=bid)
    await d.profile()
    d.start = booking["start"]
    offer = (await d.offer(field_required=True))["id"]
    order = (await d.request(offer))["id"]
    await d.order(order, "accept")
    await d.order(order, "confirm", 2, 409)
    await d.order(order, "confirm", 2, rental=rental)
    dates = await d.p.c.get("/schedule", headers={"test": "2"})
    assert dates.status_code == 200 and dates.headers["Cache-Control"] == "private, no-store"
    rows = {row["kind"]: row for row in dates.json()}
    assert rows["order"]["rental"] == rental
    assert rows["booking"]["id"] == bid and rows["booking"]["venue"] == rental["venue"]
    assert "client" not in rows["order"] and "owner" not in rows["booking"]
    for who in ("0", "1", "3"):
        assert (await d.p.c.get("/schedule", headers={"test": who})).json() == []
    personal = await d.p.c.get("/training?player=1", headers={"test": "1"})
    assert personal.status_code == 200
    assert not any(personal.json()[k] for k in ("checks", "offers", "profile", "orders", "requests"))
    assert (await d.view(1))["orders"][0]["id"] == order
    assert (await d.p.c.get("/finance?player=1", headers={"test": "1"})).json()["operations"] == []
    payments = (await d.p.c.get("/finance?player=1", headers={"test": "2"})).json()["operations"]
    assert {row["id"] for row in payments} == {order, bid}
    for route, key, ids in (("/finance", "operations", {order, bid}), ("/training", "orders", {order})):
        staff = await d.p.c.get(route + "?work=1", headers={"test": "1"})
        assert {row["id"] for row in staff.json()[key]} == ids
        client = await d.p.c.get(route + "?work=1", headers={"test": "2"})
        assert client.json()[key] == []
        assert (await d.p.c.get(route + "?work=1&player=1", headers={"test": "1"})).status_code == 422
    await d.p.command(bid, "cancel", 1, 2, 409)
    await d.order(order, "cancel", 2)
    assert (await d.p.view(2))["bookings"][0]["state"] == "confirmed"
    await d.p.command(bid, "cancel", 1, 2)


async def test_concurrent_last_seat_and_alerts(desk, monkeypatch):
    d = desk
    a = (await d.create())["id"]
    await d.act(a, "publish")
    await asyncio.gather(*(d.act(a, "join", who, revision=2) for who in (2, 3)))
    players = (await d.doc())["lessons"][a]["players"]
    assert sorted(p["state"] for p in players.values()) == ["main", "reserve"]
    await d.db.users.update_one({"_id": oid(d.owner)}, {"$set": {"training_alerts": True, "bot_started": True}})
    dm = AsyncMock()
    monkeypatch.setattr(training_notifications, "notify_user_dm", dm)
    await training_notifications.training_job(None)
    await training_notifications.training_job(None)
    dm.assert_awaited_once()
    link = dm.await_args.kwargs["link"]
    assert (link.start_param, link.path) == ("training_work", "/training?tab=mine&work=1")
    assert d.ids[2] not in str(dm.call_args)



async def club_for(d):
    club = oid()
    await d.db.clubs.insert_one({"_id": club, "name": "Факел", "city": "Киев", "is_active": True})
    for who, role in [(1, "owner"), (2, "player")]:
        await d.db.club_memberships.insert_one({
            "club_id": club, "user_id": oid(d.ids[who]), "roles": [role], "status": "active"
        })
    await d.db.users.update_many({}, {"$set": {
        "community": {"alias": "Игрок", "scope": "clubs", "city": "Киев", "invites": True}
    }})
    return str(club)


async def test_coaching_manual_reserve_attendance_and_private_advice(desk):
    d = desk
    await d.profile()
    check_id = (await d.send("/credentials", category="coach", proof="Реестр"))["id"]
    await d.send(f"/{d.owner}/verify", 0, request=check_id, category="coach",
                 until=d.start + 86400000, note="Проверено")
    a = (await d.create(coach="coach"))["id"]
    await d.act(a, "publish")
    await d.act(a, "join", 2)
    entry = (await d.view())["lessons"][0]["players"][0]["entry"]
    await d.act(a, "join", 3, 422, player=entry)
    await d.act(a, "reserve", player=entry)
    await d.act(a, "join", 3)
    await d.act(a, "leave", 3)
    assert (await d.view(2))["lessons"][0]["my"]["state"] == "reserve"
    assert (await d.view(2))["lessons"][0]["my"]["manual"]
    await d.act(a, "promote", player=entry)
    await d.update(**{f"lessons.{a}.start": stamp() - MIN})
    await d.act(a, "start")
    await d.act(a, "attendance", player=entry, present=True)
    assert (await d.view(2))["lessons"][0]["my"]["present"]
    await d.act(a, "finish")
    await d.act(a, "finish", code=409)
    assert (await d.view(2))["lessons"][0]["state"] == "finished"
    await d.act(a, "recommend", player=entry, note="Работай левой")
    await d.act(a, "review", 2, stars=4, note="Полезно")
    assert (await d.view())["lessons"][0]["rating"] == 4
    assert "Работай" in str(await d.view(2))
    assert "Работай" not in str(await d.view(0))
    assert "Работай" not in str(await d.view(3))
    await d.db.users.update_one({"_id": oid(d.ids[2])}, {"$set": {"community_blocks": [oid(d.owner)]}})
    assert "Работай" not in str(await d.view(2))


async def test_call_conversion_private_invite_and_withdrawal(desk):
    d = desk
    club = await club_for(d)
    await d.db.users.update_one({"_id": oid(d.ids[2])}, {"$unset": {"football": ""}})
    cid = oid()
    await d.db.calls.insert_one({
        "_id": cid, "owner": oid(d.owner), "expires": d.start, "start": d.start,
        "end": d.start + 60 * MIN, "game": None, "version": 1, "places": 2, "club": oid(club),
        "responses": {d.ids[2]: {"state": "accepted"}},
    })
    a = (await d.create(call=str(cid), club=club, private=True, price=0))["id"]
    assert a == str(cid)
    assert (await d.db.calls.find_one({"_id": cid}))["training"] == a
    res = await d.p.c.post(f"/community/calls/{cid}/game", headers={"test": "1"},
                           json={"field": "Поле", "capacity": 8, "title": "Игра", "hourly_rate": 0})
    assert res.status_code == 409, res.text
    assert not (await d.view(2))["lessons"]
    await d.act(a, "publish")
    assert (await d.view(2))["lessons"][0]["invited"]
    await d.act(a, "join", 3, 403)
    await d.act(a, "join", 2)
    await d.act(a, "leave", 2)
    await d.db.calls.update_one({"_id": cid}, {"$set": {f"responses.{d.ids[2]}.state": "withdrawn"}})
    assert not (await d.view(2))["lessons"]
    await d.act(a, "join", 2, 403)
    await d.act(a, "invite", player=d.ids[2])
    assert (await d.view(2))["lessons"][0]["invited"]
    await d.act(a, "withdraw_invite", player=d.ids[2])
    await d.act(a, "join", 2, 403)


async def test_automatic_completion_and_private_rating(desk):
    d = desk
    club = await club_for(d)
    await d.profile()
    offer = (await d.offer(club=club))["id"]
    assert not (await d.view(3))["offers"]
    assert not (await d.p.c.get("/training/public")).json()["offers"]
    ident = (await d.request(offer))["id"]
    await d.order(ident, "accept")
    await d.order(ident, "confirm", 2)
    await d.update(**{f"orders.{ident}.end": stamp() - 1})
    await d.order(ident, "performed")
    await d.update(**{f"orders.{ident}.deadline": stamp() - 1})
    assert (await d.view(2))["orders"][0]["state"] == "completed"
    await training_notifications.training_job(None)
    await d.order(ident, "dispute", 2, 403, note="Поздно")
    await d.order(ident, "review", 2, note="Клубный отзыв", stars=4)
    assert (await d.view(2))["offers"][0]["rating"] == 4
    await d.offer(id=offer, revision=1)
    assert "Клубный" not in str((await d.p.c.get("/training/public")).json())
    assert not (await d.view(3))["offers"][0]["reviews"]


async def test_series_conflict_is_atomic_and_move_preserves_single_booking(desk):
    d = desk
    a, b = (await d.create(count=2))["ids"]
    other = (await d.create(start=d.start + 7 * 86400000))["id"]
    await d.act(other, "publish")
    result = await d.act(a, "publish", future=True, code=409)
    assert "занято" in result["detail"]
    assert (await d.doc())["lessons"][a]["state"] == "draft"
    await d.act(other, "cancel")
    await d.act(a, "publish", future=True)
    await d.act(a, "join", 2)
    await d.act(a, "move", start=d.start + 60 * MIN)
    assert (await d.view(2))["lessons"][0]["my"]["bill"]["amount"] == 5000
    await d.act(a, "cancel", future=True)
    assert (await d.view(2))["lessons"][0]["state"] == "cancelled"
    assert (await d.doc())["lessons"][b]["state"] == "cancelled"



async def test_club_practice_without_age_and_minute_reminder(desk, monkeypatch):
    d = desk
    club = await club_for(d)
    await d.db.users.update_one({"_id": oid(d.ids[2])}, {"$unset": {"football": ""}})
    await d.create(who=2, price=0, code=403)
    await d.create(who=2, club=club, code=403)
    lesson = (await d.create(who=2, club=club, price=0, format="group", capacity=3))["id"]
    await d.send(f"/{d.ids[2]}/lessons/{lesson}", 2, action="publish", revision=1)
    await d.send(f"/{d.ids[2]}/lessons/{lesson}", 1, action="join", revision=2)
    assert not (await d.view(3))["lessons"]
    assert not await d.schedule(3)
    [row] = await d.schedule(1)
    assert row["id"] == lesson and row["my"] == {"state": "main"}
    assert not {"players", "reviews", "invites", "owner", "exercises", "bill"} & row.keys()
    assert "players" not in (await d.schedule(2))[0]
    await d.send("/alerts", enabled=True)
    await d.db.users.update_one({"_id": oid(d.owner)}, {"$set": {"bot_started": True}})
    dm = AsyncMock()
    monkeypatch.setattr(training_notifications, "notify_user_dm", dm)
    await training_notifications.training_job(None)
    dm.assert_not_awaited()
    monkeypatch.setattr(training_notifications, "stamp", lambda: d.start - 59 * MIN)
    await training_notifications.training_job(None)
    await training_notifications.training_job(None)
    dm.assert_awaited_once()
    assert "Поле" not in str(dm.call_args)


async def test_unavailable_booking_cannot_replace_existing_rental(desk):
    d = desk
    sid = await d.p.space()
    bid = await d.p.reserve(sid)
    booking = (await d.p.view(2))["bookings"][0]
    ref = {"venue": d.p.url.split("/")[-1], "booking": bid}
    d.start = booking["start"]
    a = (await d.create())["id"]
    await d.act(a, "publish", rental=ref, code=404)
    b = (await d.create(who=2))["id"]
    path = f"/{d.ids[2]}/lessons/{b}"
    await d.send(path, 2, action="publish", revision=1, rental=ref)
    await d.send(path, 2, 409, action="move", revision=2, start=d.start + MIN, rental=ref)
    await d.p.command(bid, "cancel", 1, 2, 409)
    await d.send(path, 2, action="cancel", revision=2)
    assert (await d.p.view(2))["bookings"][0]["state"] == "confirmed"



async def test_personal_schedule_excludes_host_guests_and_departed_players(desk):
    d = desk
    lesson = (await d.create())["id"]
    await d.act(lesson, "publish")
    for who in (2, 3):
        await d.act(lesson, "join", who)

    async def rows(who):
        response = await d.p.c.get("/schedule", headers={"test": str(who)})
        assert response.status_code == 200
        return response.json()

    assert await rows(1) == []
    assert (await rows(2))[0]["entry"] == "main"
    assert (await rows(3))[0]["entry"] == "reserve"
    assert "players" not in (await rows(2))[0]
    await d.act(lesson, "leave", 2)
    assert await rows(2) == []
    assert (await rows(3))[0]["entry"] == "main"
