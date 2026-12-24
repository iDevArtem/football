import asyncio
from datetime import UTC, datetime, timedelta
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
import test_live_api
from bson import ObjectId

from app.api.dependencies import get_current_user
from app.api.routers.calls import Call
from app.main import app
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.participants import ParticipantRepository
from app.services.community import overlaps
from app.services.community_notifications import community_job

local_mongo = test_live_api.local_mongo
env = test_live_api.env

BASE = "/community"
CARD = {"alias": "Форвард", "city": "Киев", "position": "GK", "invites": True, "scope": "clubs"}


def stamp(hours=0):
    return int((datetime.now(UTC) + timedelta(hours=hours)).timestamp() * 1000)


@pytest_asyncio.fixture
async def group(env):
    db, client, path, users = env
    cid = ObjectId()
    await db.clubs.insert_one({"_id": cid, "is_active": True, "name": "Факел", "city": "Киев"})
    for i, role in enumerate(["owner", "player", "player", "coach", "manager"]):
        await db.club_memberships.insert_one(
            {"user_id": users[i]["_id"], "club_id": cid, "status": "active", "roles": [role]}
        )
    await db.games.update_one({}, {"$set": {"club_id": cid}})
    await db.users.update_many({}, {"$set": {"community": CARD}})
    for i in (0, 4, 5, 6):
        users[i]["email_verified"] = True
        await db.users.update_one(
            {"_id": users[i]["_id"]}, {"$set": {"football.age_group": "25–34", "community.scope": "city"}}
        )
    await db.users.update_one({"_id": users[1]["_id"]}, {"$set": {"football.age_group": "<18"}})

    def login(i):
        app.dependency_overrides[get_current_user] = lambda: users[i]

    return db, client, path, users, login, str(cid)


def example(**kw):
    return {
        "direction": "seek",
        "intent": "keeper",
        "description": "Ищем вратаря",
        "city": "Киев",
        "area": "Центр",
        "start": stamp(3),
        "end": stamp(4),
        "expires": stamp(2),
        "price": 0,
        "places": 1,
        **kw,
    }


def test_availability_exclusions():
    card = {"available": [{"start": 10, "end": 20}], "exceptions": [{"start": 11, "end": 17}]}
    assert overlaps(card, 10, 12)
    assert not overlaps(card, 11, 14)
    assert not overlaps(card, 20, 22)


@pytest.mark.asyncio
async def test_audience_and_direct_invite(group):
    db, c, path, users, login, _cid = group
    game = path.split("/")[-1]
    login(5)
    outside = (await c.get(BASE + "/players?city=Киев&position=GK")).json()
    for i in (1, 2):
        assert str(users[i]["_id"]) not in str(outside)
        login(i)
        assert (await c.put(BASE + "/me", json={**CARD, "scope": "city"})).status_code == 403
        assert (await c.post(BASE + "/calls", json=example())).status_code == 403
    login(2)
    invite = {"target": str(users[1]["_id"]), "kind": "game", "subject": game}
    assert (await c.post(BASE + "/contacts", json=invite)).status_code == 403
    login(0)
    cards = (await c.get(BASE + "/players")).json()
    assert any(p["id"] == invite["target"] and p["can_invite"] for p in cards)
    assert "age_group" not in str(cards) and "telegram_id" not in str(cards)
    assert (await c.post(BASE + "/contacts", json=invite)).is_success
    login(1)
    item = (await c.get(BASE + "/contacts")).json()[0]
    assert item["incoming"] and "invite_token" not in str(item)
    await db.club_memberships.update_one({"user_id": users[0]["_id"]}, {"$set": {"roles": ["player"]}})
    assert not (await c.get(BASE + "/contacts")).json()
    assert (await c.post(BASE + "/contacts/" + item["id"] + "/accept", json={})).status_code == 403


