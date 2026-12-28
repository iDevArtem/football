"""Financial boundaries on standalone and replicated local MongoDB."""

import asyncio
from datetime import UTC, datetime

import pytest
import pytest_asyncio
from bson import ObjectId
from test_venues import instance, key, pilot

from app.footbolink import CALENDAR, PRODUCT
from app.services.finance import training_rows
from app.repositories.games import GameRepository
from app.repositories.payments import PaymentRepository
from app.repositories.venues import stamp
from app.services.payment_collection import payment_roster, start_collection
from app.shared import finance

pytestmark = pytest.mark.asyncio


class Desk:
    def __init__(self, p):
        self.p, self.db = p, p.db
        self.club, self.game = ObjectId(), ObjectId()
        self.ids = [x["_id"] for x in p.users]
        self.url = f"/clubs/{self.club}"

    async def get(self, path="", who=1, status=200):
        res = await self.p.c.get("/finance" + path, headers={"test": str(who)})
        assert res.status_code == status, res.text
        return res.json()

    async def send(self, path, who=1, status=200, **data):
        res = await self.p.c.post("/finance" + path, headers={"test": str(who)}, json={"key": key(), **data})
        assert res.status_code == status, res.text
        return res.json()

    async def club_op(self, action, who=1, status=200, **body):
        version = (await self.get(self.url, who))["version"]
        return await self.send(self.url, who, status, action=action, **{"version": version, **body})

    async def setup_game(self):
        game = {"_id": self.game, "created_by": self.ids[1], "status": "finished", "title": "Матч",
                "club_id": self.club, "start_at": datetime.now(UTC)}
        await self.db.games.insert_one(game)
        people = [{"_id": ObjectId(), "game_id": self.game, "status": "confirmed", "type": "player",
                   "position": i + 1, "user_id": self.ids[2] if i == 0 else ObjectId()} for i in range(14)]
        await self.db.participants.insert_many(people)
        repo = PaymentRepository(self.db)
        roster = await payment_roster(self.db, str(self.game), people, None, None, None)
        calc = await start_collection(self.db, game, roster, repo, minutes=90, hourly_rate=600,
                                      card_number="", recipient="", actor_id=self.ids[1])
        assert calc["rounding_minor"] == 1000 and calc["price_per_player"] == 65
        return people, repo


@pytest_asyncio.fixture
async def desk(pilot, monkeypatch):
    d = Desk(pilot)
    for path in ("app.api.routers.games", "app.api.routers.finance"):
        monkeypatch.setattr(path + ".trigger_all_paid_check", lambda *args: None)
        monkeypatch.setattr(path + ".trigger_sync", lambda *args: None)
    await d.db.clubs.insert_one({"_id": d.club, "is_active": True, "name": "Факел"})
    await d.db.club_memberships.insert_many([
        {"user_id": d.ids[i], "club_id": d.club, "status": "active", "roles": [role]}
        for i, role in [(1, "owner"), (2, "manager"), (3, "player")]
    ])
    return d


async def test_finance_summary_batches_games_and_keeps_history_private(desk, monkeypatch):
    d = desk
    people, _ = await d.setup_game()
    pid = people[0]["_id"]
    path = f"/games/{d.game}/{pid}"
    before = (await d.get(who=2))["games"][0]["lines"][0]["version"]
    await d.send(path, action="receive", amount=1500, version=before, method="cash", note="Часть")
    for _ in range(5):
        gid = ObjectId()
        await d.db.games.insert_one({"_id": gid, "created_by": d.ids[1], "status": "closed",
                                     "total_cost": 100, "start_at": datetime.now(UTC)})
        cid = ObjectId()
        await d.db.clubs.insert_one({"_id": cid, "slug": str(cid), "is_active": True, "name": "Клуб"})
        await d.db.club_memberships.insert_one({"user_id": d.ids[1], "club_id": cid,
                                                 "status": "active", "roles": ["player"]})
    reads = []
    cls = type(d.db.games)
    original = cls.find

    def track(self, *args, **kwargs):
        reads.append(self.name)
        return original(self, *args, **kwargs)

    monkeypatch.setattr(cls, "find", track)
    summary = await d.get("?summary=true")
    assert len(summary["games"]) == 6
    assert len(summary["clubs"]) == 6 and reads.count("finance_spaces") == 1
    assert reads.count("payments") == reads.count("participants") == 1, reads
    compact = next(g for g in summary["games"] if g["id"] == str(d.game))
    full = next(g for g in (await d.get())["games"] if g["id"] == str(d.game))
    assert all("history" not in line for line in compact["lines"])
    assert compact["lines"] == [{k: v for k, v in line.items() if k != "history"} for line in full["lines"]]
    paid = next(line for line in full["lines"] if line["id"] == str(pid))
    assert paid["history"][-1]["note"] == "Часть" and paid["debt"] == 5000
    for who in (1, 2):
        assert await d.get(path + f"/history?version={paid['version']}", who) == paid["history"]
    await d.get(path + f"/history?version={before}", 2, 409)
    await d.get(path + f"/history?version={paid['version']}", 3, 404)


