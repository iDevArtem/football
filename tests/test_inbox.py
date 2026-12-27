"""Private activity read model on the existing disposable MongoDB fixtures."""

import asyncio
from datetime import timedelta

import pytest
from test_community import BASE, env, example, group, local_mongo
from test_training import desk, instance, pilot

from app.services.community import now

pytestmark = pytest.mark.asyncio
URL = BASE + "/inbox"


async def view(client, kind, **kwargs):
    res = await client.get(URL, **kwargs)
    assert res.status_code == 200, res.text
    assert "no-store" in res.headers["cache-control"]
    return [row for row in res.json()["items"] if row["kind"] == kind]


async def test_read_state_is_personal_and_cannot_remove_or_accept_friendship(group):
    db, client, _, users, login, _ = group
    await db.games.update_one({}, {"$set": {"start_at": now() + timedelta(days=2)}})
    login(5)
    res = await client.post(BASE + "/contacts", json={"kind": "friend", "target": str(users[6]["_id"])})
    assert res.is_success
    sent, = await view(client, "friend")
    assert sent["group"] == "sent" and sent["read"]
    login(6)
    row, = await view(client, "friend")
    assert row["group"] == "requests" and not row["read"]
    assert (await client.get(URL + "?summary=true")).json()["unread"] == 1
    assert (await client.post(URL + "/read", json={"ids": [row["target"]]})).status_code == 422
    assert (await client.post(URL + "/read", json={"ids": [row["id"]]})).is_success
    assert (await view(client, "friend"))[0]["read"]
    assert (await client.get(URL + "?summary=true")).json() == {"unread": 0}
    contact = BASE + "/contacts/" + row["target"]
    body = {"pending_at": row["at"]}
    assert (await client.post(contact + "/accept", json=body)).is_success
    assert (await client.post(contact + "/close", json=body)).status_code == 409
    login(5)
    accepted, = await view(client, "friend")
    assert accepted["group"] == "updates" and not accepted["read"] and accepted["id"] != sent["id"]
    assert not (await db.users.find_one({"_id": users[5]["_id"]})).get("inbox_read")
    assert (await client.post(BASE + "/safety", json={"user": str(users[6]["_id"])})).is_success
    assert not await view(client, "friend")


async def test_game_terms_and_call_decisions_follow_current_visibility(group):
    db, client, path, users, login, club = group
    game = path.split("/")[-1]
    login(0)
    assert (await client.post(BASE + "/contacts", json={
        "kind": "game", "target": str(users[1]["_id"]), "subject": game,
    })).is_success
    call = (await client.post(BASE + "/calls", json=example(club=club, game=game))).json()["id"]
    action = BASE + "/calls/" + call + "/action/"
    login(1)
    invitation, = await view(client, "game")
    assert invitation["game"]["id"] == game and invitation["group"] == "invites"
    assert invitation["expires"] == invitation["game"]["start"]
    assert "payment_details" not in str(invitation) and "invite_token" not in str(invitation)
    assert (await client.post(action + "reply", json={})).is_success
    outgoing, = await view(client, "call")
    assert outgoing["group"] == "sent" and not outgoing["game"]
    assert (await client.post(action + "withdraw", json={"key": "old"})).status_code == 409
    login(2)
    assert not await view(client, "reply")
    login(0)
    request, = await view(client, "reply")
    assert request["available"] and str(users[1]["_id"]) not in str(request)
    assert (await client.post(action + "accept", json={"key": request["key"]})).is_success
    assert not await view(client, "reply")
    login(1)
    accepted, = await view(client, "call")
    assert accepted["key"] == outgoing["key"]
    assert (await client.post(action + "join", json={"key": "old"})).status_code == 409
    assert accepted["state"] == "accepted" and accepted["game"]["version"] == invitation["game"]["version"]
    await db.games.update_one({}, {"$set": {"hourly_rate": 110}})
    assert (await view(client, "game"))[0]["id"] != invitation["id"]
    await db.club_memberships.update_one({"user_id": users[1]["_id"]}, {"$set": {"status": "left"}})
    assert not await view(client, "game")
    assert not await view(client, "call")