@pytest.mark.asyncio
async def test_call_last_place_conversion_and_reserve(group):
    db, c, _path, users, login, cid = group
    result = await c.post(BASE + "/calls", json=example(club=cid))
    assert result.is_success, result.text
    url = BASE + "/calls/" + result.json()["id"]
    login(5)
    assert not (await c.get(BASE + "/calls")).json()
    for i in (1, 2):
        login(i)
        assert (await c.post(url + "/action/reply", json={})).is_success
        assert (await c.post(url + "/action/reply", json={})).status_code == 409
    login(0)
    replies = (await c.get(BASE + "/calls?mine=true")).json()[0]["replies"]
    responses = await asyncio.gather(
        *(c.post(url + "/action/accept", json={"key": r["key"]}) for r in replies)
    )
    assert sorted(r.status_code for r in responses) == [200, 409]
    body = {"title": "Игра", "capacity": 2, "hourly_rate": 300, "field": "Арена"}
    game = (await c.post(url + "/game", json=body)).json()
    assert "game" in game, game
    assert (await c.post(url + "/game", json=body)).json() == game
    assert await db.games.count_documents({"source_key": {"$exists": True}}) == 1
    gid = ObjectId(game["game"])
    assert not await db.participants.count_documents({"game_id": gid})
    login(1 if responses[0].is_success else 2)
    offer = (await c.get(BASE + "/calls?mine=true")).json()[0]["offer"]
    for player in users[7:9]:
        await ParticipantRepository(db).join_player(
            await db.games.find_one({"_id": gid}), player, keep_active=True
        )
    assert (await c.post(url + "/action/join", json={"version": offer["version"]})).status_code == 409
    offer = (await c.get(BASE + "/calls?mine=true")).json()[0]["offer"]
    assert offer["reserve"]
    confirmation = await c.post(url + "/action/join", json={"version": offer["version"], "reserve": True})
    assert confirmation.json()["status"] == "reserve"
    assert not await db.payments.count_documents({})


@pytest.mark.asyncio
async def test_field_call_uses_current_audience_and_only_author_sees_replies(group):
    db, client, _, users, login, club = group
    call = (await client.post(BASE + "/calls", json=example(club=club))).json()
    path = BASE + "/calls/" + call["id"]
    field = BASE + "/calls?field=true&focus=" + call["id"]
    login(5)
    assert (await client.get(field)).status_code == 404
    login(1)
    assert (await client.get(BASE + "/calls?field=true&city=Одесса")).json() == []
    assert (await client.get(BASE + "/calls?field=true&city=киев")).json()[0]["id"] == call["id"]
    assert (await client.get(field)).json()[0]["left"] == 1
    assert (await client.post(path + "/action/reply", json={})).is_success
    login(0)
    owner = (await client.get(field)).json()[0]
    assert owner == (await client.get(BASE + "/calls?mine=true")).json()[0]
    reply = owner["replies"][0]
    assert (await client.post(path + "/action/accept", json={"key": reply["key"]})).is_success
    login(2)
    assert (await client.get(field)).status_code == 404
    login(1)
    member = (await client.get(field)).json()[0]
    assert member["response"] == "accepted" and member["left"] == 0
    assert "replies" not in member and reply["key"] not in str(member)
    await db.club_memberships.update_one({"user_id": users[1]["_id"]}, {"$set": {"status": "left"}})
    assert (await client.get(field)).status_code == 404
    login(0)
    assert not (await client.get(field)).json()[0]["replies"]
    await db.calls.update_one({}, {"$set": {"expires": 0}})
    assert (await client.get(field)).status_code == 404


@pytest.mark.asyncio
async def test_city_field_pages_keep_focus_without_changing_regular_feed(group):
    db, client, _, users, login, _ = group
    ids = []
    for i in range(8):
        row = {
            **Call(**example(description=f"Нужна команда {i}")).model_dump(),
            "owner": users[0]["_id"],
            "at": datetime.now(UTC),
            "club": None,
            "game": None,
            "responses": {},
        }
        ids.append(str((await db.calls.insert_one(row)).inserted_id))
    login(4)
    path = BASE + "/calls?field=true&focus=" + ids[0]
    first = (await client.get(path)).json()
    second = (await client.get(path + "&offset=6")).json()
    assert len(first) == 7 and first[0]["id"] == ids[0]
    assert [c["id"] for c in first[:6] + second] == [ids[0], *reversed(ids[1:])]
    assert len((await client.get(BASE + "/calls")).json()) == 8
    assert (await client.get(BASE + "/calls?field=true")).status_code == 422
    await db.users.update_one({"_id": users[0]["_id"]}, {"$set": {"community_blocks": [users[4]["_id"]]}})
    assert (await client.get(path)).status_code == 404
    assert (await client.get(BASE + "/calls?field=true&city=Киев")).json() == []