async def test_calendar_projection_excludes_other_products_and_unrelated_history(desk):
    d = desk
    actor, other = str(d.ids[2]), str(d.ids[3])
    common = {"owner": actor, "start": 100, "state": "confirmed", "amount": 10, "paid": 0, "refunded": 0}
    booked = {"id": "football", **common, "product": PRODUCT, "sport_code": "football"}
    venue = {"creation": key(), "venue": {"name": "Поле"}, "channels": {PRODUCT: {"managers": [other]}},
             "bookings": {"a": booked, "b": {**booked, "id": "other", "owner": other},
                          "x": {**booked, "id": "x", "product": "elsewhere"}, "old": common}}
    legacy = {"creation": key(), "venue": {"name": "Старое", "managers": []},
              "bookings": {"l": {**common, "id": "legacy"}}}
    await d.db.venues.insert_many([venue, legacy])
    owner = str(ObjectId())
    private = "private" * 1000
    await d.db.football_training.insert_many([
        {"_id": str(ObjectId()), "lessons": {}, "tickets": {},
         "orders": {"key": {"id": "hidden", "client": other, "history": [private]}}}
        for _ in range(30)
    ])
    bill = {"amount": 100, "paid": 0, "refunded": 0}
    await d.db.football_training.insert_one({
        "_id": owner, "lessons": {"key": {"id": "lesson", "title": "Занятие", "start": 100, "state": "open",
            "players": {who: {"entry": who, "ticket": None, "bill": bill, "state": "main"}
                        for who in (actor, other)}, "history": [private]}},
        "tickets": {}, "orders": {},
    })
    docs = await (await training_rows(d.db, actor)).to_list()
    assert len(docs) == 1 and private not in str(docs)
    assert list(docs[0]["lessons"][0]["players"]) == [actor]
    async for doc in await CALENDAR.booking_rows(d.db.venues, actor):
        assert all(b["owner"] == actor and b["id"] in ("football", "legacy") for b in doc["bookings"])
    assert {o["id"] for o in (await d.get(who=2))["operations"]} == {"football", "legacy", "lesson"}
    assert {o["id"] for o in (await d.get(who=0))["operations"]} == {"football", "other", "legacy"}


async def test_closed_without_collection_is_not_missing_payments(desk):
    d = desk
    await d.db.games.insert_one({"_id": d.game, "status": "closed", "created_by": d.ids[1],
                                 "club_id": d.club, "total_cost": None})
    people = [{"_id": ObjectId(), "game_id": d.game, "type": "player", "status": "confirmed",
               "position": i, "user_id": d.ids[i]} for i in (2, 3)]
    await d.db.participants.insert_many(people)
    assert not (await d.get())["games"]
    await d.db.payments.insert_one({"game_id": d.game, "participant_id": people[0]["_id"],
                                    "status": "not_played", "amount": 0})
    assert not (await d.get())["games"]
    await d.club_op("rounding", target=str(d.game), amount=1000, status=409)
    await d.db.games.update_one({"_id": d.game}, {"$set": {"total_cost": 900}})
    row, = (await d.get())["games"]
    assert row["missing"] and not row["eligible"]