async def test_club_applications_and_concurrent_read_receipts(group, monkeypatch):
    db, client, _, users, login, club = group
    monkeypatch.setattr("app.api.routers.clubs.trigger_dm_notification", lambda *args: None)
    await db.clubs.update_one({}, {"$set": {"visibility": "public"}})
    await db.users.update_one({"_id": users[5]["_id"]}, {"$set": {"email": "never-expose", "telegram_id": 1234}})
    url = "/clubs/" + club
    for user in [5, 6]:
        login(user)
        assert (await client.post(url + "/join-request")).is_success
        own, = await view(client, "membership")
        assert own["group"] == "sent"
    login(2)
    assert not await view(client, "membership")
    login(4)
    rows = await view(client, "membership")
    assert len(rows) == 2 and all(x["group"] == "requests" for x in rows)
    assert "never-expose" not in str(rows) and "telegram_id" not in str(rows)
    await asyncio.gather(*(client.post(URL + "/read", json={"ids": [row["id"]]}) for row in rows))
    assert all(r["read"] for r in await view(client, "membership"))
    row = next(r for r in rows if r["name"] == users[5]["display_name"])
    approve = url + "/requests/" + row["target"] + "/approve"
    assert (await client.post(approve, params={"pending_at": row["at"] - 1})).status_code == 409
    assert (await client.post(approve, params={"pending_at": row["at"]})).is_success
    login(5)
    result, = await view(client, "membership")
    assert result["group"] == "updates" and result["state"] == "active"
    login(6)
    row, = await view(client, "membership")
    assert (await client.delete(url + "/join-request", params={"pending_at": row["at"]})).is_success
    assert not await view(client, "membership")


async def test_current_place_reminder_and_expired_call(group):
    db, client, _, users, login, club = group
    await db.games.update_one({}, {"$set": {"start_at": now() + timedelta(minutes=30)}})
    login(1)
    first, = await view(client, "match")
    await db.participants.update_one({"user_id": users[1]["_id"]}, {"$set": {"status": "reserve"}})
    reserve, = await view(client, "match")
    assert reserve["id"] != first["id"] and reserve["state"] == "reserve"
    await db.games.update_one({}, {"$set": {"status": "cancelled"}})
    assert not await view(client, "match")
    login(0)
    ident = (await client.post(BASE + "/calls", json=example(club=club))).json()["id"]
    login(1)
    await client.post(BASE + "/calls/" + ident + "/action/reply", json={})
    await db.calls.update_one({}, {"$set": {"expires": 0}})
    assert not await view(client, "call")


async def test_inbox_booking_service_and_training_scopes(desk):
    d = desk
    p = d.p

    async def events(who, kind):
        return await view(p.c, kind, headers={"test": str(who)})

    bid = await p.reserve(await p.space(manual=True))
    booking, = await events(1, "booking")
    assert booking["target"] == bid and booking["venue"] == p.url.split("/")[-1]
    assert not await events(3, "booking")
    await d.profile()
    order = (await d.request((await d.offer())["id"]))["id"]
    assert (await events(1, "order"))[0]["target"] == order
    assert not await events(3, "order")
    await d.order(order, "accept")
    assert not await events(1, "order")
    assert (await events(2, "order"))[0]["state"] == "held"
    await d.db.users.update_many({}, {"$set": {"community": {"scope": "city", "invites": True, "alias": "Игрок"}}})
    lesson = (await d.create(start=d.start + 86400000, private=True))["id"]
    await d.act(lesson, "publish")
    await d.act(lesson, "invite", player=d.ids[2])
    invitation, = await events(2, "lesson")
    assert invitation["target"] == lesson and invitation["at"] > 0 and "players" not in invitation
    assert not await events(3, "lesson")
    await d.act(lesson, "withdraw_invite", player=d.ids[2])
    assert not await events(2, "lesson")