@pytest.mark.asyncio
async def test_club_calendar_roles_history_and_limit(group, monkeypatch):
    db, c, _path, users, login, cid = group
    url = BASE + "/clubs/" + cid
    data = {
        "title": "Заря",
        "players": [str(users[1]["_id"])],
        "coaches": [str(users[3]["_id"])],
        "home": "Стадион",
    }
    login(3)
    assert (await c.post(url + "/teams", json=data)).status_code == 403
    login(4)
    team = (await c.post(url + "/teams", json=data)).json()["id"]
    assert (
        await c.post(url + "/seasons", json={"title": "Весна", "start": stamp(), "end": stamp(1000)})
    ).is_success
    monkeypatch.setenv("MAX_ACTIVE_GAMES_PER_USER", "2")
    from app.config.settings import get_settings

    get_settings.cache_clear()
    payload = {
        "team": team,
        "title": "Воскресенье",
        "start": stamp(2),
        "weeks": 3,
        "interval": 1,
        "capacity": 12,
        "duration": 90,
        "rate": 500,
    }
    r = (await c.post(url + "/series", json=payload)).json()
    assert len(r["created"]) == 2 and r["notice"]
    retry = (await c.post(url + "/series", json=payload)).json()
    assert retry["id"] == r["id"] and not retry["created"]
    assert await db.club_series.count_documents({}) == 1
    await db.games.update_one({"_id": ObjectId(r["created"][0])}, {"$set": {"status": "cancelled"}})
    assert len((await c.post(url + "/series/" + r["id"])).json()["created"]) == 1
    assert not (await c.post(url + "/series/" + r["id"])).json()["created"]
    cal = (await c.get(url)).json()
    assert len(cal["games"]) == 4 and len(cal["teams"]) == len(cal["seasons"]) == 1
    assert cal["teams"][0]["coaches"] == data["coaches"]
    extra = await c.post(url + "/teams", json={**data, "title": "Юниоры"})
    assert extra.is_success
    assert len([t for t in (await c.get(url)).json()["teams"] if data["players"][0] in t["players"]]) == 2
    repo = ClubMembershipRepository(db)
    member = await repo.get(cid, users[1]["_id"])
    await repo.set_status(member["_id"], "left")
    await repo.set_status(member["_id"], "active")
    assert all(not t["players"] for t in (await c.get(url)).json()["teams"])
    assert not (await c.get(url)).json()["teams"][0]["players"]


@pytest.mark.asyncio
async def test_report_block_conflict_appeal_and_ttl(group):
    db, c, _path, users, login, _cid = group
    uid = str(users[1]["_id"])
    assert (await c.post(BASE + "/safety", json={"user": uid, "reason": "Спам"})).is_success
    assert uid not in (await c.get(BASE + "/players")).text
    assert (await c.get("/football/" + uid)).status_code == 403
    login(1)
    assert str(users[0]["_id"]) not in (await c.get(BASE + "/players")).text
    users[0]["is_super_admin"] = True
    users[7]["is_super_admin"] = True
    users[8]["is_super_admin"] = True
    login(0)
    report = (await c.get(BASE + "/reports")).json()[0]
    link = BASE + "/reports/" + report["id"]

    async def act(action):
        return await c.post(link, json={"action": action, "note": "Обоснование"})

    assert (await act("take")).status_code == 403
    login(7)
    assert (await act("take")).is_success and (await act("limit")).is_success
    login(1)
    assert (await c.get(BASE + "/players")).status_code == 403
    assert "Спам" not in (await c.get(BASE + "/reports")).text
    assert (await act("appeal")).is_success
    login(7)
    assert (await act("take")).status_code == 403
    login(8)
    assert (
        (await act("take")).is_success
        and (await act("restore")).is_success
        and (await act("close")).is_success
    )
    record = await db.reports.find_one({})
    assert record["erase_at"] > datetime.now(UTC) + timedelta(days=29)