async def test_rounding_manual_only_and_exactly_once(desk):
    d = desk
    people, repo = await d.setup_game()
    for p in people:
        assert await repo.mark_paid_by_user(str(d.game), p["user_id"])
    row = (await d.get())["games"][0]
    assert (row["total"], row["net"], row["rounding"]) == (90000, 91000, 1000)
    assert not row["eligible"] and (await d.get(d.url))["balance"] == 0
    assert len((await d.get(who=2))["games"][0]["lines"]) == 1
    assert not (await d.get(who=0))["games"]
    cmd = dict(target=str(d.game), amount=1000)
    await d.club_op("rounding", status=403, **cmd)
    await d.db.games.update_one({"_id": d.game}, {"$set": {"status": "closed"}})
    assert (await d.get())["games"][0]["eligible"]
    await d.club_op("rounding", status=409, **{**cmd, "amount": 91000})
    await d.club_op("rounding", who=2, status=403, **cmd)
    req = {"action": "rounding", "version": 0, "key": key(), **cmd}
    first = await d.send(d.url, **req)
    assert first == await d.send(d.url, **req)
    await d.club_op("rounding", status=409, **cmd)
    assert (await d.get(d.url))["balance"] == 1000
    assert (await d.get())["games"][0]["posted"]
    await d.club_op("refund", target=first["id"], amount=1000, note="Возврат организатору")
    assert (await d.get())["games"][0]["in_cash"] == 0
    await d.club_op("rounding", status=409, **cmd)
    assert not (await finance.read(d.db, "other", "club", str(d.club)))["entries"]


async def test_personal_debt_confirmation_cannot_undo_or_replace_a_newer_payment(desk):
    d = desk
    people, _ = await d.setup_game()
    pid = str(people[0]["_id"])
    url = f"/games/{d.game}/payment/status"

    async def bill():
        return (await d.get(who=2))["games"][0]["lines"][0]

    async def mark(version, **extra):
        body = {"participant_id": pid, "payment_method": "cash", "expected_version": version, **extra}
        return (await d.p.c.post(url, headers={"test": "2"}, json=body)).status_code

    first = (await bill())["version"]
    assert await mark(first, participant_id=None) == 422
    assert await mark(first, participant_id=str(people[1]["_id"])) == 403
    await d.send(f"/games/{d.game}/{pid}", action="receive", amount=4000, method="card", version=first)
    assert await mark(first) == 409
    partial = await bill()
    assert partial["debt"] == 2500
    version = partial["version"]
    assert sorted(await asyncio.gather(mark(version), mark(version))) == [200, 409]
    paid = await bill()
    assert paid["net"] == 6500 and paid["debt"] == 0
    assert await mark(paid["version"]) == 409
    assert await bill() == paid
    # Undoing the player's own top-up must leave the organizer's partial receipt intact.
    toggle = await d.p.c.post(url, headers={"test": "2"}, json={"payment_method": "cash"})
    assert toggle.is_success
    result = await bill()
    assert result["net"] == 4000 and result["debt"] == 2500


async def test_player_cannot_change_an_organizer_receipt_even_via_legacy_marks(desk):
    d = desk
    people, _ = await d.setup_game()
    player, friend = people[:2]
    await d.db.participants.update_one({"_id": player["_id"]}, {"$set": {"user_id": d.ids[3]}})
    await d.db.participants.update_one({"_id": friend["_id"]}, {"$set": {
        "type": "friend", "user_id": None, "added_by_user_id": d.ids[3],
    }})
    for person in (player, friend):
        pid = str(person["_id"])
        await d.send(f"/games/{d.game}/{pid}", action="receive", amount=6500, method="cash", version=1)
        query = {"participant_id": person["_id"]}
        before = await d.db.payments.find_one(query)
        for target in ([{}, {"participant_id": pid}] if person is player else [{"participant_id": pid}]):
            for mark in ({"payment_method": "cash"}, {"payment_method": "card"}, {"status": "paid"}):
                res = await d.p.c.post(f"/games/{d.game}/payment/status", headers={"test": "3"},
                                       json={**target, **mark})
                assert res.status_code == 409
                assert await d.db.payments.find_one(query) == before