@pytest.mark.asyncio
async def test_optional_city_calls_expiry_dm_and_masked_reply(group, monkeypatch):
    db, c, _path, users, login, _cid = group
    assert (await c.post(BASE + "/calls", json=example(description="@contact"))).status_code == 422
    call = (await c.post(BASE + "/calls", json=example())).json()["id"]
    login(16)
    assert (await c.post(BASE + "/calls/" + call + "/action/reply", json={})).is_success
    login(0)
    view = (await c.get(BASE + "/calls?mine=true")).json()[0]
    assert view["replies"][0]["name"] == "Участник" and str(users[16]["_id"]) not in str(view)
    assert (
        await c.post(BASE + "/safety", json={"call": call, "reply": view["replies"][0]["key"]})
    ).is_success
    tokens = (await c.get(BASE + "/me")).json()["blocked"]
    assert len(tokens) == 1 and str(users[16]["_id"]) not in str(tokens)
    assert (await c.delete(BASE + "/blocks/" + tokens[0])).is_success
    from zoneinfo import ZoneInfo

    from app.services import community_notifications as reminders

    daytime = datetime.now(ZoneInfo("Europe/Kyiv")).replace(hour=12).astimezone(UTC)
    monkeypatch.setattr(reminders, "now", lambda: daytime)
    mock = AsyncMock()
    monkeypatch.setattr(reminders, "notify_user_dm", mock)
    await db.calls.update_one(
        {},
        {
            "$set": {
                "expires": int(daytime.timestamp() * 1000) + 3600000,
                "at": daytime - timedelta(minutes=3),
            }
        },
    )
    await db.users.update_one(
        {"_id": users[1]["_id"]}, {"$set": {"bot_started": True, "community.call_alerts": True}}
    )
    await community_job(None)
    await community_job(None)
    assert mock.await_count == 1
    link = mock.await_args.kwargs["link"]
    assert (link.start_param, link.path) == ("community", "/cabinet/community")
    await db.calls.update_one({}, {"$set": {"expires": 0}})
    assert not (await c.get(BASE + "/calls")).json()
    assert (
        await c.post(BASE + "/calls/" + call + "/action/accept", json={"key": view["replies"][0]["key"]})
    ).status_code == 409


@pytest.mark.asyncio
async def test_social_club_invitation_and_block(group):
    db, c, _path, users, login, cid = group
    contacts = BASE + "/contacts"
    target = str(users[5]["_id"])
    login(2)
    assert (await c.post(contacts, json={"kind": "friend", "target": target})).status_code == 403
    login(0)
    invitation = await c.post(contacts, json={"kind": "club", "subject": cid, "target": target})
    assert invitation.is_success
    login(5)
    assert (await c.post(contacts + "/" + invitation.json()["id"] + "/accept", json={})).is_success
    member = await db.club_memberships.find_one({"user_id": users[5]["_id"]})
    assert member["roles"] == ["player"] and member["status"] == "active"
    friend = await c.post(contacts, json={"kind": "friend", "target": str(users[6]["_id"])})
    assert friend.is_success
    login(6)
    assert (await c.post(contacts + "/" + friend.json()["id"] + "/accept", json={})).is_success
    assert (await c.post(contacts, json={"kind": "follow", "target": target})).is_success
    assert len((await c.get(contacts)).json()) == 2
    assert (await c.post(BASE + "/safety", json={"user": target})).is_success
    assert not (await c.get(contacts)).json()
    login(5)
    assert not (await c.get(contacts)).json()
    assert str(users[6]["_id"]) not in (await c.get(BASE + "/players")).text


@pytest.mark.asyncio
async def test_direct_invite_price_and_changed_age(group):
    db, c, path, users, login, _cid = group
    await db.users.update_one(
        {"_id": users[17]["_id"]}, {"$set": {"football.age_group": "18–24", "community.scope": "city"}}
    )
    game = path.split("/")[-1]
    url = BASE + "/contacts"
    invite = await c.post(url, json={"kind": "game", "subject": game, "target": str(users[17]["_id"])})
    assert invite.is_success
    login(17)
    offer = (await c.get(url)).json()[0]["game"]
    accept = url + "/" + invite.json()["id"] + "/accept"
    await db.games.update_one({}, {"$set": {"hourly_rate": 100}})
    assert (await c.post(accept, json={"version": offer["version"]})).status_code == 409
    assert not await db.participants.find_one({"user_id": users[17]["_id"]})
    offer = (await c.get(url)).json()[0]["game"]
    await db.users.update_one({"_id": users[17]["_id"]}, {"$unset": {"football.age_group": ""}})
    assert not (await c.get(url)).json()
    assert (await c.post(accept, json={"version": offer["version"], "reserve": True})).status_code == 403
    await db.users.update_one({"_id": users[17]["_id"]}, {"$set": {"football.age_group": "18–24"}})
    assert (await c.post(accept, json={"version": offer["version"], "reserve": offer["reserve"]})).is_success
    assert await db.participants.count_documents({"user_id": users[17]["_id"]}) == 1