async def test_cancellation_cannot_orphan_a_collection_and_prior_cancellations_allow_refunds(desk):
    d = desk
    people, _ = await d.setup_game()
    path = f"/games/{d.game}/{people[0]['_id']}"
    await d.send(path, action="receive", amount=4000, method="cash", version=1)
    res = await d.p.c.post(f"/admin/games/{d.game}/cancel", headers={"test": "1"}, json={})
    assert res.status_code == 409
    assert not await GameRepository(d.db).cancel_game(str(d.game))
    assert (await d.get())["games"][0]["net"] == 4000
    # A game cancelled by an older server still needs a refund trail.
    await d.db.games.update_one({"_id": d.game}, {"$set": {"status": "cancelled"}})
    row, = (await d.get(who=2))["games"][0]["lines"]
    assert row["refund_due"] == 4000 and not row["debt"] and not row["included"]
    await d.send(path, status=409, action="receive", amount=100, method="cash", version=2)
    await d.send(path, action="refund", amount=4000, method="cash", version=2)
    row, = (await d.get())["games"][0]["lines"]
    assert row["returned"] == 4000 and not row["refund_due"]


async def test_direct_mark_partial_correction_exclusion_and_refund(desk):
    d = desk
    people, repo = await d.setup_game()
    pid = str(people[0]["_id"])
    path = f"/games/{d.game}/{pid}"

    async def bill():
        return (await d.get(who=2))["games"][0]["lines"][0]

    async def toggle():
        res = await d.p.c.post(f"/games/{d.game}/payment/status", headers={"test": "2"},
                               json={"payment_method": "cash"})
        assert res.status_code == 200, res.text
    await toggle()
    assert (await bill())["debt"] == 0
    cmd = {"action": "correct", "amount": 2500, "version": (await bill())["version"], "method": "cash",
           "note": "Исправление", "key": key()}
    await d.send(path, 2, 403, **cmd)
    await d.send(path, **cmd)
    await d.send(path, **cmd)
    assert (await bill())["debt"] == 2500
    await toggle()
    assert (await bill())["net"] == 6500
    await toggle()
    assert (await bill())["net"] == 4000
    await d.send(path, action="receive", amount=2500, method="cash", version=(await bill())["version"])
    assert await repo.mark_by_participant_id(str(d.game), pid, "not_played", d.ids[1], True)
    row = await bill()
    assert row["amount"] == 0 and row["refund_due"] == 6500
    for amount in (2000, 4500):
        await d.send(path, action="refund", amount=amount, method="cash", version=(await bill())["version"])
    assert (await bill())["refund_due"] == 0 and (await bill())["returned"] == 6500
    await d.send(path, status=409, action="refund", amount=1, method="cash", version=(await bill())["version"])


async def test_club_rights_fees_receipts_and_exit(desk):
    d = desk
    uid = str(d.ids[2])
    await d.get(d.url, who=0, status=403)
    await d.club_op("expense", who=2, status=403, amount=100, note="Мячи")
    await d.club_op("opening", amount=10000, note="Остаток")
    await d.club_op("grant", member=uid, rights=["create"], until=stamp()+100000)
    line = await d.club_op("inventory", who=2, amount=3000, note="Конусы")
    assert (await d.get(d.url))["balance"] == 10000
    await d.club_op("confirm", who=2, status=403, target=line["id"])
    await d.club_op("confirm", target=line["id"])
    fee = (await d.club_op("fee", member=str(d.ids[3]), amount=5000, note="Взнос"))["id"]
    posted = (await d.club_op("receive", target=fee, amount=2000))["id"]
    await d.club_op("receive", status=409, target=fee, amount=3001)
    view = await d.get(d.url, 3)
    assert len(view["fees"]) == 1 and not view["entries"] and "balance" not in view
    await d.club_op("cancel", target=fee, note="Отмена")
    await d.club_op("refund", amount=2000, target=posted, note="Вернули")
    await d.club_op("refund", amount=1, target=posted, note="Ошибка", status=409)
    await d.club_op("reconcile", amount=7100, note="Пересчитано")
    data = await d.get(d.url)
    assert data["balance"] == 7000 and data["reconciliation"]["expected"] == 7000
    await d.db.club_memberships.update_one({"user_id": d.ids[2]}, {"$set": {"last_exit_at": datetime.now(UTC)}})
    assert not (await d.get(d.url, 2))["rights"]
    await d.club_op("grant", member=uid, rights=["read"], until=stamp()+100000)
    await d.club_op("grant", member=uid, rights=[])
    assert "balance" not in await d.get(d.url, 2)


async def test_concurrent_cash_and_private_venue(desk):
    d = desk
    async def income():
        return await d.p.c.post("/finance"+d.url, headers={"test": "1"}, json={
            "key": key(), "version": 0, "amount": 5000, "action": "income", "note": "Поступление"
        })
    result = await asyncio.gather(income(), income())
    assert sorted(r.status_code for r in result) == [200, 409]
    assert (await d.get(d.url))["balance"] == 5000
    sid = await d.p.space()
    bid = await d.p.reserve(sid)
    assert not (await d.get(who=3))["operations"]
    row = (await d.get(who=2))["operations"][0]
    assert row["id"] == bid and row["debt"] > 0 and row["mine"]
    await d.p.command(bid, "cancel", 1, 2)
    assert (await d.get(who=2))["operations"][0]["debt"] == 0


async def test_plan_preview_replay_limits_and_reversal(desk):
    d = desk
    await d.get("/preview", status=403)

    async def send(action, status=200, **body):
        v = (await d.get("/preview", 0))["version"]
        return await d.send("/preview", 0, status, action=action, **{"version": v, **body})

    await send("create_code", plan="organizer", code="TEST")
    await send("promo", code="test")
    await send("promo", 409, code="test")
    use = dict(version=2, feature="promotion", key=key())
    first = await send("use", **use)
    assert first == await send("use", **use)
    await send("use", feature="promotion")
    await send("use", feature="promotion")
    await send("use", 409, feature="promotion")
    await send("release", target=first["id"])
    await send("use", feature="promotion")
    await send("expire")
    assert (await d.get("/preview", 0))["state"] == "expired"
    await send("trial", plan="coach")
    await send("renew", plan="coach")
    await send("cancel")
    assert (await d.get())["plan"]["features"]["promotion"] is None
    result = await d.send("/preview/commission", 0, kind="service", side="provider", rate=500,
                          amount=1010, returned=1010)
    assert result["fee"] == result["reversal"] == 51 and result["remaining"] == 0
    assert (await d.get(d.url))["balance"] == 0



async def test_played_reserve_is_suggested_without_overriding_manual_review(desk):
    d = desk
    people = [{"_id": ObjectId(), "status": s} for s in ("confirmed", "reserve", "confirmed")]
    live = {"schema_version": 1, "state": "final", "played": [str(p["_id"]) for p in people[1:]]}
    roster = await payment_roster(d.db, str(d.game), people, None, None, None, live)
    assert roster.excluded == {str(people[0]["_id"])}
    manual = await payment_roster(d.db, str(d.game), people, [str(people[1]["_id"])], None, None, live)
    assert manual.excluded == {str(people[1]["_id"])}
    fallback = await payment_roster(d.db, str(d.game), people, None, None, None, {**live, "state": "review"})
    assert fallback.excluded == manual.excluded


async def test_split_methods_friend_visibility_and_removed_refund(desk):
    from app.services.render import collected_for
    d = desk
    people, repo = await d.setup_game()
    friend = people[1]["_id"]
    await d.db.participants.update_one({"_id": friend}, {"$set": {
        "type": "friend", "user_id": None, "added_by_user_id": d.ids[2]
    }})
    path = f"/games/{d.game}/{friend}"
    await d.send(path, action="receive", version=1, amount=1050, method="cash")
    row = await d.db.payments.find_one({"participant_id": friend})
    assert "10.5" in collected_for([row], 65)
    result = await repo.toggle_payment_method(str(d.game), str(friend), "card", d.ids[2])
    assert result["status"] == "paid"
    row = await d.db.payments.find_one({"participant_id": friend})
    assert row["settlement"]["parts"] == {"cash": 1050, "other": 0, "card": 5450}
    assert "65" in collected_for([row], 65)
    await d.db.participants.update_one({"_id": friend}, {"$set": {"status": "removed"}})
    lines = (await d.get(who=2))["games"][0]["lines"]
    assert len(lines) == 2 and next(x for x in lines if x["id"] == str(friend))["refund_due"] == 6500
    await d.send(path, action="refund", version=3, amount=6500, method="card")
    assert not (await d.get(who=3))["games"]


async def test_club_usage_and_replay(desk):
    d = desk
    await d.club_op("grant", member=str(d.ids[2]), rights=["read"], until=stamp()+100000)
    await d.club_op("export", who=2, status=403)
    req = dict(key=key(), version=1, action="export")
    await d.send(d.url, **req)
    await d.send(d.url, **req)
    doc = await finance.read(d.db, PRODUCT, "club", str(d.club))
    assert len(doc["usage"]) == 1 and not doc["entries"]
    await d.send(d.url, status=409, **{**req, "action": "income", "note": "Другое", "amount": 1})


async def test_training_snapshots_and_frozen_order(desk):
    d = desk
    owner = str(d.ids[1])
    await d.db.users.update_many({}, {"$set": {"football.age_group": "25–34"}})
    async def send(suffix, who=1, **params):
        response = await d.p.c.post("/training" + suffix, headers={"test": str(who)}, json={"key":key(), **params})
        assert response.status_code == 200, response.text
        return response.json()["id"]
    start = (stamp()//60000+100)*60000
    await send("/profile", name="Тренер", city="Киев", experience="Опыт", description="Работа")
    offer = await send("/offers", title="Судейство матча", category="organizer", place="Поле",
                       city="Киев", starts=[start], price=12000, duration=60, description="Матч", field_required=False)
    order = await send(f"/{owner}/orders", 2, offer=offer, start=start, revision=1)
    path = f"/{owner}/orders/{order}"
    await send(path, action="accept", revision=1)
    await send(path, 2, action="confirm", revision=2)
    await send("/payments", kind="order", id=order, revision=3, amount=4000)
    await send(path, 2, action="dispute", revision=4, note="Перенос")
    row = (await d.get(who=2))["operations"][0]
    assert row["state"] == "disputed" and row["net"] == 4000 and row["debt"] == 0 and row["mine"]
    assert not (await d.get(who=3))["operations"]
    await send(path, 0, action="resolve_cancelled", revision=5, note="Отменён")
    assert (await d.get(who=2))["operations"][0]["refund_due"] == 4000
    lesson = await send("/lessons", title="Тренировка", city="Киев", place="Поле", start=start,
                        zone="Europe/Kyiv", duration=60, price=1000, format="group", capacity=5)
    await send(f"/{owner}/lessons/{lesson}", action="publish", revision=1)
    await send(f"/{owner}/lessons/{lesson}", 2, action="join", revision=2)
    operations = (await d.get(who=2))["operations"]
    assert {r["kind"] for r in operations} == {"lesson", "order"}
    assert next(r for r in operations if r["kind"] == "lesson")["debt"] == 1000

    # A pre-existing payment stays private and historical, without charging the covered seat again.
    player, old = str(d.ids[2]), str(ObjectId())
    await d.db.football_training.update_one({"_id": owner}, {"$set": {
        f"lessons.{lesson}.players.{player}.ticket": old,
        f"lessons.{lesson}.players.{player}.bill.amount": 0,
        f"tickets.{old}": {"id": old, "player": player, "created": stamp(),
                           "bill": {"amount": 3000, "paid": 2500, "refunded": 500}},
    }})
    operations = (await d.get(who=2))["operations"]
    assert {r["kind"] for r in operations} == {"archive", "order"}
    receipt = next(r for r in operations if r["kind"] == "archive")
    assert receipt["net"] == 2000 and receipt["returned"] == 500 and not receipt["debt"]
    assert not (await d.get(who=3))["operations"]
    view = (await d.p.c.get("/training", headers={"test": "2"})).json()
    assert "tickets" not in view and "ticket" not in view["lessons"][0]["my"]


async def test_advance_replay_permissions_and_final_split(desk):
    d = desk
    game = {"_id": d.game, "created_by": d.ids[1], "status": "registration_open", "title": "Игра",
            "start_at": datetime.now(UTC), "payment_timing": "before", "max_players": 4,
            "hourly_rate": 300, "duration_minutes": 60, "target_players": 3}
    await d.db.games.insert_one(game)
    people = [{"_id": ObjectId(), "game_id": d.game, "type": "player", "user_id": d.ids[i] if i < 4 else ObjectId(),
               "position": i, "status": "confirmed" if i < 5 else "reserve"} for i in range(2, 6)]
    await d.db.participants.insert_many(people)
    summary = (await d.get("?summary=true"))["games"][0]
    assert summary["suggested"] == 10000 and len(summary["lines"]) == 3 and summary["provisional"]
    paths = [f"/games/{d.game}/{person['_id']}" for person in people]
    cmd = dict(key=key(), action="advance", version=0, method="cash", amount=10000)
    await d.send(paths[0], who=2, status=403, **cmd)
    await d.send(paths[3], status=409, **cmd)
    await d.send(paths[0], **cmd)
    await d.send(paths[0], **cmd)
    await d.send(paths[0], status=409, **{**cmd, "key": key()})
    await d.send(paths[1], **{**cmd, "key": key(), "amount": 4000})
    await d.send(paths[2], **{**cmd, "key": key(), "amount": 13000})
    assert (await d.db.games.find_one({"_id": d.game}))["status"] == "registration_open"
    own, = (await d.get(who=2))["games"][0]["lines"]
    assert own["net"] == 10000 and not own["refund_due"] and not own["debt"]
    await d.db.games.update_one({"_id": d.game}, {"$set": {"status": "finished"}})
    roster = await payment_roster(d.db, str(d.game), people, None, None, None)
    await start_collection(d.db, game, roster, PaymentRepository(d.db), minutes=60, hourly_rate=300,
                           card_number="", recipient="", actor_id=d.ids[1])
    result = (await d.get())["games"][0]
    lines = {x["id"]: x for x in result["lines"]}
    assert result["net"] == 27000 and result["charged"] == 30000
    assert lines[str(people[0]["_id"])]["debt"] == 0
    assert lines[str(people[1]["_id"])]["debt"] == 6000
    assert lines[str(people[2]["_id"])]["refund_due"] == 3000
    await d.send(paths[0], status=409, **cmd)


async def test_advance_refund_after_leaving_and_cancellation(desk):
    d = desk
    await d.db.games.insert_one({"_id": d.game, "created_by": d.ids[1], "status": "registration_open",
                                 "start_at": datetime.now(UTC), "payment_timing": "before", "max_players": 6,
                                 "hourly_rate": 300, "duration_minutes": 60})
    pid = ObjectId()
    await d.db.participants.insert_one({"_id": pid, "game_id": d.game, "type": "player",
                                        "user_id": d.ids[2], "status": "confirmed", "position": 1})
    path = f"/games/{d.game}/{pid}"
    await d.send(path, action="advance", version=0, method="card", amount=5000)
    await d.db.participants.update_one({"_id": pid}, {"$set": {"status": "declined"}})
    assert (await d.get(who=2))["games"][0]["lines"][0]["refund_due"] == 5000
    await d.db.games.update_one({"_id": d.game}, {"$set": {"status": "cancelled"}})
    await d.send(path, action="refund", version=1, method="card", amount=5000)
    assert (await d.get(who=2))["games"][0]["lines"][0]["net"] == 0
