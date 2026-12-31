import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
import test_live_api
from bson import ObjectId

from app.api.dependencies import get_current_user
from app.api.routers.community import terms
from app.main import app
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.participants import ParticipantRepository
from app.services.community import Audience, overlaps
from app.services.community_notifications import community_job

local_mongo = test_live_api.local_mongo
env = test_live_api.env

BASE = "/community"
SEARCH = BASE + "/me/looking-for-game"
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
        "intent": "play",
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
async def test_directory_alias_and_contact_card_respect_visibility_before_paging(group):
    db, c, _, users, login, cid = group
    login(5)
    url = BASE + "/players"
    visible, hidden = users[0]["_id"], users[1]["_id"]
    await db.users.update_many(
        {"_id": {"$in": [visible, hidden]}},
        {"$set": {"community.alias": "Левый [край]", "avatar_url": "/private-photo"}},
    )
    rows = (await c.get(url, params={"q": "  ЛЕВЫЙ [к  "})).json()
    assert [p["id"] for p in rows] == [str(visible)]
    assert not (await c.get(url, params={"q": ".*"})).json()
    assert not (await c.get(url, params={"q": "Player 0"})).json()
    assert not (await c.get(url, params={"q": "лев", "offset": 1})).json()
    assert not (await c.get(url, params={"player_id": str(hidden)})).json()
    assert not (await c.get(url, params={"player_id": str(visible), "club": cid})).json()
    card = (await c.get(url, params={"player_id": str(visible)})).json()
    assert card == rows and "avatar" not in card[0] and "available" not in card[0]
    await db.users.update_one({"_id": visible}, {"$set": {"community.photo": True}})
    assert (await c.get(url, params={"player_id": str(visible)})).json()[0]["avatar"] == "/private-photo"
    await db.users.update_one({"_id": visible}, {"$set": {"community_blocks": [users[5]["_id"]]}})
    assert not (await c.get(url, params={"player_id": str(visible)})).json()
    assert not (await c.get(url, params={"q": "край"})).json()


@pytest.mark.asyncio
async def test_directory_name_filter_across_pages(group):
    db, c, _, _users, login, _cid = group
    login(5)
    await db.users.insert_many(
        [{"community": {**CARD, "scope": "city", "alias": f"Вратарь {i}"}, "football": {"age_group": "25–34"}}
         for i in range(34)]
    )
    url = BASE + "/players"
    first = (await c.get(url, params={"q": "ратар"})).json()
    rest = (await c.get(url, params={"q": "ратар", "offset": 30})).json()
    assert len(first) == 31 and len(rest) == 4
    assert first[-1] == rest[0]
    assert len({row["id"] for row in first + rest}) == 34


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
        assert (await c.put(SEARCH, json=example())).status_code == 403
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
async def test_search_belongs_to_player_and_restarts_without_reusing_an_old_link(group):
    db, c, _, users, login, cid = group
    login(0)
    assert (await c.post(BASE + "/calls", json=example())).status_code == 404
    assert (await c.put(SEARCH, json=example(intent="players"))).status_code == 422
    assert (await c.put(SEARCH, json=example(game=str(ObjectId())))).status_code == 422
    assert (await c.put(SEARCH, json=example(expires=stamp(6)))).status_code == 422
    before = await db.games.count_documents({})
    attempts = await asyncio.gather(*(c.put(SEARCH, json=example(club=cid)) for _ in range(2)))
    assert sorted(r.status_code for r in attempts) == [200, 429]
    key = next(r.json()["id"] for r in attempts if r.is_success)
    player = await db.users.find_one({"_id": users[0]["_id"]})
    assert str(player["looking_for_game"]["key"]) == key != str(player["_id"])
    assert (await c.get(BASE + "/me")).json()["looking_for_game"] == key
    await db.users.update_one({"_id": player["_id"]}, {"$unset": {"community_rate.field": ""}})
    assert (await c.put(SEARCH, json=example())).status_code == 409
    assert (await c.put(BASE + "/me", json=CARD)).is_success
    field = BASE + "/field?field=true&focus=" + key
    cancel = BASE + "/field/" + key + "/action/cancel"
    login(5)
    assert (await c.get(field)).status_code == 404
    login(1)
    assert (await c.post(cancel, json={})).status_code == 403
    assert (await c.get(field)).json()[0]["searching"]
    person = (await c.get(BASE + "/players", params={"player_id": str(player["_id"])})).json()[0]
    assert person["looking_for_game"] == key
    await db.club_memberships.update_one({"user_id": users[1]["_id"]}, {"$set": {"status": "left"}})
    assert (await c.get(field)).status_code == 404
    login(0)
    assert (await c.post(cancel, json={})).is_success
    assert not (await c.get(BASE + "/me")).json()["looking_for_game"]
    await db.users.update_one({"_id": player["_id"]}, {"$unset": {"community_rate.field": ""}})
    assert (await c.put(SEARCH, json=example())).json()["id"] != key
    assert (await c.post(cancel, json={})).status_code == 404
    assert await db.games.count_documents({}) == before
    assert "calls" not in await db.list_collection_names()


@pytest.mark.asyncio
async def test_search_settings_and_masked_roster_stay_private(group):
    db, c, _, users, login, _ = group
    me = BASE + "/me"
    res = await c.post("/games", json=dict(start_at=stamp(3), city="Киев", max_players=10, is_public=True))
    path = "/games/" + res.json()["id"]
    target = users[16]["_id"]
    await db.users.update_one({"_id": target}, {"$set": {
        "community": {**CARD, "alias": "Капитан", "scope": "hidden", "invites": False},
        "football.formats": [5], "avatar_url": "private-photo",
    }})
    login(1)
    assert (await c.patch(me, json={"age_group": "25–34"})).status_code == 409
    login(16)
    assert (await c.get(me)).json()["age_missing"]
    assert (await c.patch(me, json={"age_group": "18"})).status_code == 422
    assert (await c.patch(me, json={"age_group": "25–34", "invites": True})).status_code == 422
    assert (await c.patch(me, json={"age_group": "25–34"})).is_success
    assert (await c.patch(me, json={"invites": "true"})).status_code == 422
    assert (await c.patch(me, json={"invites": True})).is_success
    profile = (await c.get(me)).json()
    assert profile["wide"] and profile["card"]["scope"] == "hidden"
    assert (await c.get("/football/me")).json()["settings"]["formats"] == [5]
    assert (await c.post(path + "/join")).is_success
    login(0)
    game = await db.games.find_one({"_id": ObjectId(res.json()["id"])})
    await ParticipantRepository(db).join_player(game, users[5], keep_active=True)
    detail = (await c.get(path)).json()
    entry = detail["participants"][0]
    assert entry["display_name"] == "Игрок 1" and entry["is_masked"]
    assert not entry["user_id"] and not entry["avatar_url"] and not entry["primary_position"]
    assert str(target) not in str(entry) and "Player 16" not in str(entry)
    session = await c.post(path + "/live", json={
        "command_id": "check_names", "expected_roster_key": detail["live_summary"]["roster_key"],
    })
    assert session.is_success, session.text
    live = session.json()["snapshot"]
    assert live["people"][0]["display_name"] == "Игрок 1"
    assert live["people"][0]["is_masked"] and "private-photo" not in str(live)
    assert live["people"][1]["display_name"] == "Игрок 2"
    login(5)
    spectator = (await c.get(path + "/live")).json()
    assert spectator["people"][0]["display_name"] == "Игрок 1"
    assert "Капитан" not in str(spectator) and "private-photo" not in str(spectator)
    login(0)
    await db.users.update_one({"_id": target}, {"$set": {"community_blocks": [users[0]["_id"]]}})
    blocked = (await c.get(path + "/live")).json()
    assert "Капитан" not in str(blocked)
    assert blocked["people"][0]["display_name"] == "Игрок 1"
    await db.users.update_one({"_id": target}, {"$set": {"community_blocks": [], "football.age_group": "<18"}})
    assert (await c.get(path)).json()["participants"][0]["display_name"] == "Игрок 1"


@pytest.mark.asyncio
async def test_field_keeper_uses_visible_players_not_the_vacancy(group):
    db, client, _, users, login, club = group
    users[0]["player_profile"] = {"primary_position": "GK"}
    await db.users.update_one({"_id": users[0]["_id"]}, {"$set": {"community.position": "DEF"}})
    status = (await client.put(SEARCH, json=example(club=club, position="GK"))).json()
    field = BASE + "/field?field=true&focus=" + status["id"]
    assert (await client.get(field)).json()[0]["keeper"]
    login(1)
    assert not (await client.get(field)).json()[0].get("keeper")


@pytest.mark.asyncio
async def test_managed_games_share_counts_and_keep_join_terms(group, monkeypatch):
    db, client, _, _, _, cid = group
    await db.games.update_one({}, {"$set": {"max_players": 1}})
    full = await db.games.find_one({})
    later = {
        **full, "_id": ObjectId(), "start_at": full["start_at"] + timedelta(hours=2),
        "max_players": 2, "location": {"title": "Арена"}, "price": 150,
    }
    empty = {**full, "_id": ObjectId(), "start_at": full["start_at"] + timedelta(hours=4), "city": "Киев"}
    await db.games.insert_many([empty, later, {**full, "_id": ObjectId(), "start_at": datetime.now(UTC)}])
    await db.participants.insert_many([
        {"game_id": later["_id"], "type": "friend", "status": status}
        for status in ("confirmed", "reserve", "removed")
    ])
    expected = [
        {**await terms(SimpleNamespace(db=db), game), "club": cid, "public": True}
        for game in (full, later, empty)
    ]
    assert [g["reserve"] for g in expected] == [True, False, False]
    single = AsyncMock(side_effect=AssertionError("unexpected per-game count"))
    monkeypatch.setattr(ParticipantRepository, "count_confirmed", single)
    assert (await client.get(BASE + "/me")).json()["games"] == expected


@pytest.mark.asyncio
async def test_city_pages_mix_searches_and_games_after_visibility_checks(group, monkeypatch):
    db, client, path, users, login, _ = group
    url = BASE + "/field"
    created = (await client.put(SEARCH, json=example(city="  КиЕв  ", price=100))).json()["id"]
    source = await db.users.find_one({"_id": users[0]["_id"]})
    original = source["looking_for_game"]
    assert original["city_key"] == "киев"
    rows = []
    for i in range(69):
        uid, key = ObjectId(), ObjectId()
        status = {**original, "key": key, "price": 0, "at": original["at"] + timedelta(seconds=i + 1)}
        await db.users.insert_one({"_id": uid, "community": CARD, "looking_for_game": status,
                                   "football": {"age_group": "25–34" if i < 36 else "<18"}})
        if i < 36:
            rows.append({"_id": key})
    await db.users.update_one({"_id": users[6]["_id"]}, {"$set": {"looking_for_game": {
        **original, "key": ObjectId(), "city": "Одесса", "city_key": "одесса"}}})
    game = await db.games.find_one({})
    await db.games.update_one({}, {"$set": {"city": "Киев", "max_players": 20, "recruitment": {
        "at": original["at"] + timedelta(seconds=40), "owner": users[0]["_id"], "club": None,
        "city_key": "киев", "area": "Центр", "description": "Игра", "level": None, "position": None}}})
    login(5)
    loaded = set()
    load = Audience.load

    async def track(self, ids):
        loaded.update(ids)
        await load(self, ids)

    monkeypatch.setattr(Audience, "load", track)
    expected = [str(game["_id"])] + [str(row["_id"]) for row in reversed(rows)] + [created]
    first = (await client.get(url, params={"city": " КИЕВ "})).json()
    second = (await client.get(url, params={"city": "киев", "offset": 30})).json()
    assert [r["id"] for r in first] == expected[:31]
    assert [r["id"] for r in second] == expected[30:]
    assert all("city_key" not in row for row in first + second)
    assert users[6]["_id"] not in loaded
    params = {"field": True, "focus": created, "city": "Одесса", "budget": 0, "offset": 6}
    assert [r["id"] for r in (await client.get(url, params=params)).json()] == expected[7:14]


@pytest.mark.asyncio
async def test_city_field_pages_keep_focus_without_changing_regular_feed(group):
    db, client, _, users, login, _ = group
    ids = []
    game = await db.games.find_one({})
    for i in range(8):
        gid = ObjectId()
        await db.games.insert_one({**game, "_id": gid, "city": "Киев", "recruitment": {
            "owner": users[0]["_id"], "at": datetime.now(UTC) + timedelta(seconds=i), "club": None,
            "city_key": "киев", "description": f"Нужна команда {i}", "area": "Центр", "position": None,
            "level": None}})
        ids.append(str(gid))
    login(4)
    ids.insert(0, str(game["_id"]))  # The public club game also appears without a call.
    path = BASE + "/field?field=true&focus=" + ids[0]
    first = (await client.get(path)).json()
    second = (await client.get(path + "&offset=6")).json()
    assert len(first) == 7 and first[0]["id"] == ids[0]
    assert [c["id"] for c in first[:6] + second] == [ids[0], *reversed(ids[1:])]
    assert len((await client.get(BASE + "/field")).json()) == len(ids)
    assert (await client.get(BASE + "/field?field=true")).status_code == 422
    await db.users.update_one({"_id": users[0]["_id"]}, {"$set": {"community_blocks": [users[4]["_id"]]}})
    assert (await client.get(path)).status_code == 404
    assert (await client.get(BASE + "/field?field=true&city=Киев")).json() == []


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
    db, c, path, users, login, _cid = group
    assert (await c.put(SEARCH, json=example(description="@contact"))).status_code == 422
    call = (await c.put(SEARCH, json=example())).json()["id"]
    await db.games.update_one({}, {"$set": {"created_by": users[16]["_id"]}})
    login(16)
    assert (await c.post(BASE + "/field/" + call + "/action/reply", json={"suggestion": path.split("/")[-1]})).is_success
    login(0)
    view = (await c.get(BASE + "/field?mine=true")).json()[0]
    assert view["replies"][0]["name"] == "Участник" and str(users[16]["_id"]) not in str(view)
    assert (
        await c.post(BASE + "/safety", json={"entry": call, "reply": view["replies"][0]["key"]})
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
    await db.users.update_one(
        {"_id": users[0]["_id"]},
        {
            "$set": {
                "looking_for_game.expires": max(stamp(1), int(daytime.timestamp() * 1000) + 3600000),
                "looking_for_game.at": daytime - timedelta(minutes=3),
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
    await db.users.update_one({"_id": users[0]["_id"]}, {"$set": {"looking_for_game.expires": 0}})
    remaining = (await c.get(BASE + "/field")).json()
    assert [row["id"] for row in remaining] == [path.split("/")[-1]]
    assert remaining[0]["name"] == "Организатор" and not remaining[0]["recruiting"]
    assert (
        await c.post(BASE + "/field/" + call + "/action/reject", json={"key": view["replies"][0]["key"]})
    ).status_code == 404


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
    assert (await c.get(contacts)).json()[0]["club_id"] == cid
    login(5)
    assert "club_id" not in (await c.get(contacts)).json()[0]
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


CHAT = BASE + "/field-chat"


@pytest.mark.asyncio
async def test_field_chat_posting_and_city_visibility(group):
    db, c, _, users, login, _ = group
    body = {"city": "Киев", "text": "Кто сегодня играет?"}
    for invalid in [
        {"text": "  "}, {"text": "\u200b"}, {"text": "а" * 181}, {"text": "t.me/spam"},
        {"text": "123 456 789"}, {"text": None}, {"reaction": "👍"},
        {"reaction": "🙃", "text": None}, {"owner": str(users[0]["_id"])},
    ]:
        assert (await c.post(CHAT, json={**body, **invalid})).status_code == 422
    for index in (1, 2):
        login(index)
        assert (await c.post(CHAT, json=body)).status_code == 403
    login(0)
    users[0]["email_verified"] = False
    assert (await c.post(CHAT, json=body)).status_code == 403
    users[0]["email_verified"] = True
    posted = await c.post(CHAT, json=body)
    assert posted.is_success, posted.text
    assert (await c.post(CHAT, json={"city": "Киев", "reaction": "👍"})).status_code == 429
    assert (await c.get(CHAT, params={"city": "Киев"})).json()["items"][0]["mine"]
    login(2)
    assert (await c.get(CHAT, params={"city": "Львов"})).json()["items"] == []
    res = await c.get(CHAT, params={"city": " киЕв "})
    assert res.headers["cache-control"] == "private, no-store"
    item = res.json()["items"][0]
    assert item["name"] == CARD["alias"] and not item["mine"] and item["text"] == body["text"]
    assert str(users[0]["_id"]) not in res.text and "telegram" not in res.text
    await db.users.update_one({"_id": users[0]["_id"]}, {"$unset": {"football.age_group": ""}})
    assert not (await c.get(CHAT, params={"city": "Киев"})).json()["items"]
    await db.users.update_one({"_id": users[2]["_id"]}, {"$unset": {"community": ""}})
    assert (await c.post(CHAT, json=body)).status_code == 409


@pytest.mark.asyncio
async def test_field_chat_history_limits_speech_not_messages(group, monkeypatch):
    db, c, _, users, login, _ = group
    clock = stamp()
    monkeypatch.setattr("app.api.routers.field_chat.millis", lambda: clock)
    for i in (0, 4, 5, 6):
        login(i)
        assert (await c.post(CHAT, json={"city": "Киев", "reaction": "⚽"})).is_success
    await db.users.update_one({"_id": users[6]["_id"]}, {"$unset": {"community_rate": ""}})
    assert (await c.post(CHAT, json={"city": "Киев", "text": "Ещё играем"})).is_success
    params = {"city": "Киев"}
    feed = (await c.get(CHAT, params=params)).json()["items"]
    assert len(feed) == 5
    assert [i for i, m in enumerate(feed) if m.get("remaining")] == [1, 2, 4]
    assert feed[-1]["text"] == "Ещё играем" and feed[-2]["reaction"] == "⚽"
    preview = (await c.get(CHAT, params={**params, "preview": True})).json()
    assert preview == {"items": [feed[1], feed[2], feed[4]], "before": None}
    clock += 7100
    assert not (await c.get(CHAT, params={**params, "preview": True})).json()["items"]
    assert len((await c.get(CHAT, params=params)).json()["items"]) == 5
    await db.field_messages.insert_many([
        {"owner": users[4]["_id"], "city": "киев", "alias": "Автор", "text": str(i),
         "reaction": None, "at": clock}
        for i in range(30)
    ])
    first = (await c.get(CHAT, params=params)).json()
    second = (await c.get(CHAT, params={**params, "before": first["before"]})).json()
    assert len(first["items"]) == 30 and not second["before"]
    assert [m["id"] for m in second["items"]] == [m["id"] for m in feed]
    assert all("remaining" not in m for m in second["items"])
    await db.users.update_one(
        {"_id": users[4]["_id"]}, {"$addToSet": {"community_blocks": users[6]["_id"]}}
    )
    visible = (await c.get(CHAT, params=params)).json()
    assert not visible["before"]
    assert [m["id"] for m in visible["items"]] == [m["id"] for m in feed if m != feed[1]]


@pytest.mark.asyncio
async def test_field_chat_links_only_known_characters(group):
    _, c, game_path, users, login, cid = group
    call = (await c.put(SEARCH, json=example(club=cid, places=3))).json()["id"]
    params = {"city": "Киев", "keys": [call]}
    assert (await c.post(CHAT, json={"city": "Киев", "text": "На поле"})).is_success
    login(4)
    path = BASE + "/field/" + call + "/action/"
    assert (await c.post(path + "reply", json={"suggestion": game_path.split("/")[-1]})).is_success
    assert (await c.post(CHAT, json={"city": "Киев", "reaction": "❤️"})).is_success
    login(0)
    key = (await c.get(BASE + "/field?mine=true")).json()[0]["replies"][0]["key"]
    items = (await c.get(CHAT, params=params)).json()["items"]
    assert [m["anchors"] for m in items] == [[call], []]
    login(1)
    team = await c.get(CHAT, params=params)
    assert team.json()["items"][0]["anchors"] == [call] and key not in team.text
    login(5)
    outside = await c.get(CHAT, params=params)
    assert len(outside.json()["items"]) == 2 and call not in outside.text and key not in outside.text
    assert str(users[4]["_id"]) not in outside.text
    assert (await c.get(CHAT, params={**params, "keys": [call] * 7})).status_code == 422


@pytest.mark.asyncio
async def test_field_chat_block_and_moderator_review(group):
    db, c, _, users, login, _ = group
    params = {"city": "Киев"}
    message = (await c.post(CHAT, json={**params, "text": "Спам"})).json()["id"]
    target = {"message": message, "reason": "Жалоба"}
    assert (await c.post(BASE + "/safety", json=target)).status_code == 403
    login(4)
    assert (await c.post(CHAT, json={**params, "reaction": "👋"})).is_success
    assert (await c.post(BASE + "/safety", json=target)).is_success
    assert len((await c.get(CHAT, params=params)).json()["items"]) == 1
    login(0)
    assert len((await c.get(CHAT, params=params)).json()["items"]) == 1
    assert "Спам" not in (await c.get(BASE + "/reports")).text
    users[7]["is_super_admin"] = True
    login(7)
    report = (await c.get(BASE + "/reports")).json()[0]
    assert report["message"] and report["snapshot"]["message"] == "Спам" and not report["entry"]
    link = BASE + "/reports/" + report["id"]
    for action in ("take", "hide"):
        assert (await c.post(link, json={"action": action, "note": "Причина"})).is_success
    assert len((await c.get(CHAT, params=params)).json()["items"]) == 1
    assert (await c.post(BASE + "/safety", json=target)).status_code == 404
    await db.users.update_one({"_id": users[7]["_id"]}, {"$set": {"community_until": datetime.now(UTC) + timedelta(hours=1)}})
    assert (await c.get(CHAT, params=params)).status_code == 403


@pytest.mark.asyncio
async def test_map_call_binds_only_a_published_football_pitch_in_the_same_city(group):
    from app.footbolink import CALENDAR

    db, client, _, _, login, _ = group
    doc = CALENDAR.initial({"city": "Киев", "published": True, "managers": []})
    doc.update(config=1)
    sid, hidden, other = (str(ObjectId()) for _ in range(3))
    doc["spaces"] = {
        sid: {"sports": ["football"]},
        hidden: {"sports": ["football"]},
        other: {"sports": ["tennis"]},
    }
    doc["channels"][CALENDAR.product]["listing"] = {sid: True, hidden: False, other: True}
    vid = str((await db.venues.insert_one(doc)).inserted_id)
    pitch = {"venue": vid, "space": sid}
    url = BASE + "/field"
    for invalid in [hidden, other, str(ObjectId())]:
        res = await client.put(SEARCH, json=example(pitch={**pitch, "space": invalid}))
        assert res.status_code == 404
    assert (await client.put(SEARCH, json=example(pitch=pitch, city="Львов"))).status_code == 422
    assert (await client.put(SEARCH, json=example(pitch={**pitch, "lat": 48}))).status_code == 422
    await db.venues.update_one({}, {"$set": {CALENDAR.channel + ".published": False}})
    assert (await client.put(SEARCH, json=example(pitch=pitch))).status_code == 404
    await db.venues.update_one({}, {"$set": {CALENDAR.channel + ".published": True}})
    created = await client.put(SEARCH, json=example(pitch=pitch))
    assert created.is_success, created.text
    login(4)
    data = (await client.get(url, params={"city": "Киев"})).json()
    assert data[0]["pitch"] == pitch
    assert not (await db.venues.find_one({}))["bookings"]


@pytest.mark.asyncio
@pytest.mark.parametrize("kind", ["match", "training", "practice", "pickup"])
async def test_game_kinds_and_open_capacity(group, kind):
    from app.services.render import GAME_KINDS, format_game_header

    db, c, _, users, login, _ = group
    login(0)
    program = "Удары <с лёта>" if kind in ("training", "practice") else ""
    body = dict(kind=kind, title="На стадионе", city="Киев", start_at=stamp(5),
                program=program, flexible_capacity=True, location_pending=True,
                creation_key="game_kinds_1234", is_public=True)
    await db.users.update_one({"_id": users[0]["_id"]}, {"$set": {"default_location": {"title": "Дом"}}})
    created = await c.post("/games", json=body)
    assert created.status_code == 201, created.text
    game = created.json()
    assert game["max_players"] == 60 and game["flexible_capacity"] and not game["location"]
    assert game["kind"] == kind and game["program"] == program
    assert (await c.post("/games", json=body)).json()["id"] == game["id"]
    assert (await c.post("/games", json={**body, "kind": "invalid"})).status_code == 422
    assert (await c.post("/games", json={**body, "max_players": 9})).status_code == 422
    path = "/games/" + game["id"]
    detail = (await c.get(path)).json()
    assert bool(detail.get("live_summary")) == (kind in ("match", "pickup"))
    header = format_game_header(await db.games.find_one({"_id": ObjectId(game["id"])}), 0)
    if kind != "match":
        assert game["format_description"] == GAME_KINDS[kind] and GAME_KINDS[kind] in header
    if program:
        assert "Удары &lt;с лёта&gt;" in header
    assert (await c.patch("/admin" + path, json={"venue": "Парк", "max_players": 6})).status_code == 200
    updated = (await c.get(path)).json()
    assert updated["location"]["title"] == "Парк" and updated["max_players"] == 6
    assert not updated["flexible_capacity"] and updated["join_version"] != detail["join_version"]


@pytest.mark.asyncio
async def test_recruitment_tracks_the_game_and_only_the_game_owns_seats(group):
    db, c, _, users, login, _ = group
    login(0)
    await db.games.update_one({}, {"$set": {"is_public": False}})
    game = (await c.post("/games", json=dict(
        kind="practice", start_at=stamp(4), city="Киев", max_players=2, hourly_rate=200,
        duration_minutes=60, is_public=True,
    ))).json()
    path = "/games/" + game["id"]
    calls = BASE + "/field"
    url = BASE + "/games/" + game["id"] + "/recruitment"
    payload = {"position": "GK", "description": "Нужен вратарь", "area": "Центр"}
    assert (await c.put(url, json={"description": "https://example.org"})).status_code == 422
    key = (await c.put(url, json=payload)).json()["id"]
    assert (await c.put(url, json=payload)).json()["id"] == key
    assert key == game["id"]
    assert (await c.get(path)).json()["my_field_recruitment"] == "city"
    settings = (await db.games.find_one({"_id": ObjectId(key)}))["recruitment"]
    assert "start" not in settings and "price" not in settings and "places" not in settings
    login(5)
    assert (await c.put(url, json={})).status_code == 409
    field = calls + "?field=true&city=Киев"
    row, = (await c.get(field)).json()
    assert row["game_id"] == game["id"] and row["kind"] == "practice"
    assert row["game_title"] == game["title"]
    assert row["left"] == 2 and row["price"] == 100 and row["position"] == "GK"
    assert (await c.post(calls + "/" + key + "/action/reply", json={})).status_code == 409
    assert (await c.post(path + "/join", params={"version": game["join_version"]})).status_code == 200
    row, = (await c.get(field)).json()
    assert row["playing"] and row["left"] == 1 and not row.get("replies")
    assert "calls" not in await db.list_collection_names()
    login(0)
    new_time = stamp(2)
    assert (await c.patch("/admin" + path, json={"start_at": new_time, "hourly_rate": 500})).status_code == 200
    login(6)
    assert (await c.post(path + "/join", params={"version": game["join_version"]})).status_code == 409
    assert not (await c.get(field + "&budget=150")).json()
    row, = (await c.get(field, params={"field": True, "city": "Киев", "start": stamp(1), "end": stamp(3)})).json()
    assert row["price"] == 250 and row["start"] == new_time
    assert (await c.post(path + "/join")).status_code == 200
    login(4)
    full, = (await c.get(field)).json()
    assert full["game_id"] == key and full["state"] == "filled" and not full["recruiting"]
    assert not full["description"] and not (await c.get(field + "&free=1")).json()
    assert not (await c.get("/games/public")).json()[0].get("recruiting")
    await db.contacts.insert_one({"sender": users[4]["_id"], "recipient": users[0]["_id"],
                                  "kind": "follow", "state": "active"})
    assert (await c.get(calls + "?mine=true&following=true")).json() == []
    login(5)
    assert (await c.get(field)).json()[0]["state"] == "filled"
    assert (await c.post(path + "/leave")).status_code == 200
    reopened, = (await c.get(field)).json()
    assert reopened["left"] == 1 and reopened["recruiting"]
    login(0)
    assert (await c.patch("/admin" + path, json={"is_public": False})).status_code == 200
    login(4)
    assert (await c.get(field)).json() == []
    assert (await c.get(field + "&focus=" + key)).status_code == 404


@pytest.mark.asyncio
async def test_public_game_stays_on_field_independently_of_call(group, monkeypatch):
    from app.api.dependencies import get_optional_user
    from app.services.community_notifications import has_news

    db, client, path, users, login, _ = group
    gid = path.split("/")[-1]
    field = BASE + "/field?field=true&city=Киев"
    cancel = BASE + "/field/" + gid + "/action/cancel"
    await db.games.update_one({}, {"$set": {"max_players": 20, "city": "Киев"}})
    viewer = users[5]["_id"]
    login(5)
    row, = (await client.get(field)).json()
    assert row["game_id"] == gid and row["left"] == 5 and row["name"] == "Организатор"
    assert not row["has_call"] and not row["recruiting"] and not row["description"]
    assert "keeper" not in row and str(users[0]["_id"]) not in str(row)
    assert (await client.get(field + "&focus=" + gid)).json() == [row]
    assert (await client.get(BASE + "/field?chronological=1&free=1")).json() == [row]
    assert not (await client.get(BASE + "/field?city=Одесса")).json()
    ctx = Audience(db)
    await ctx.load([viewer])
    ctx.users[viewer]["community"]["call_alerts"] = True
    since = datetime.now(UTC) - timedelta(minutes=5)
    assert not await has_news(ctx, ctx.users[viewer], since)
    login(0)
    assert (await client.post(cancel, json={})).status_code == 404
    url = BASE + "/games/" + gid + "/recruitment"
    assert (await client.put(url, json={"description": "Берите форму"})).is_success
    assert await has_news(ctx, ctx.users[viewer], since)
    monkeypatch.setitem(app.dependency_overrides, get_optional_user, lambda: None)
    summary, = (await client.get("/games/public")).json()
    assert summary["recruiting"] and "recruitment" not in summary and "Берите форму" not in str(summary)
    login(5)
    marked, = (await client.get(field)).json()
    assert marked["game_id"] == gid and marked["recruiting"] and marked["description"] == "Берите форму"
    await db.games.update_one({}, {"$set": {"recruitment.hidden": True}})
    assert (await client.get(field)).json() == [row]
    assert not (await client.get("/games/public")).json()[0].get("recruiting")
    assert not await has_news(ctx, ctx.users[viewer], since)
    await db.games.update_one({}, {"$unset": {"recruitment.hidden": ""}})
    login(0)
    assert (await client.post(cancel, json={})).is_success
    login(5)
    assert (await client.get(field)).json() == [row]
    assert not await has_news(ctx, ctx.users[viewer], since)
    for status in ("registration_closed", "gathering_closed", "game_started"):
        await db.games.update_one({}, {"$set": {"status": status}})
        closed, = (await client.get(field)).json()
        assert closed["game_status"] == status and not closed["recruiting"] and not closed["live_active"]
        assert not (await client.get(field + "&free=1")).json()
    for status in ("finished", "payment_collection", "closed", "cancelled"):
        await db.games.update_one({}, {"$set": {"status": status}})
        assert not (await client.get(field)).json()


@pytest.mark.asyncio
async def test_field_live_badge_only_shows_score_to_confirmed_players(group):
    db, client, path, users, login, _ = group
    field = BASE + "/field?field=true&city=Киев"
    live = {
        "schema_version": 1, "state": "running", "rules": {"period_seconds": 1200},
        "current_match": {"score": [2, 1], "period": 2, "lineups": {"red": ["private"]}},
        "clocks": {"period": {"remaining_ms": 390000, "deadline": stamp() + 390000}},
    }
    await db.games.update_one({}, {"$set": {"status": "game_started", "live": live,
                                            "start_at": datetime.now(UTC) - timedelta(minutes=34)}})
    await db.games.insert_one({"is_public": True, "city": "Киев", "status": "registration_open",
                               "created_at": datetime.now(UTC), "start_at": datetime.now(UTC) + timedelta(hours=1)})
    login(5)
    mine, upcoming = (await client.get(field)).json()
    assert mine["game_id"] == path.split("/")[-1] and mine["live_active"] and mine["playing"]
    assert mine["live_score"] == [2, 1] and mine["live_minute"] == 34
    assert "private" not in str(mine) and not upcoming["live_active"]
    await db.games.update_one({"live": {"$exists": True}}, {"$set": {"live.state": "paused"}})
    paused = (await client.get(BASE + "/field?chronological=1")).json()[0]
    assert paused["live_score"] == [2, 1] and "live_minute" not in paused
    await db.participants.update_one({"user_id": users[5]["_id"]}, {"$set": {"status": "reserve"}})
    for index in (5, 16):
        login(index)
        spectator = (await client.get(field)).json()[0]
        assert spectator["live_active"] and not spectator["playing"]
        assert not {"live_score", "live_minute", "live"} & spectator.keys()
    await db.games.update_one({"live": {"$exists": True}}, {"$set": {"live.state": "review"}})
    assert not (await client.get(field)).json()[0]["live_active"]


@pytest.mark.asyncio
async def test_dock_can_request_started_games_before_a_scoreboard_exists(group):
    db, client, path, users, login, club = group
    url = "/games/my?started_only=true"
    login(2)
    assert not (await client.get(url)).json()
    await db.games.update_one({}, {"$set": {"status": "game_started"}})
    await db.games.insert_one({"title": "Upcoming", "status": "registration_open", "club_id": ObjectId(club),
                               "start_at": datetime.now(UTC) + timedelta(hours=1)})
    for suffix in ("", "&club_id=" + club):
        game, = (await client.get(url + suffix)).json()
        assert game["id"] == path.split("/")[-1] and not game["live_active"]
        assert any(p.get("user_id") == str(users[2]["_id"]) for p in game["participants"])
    assert len((await client.get("/games/my")).json()) == 2
    login(16)
    assert not (await client.get(url)).json()
    assert (await client.get(url + "&club_id=" + club)).status_code == 403


@pytest.mark.asyncio
async def test_schedule_combines_games_and_searches_before_filtering_and_paging(group):
    db, client, path, users, login, _ = group
    game = await db.games.find_one({})
    await db.games.insert_one({"title": "Ближайшая", "is_public": True, "status": "registration_open",
                               "city": "Киев", "start_at": datetime.now(UTC) + timedelta(hours=1)})
    await db.games.insert_one({**game, "_id": ObjectId(), "title": "Закрытая", "is_public": False})
    created = (await client.put(SEARCH, json=example())).json()["id"]
    login(5)
    url = BASE + "/field?chronological=1&city=киев"
    rows = (await client.get(url)).json()
    assert [r.get("game_title") for r in rows] == ["Ближайшая", None, "Test"]
    assert rows[1]["id"] == created and rows[2]["id"] == path.split("/")[-1]
    assert (await client.get(url + "&searching=1")).json() == rows[1:2]
    assert (await client.get(url + "&searching=1&offset=1")).json() == []
    assert (await client.get(BASE + "/field?searching=1&city=Одесса")).json() == []
    assert (await client.get(url + "&offset=1")).json() == rows[1:]
    assert (await client.get(url + "&free=1")).json() == rows[:1]
    assert (await client.get(url + "&free=1&offset=1")).json() == []


@pytest.mark.asyncio
async def test_recruitment_cannot_open_private_games_or_leak_club_posts(group):
    db, c, path, users, login, cid = group
    login(0)
    url = BASE + "/games/" + path.split("/")[-1] + "/recruitment"
    await db.games.update_one({}, {"$set": {"city": "Киев", "is_public": False, "club_id": None}})
    assert (await c.put(url, json={})).status_code == 409
    await db.games.update_one({}, {"$set": {"club_id": ObjectId(cid), "max_players": 20}})
    key = (await c.put(url, json={})).json()["id"]
    field = BASE + "/field?field=true&focus=" + key
    login(5)
    assert (await c.get(field)).status_code == 404
    login(1)
    row, = (await c.get(field)).json()
    assert row["club"] == "Факел" and row["left"] == 5 and row["playing"]
    login(0)
    assert (await c.get(path)).json()["my_field_recruitment"] == "club"
    assert (await c.post(BASE + "/field/" + key + "/action/cancel", json={})).status_code == 200
    assert (await db.games.find_one({}))["status"] == "registration_open"
    assert "my_field_recruitment" not in (await c.get(path)).json()
    assert await db.participants.count_documents({"status": "confirmed"}) == 15


@pytest.mark.asyncio
async def test_search_accepts_public_game_suggestions_without_booking(group):
    db, c, path, users, login, _ = group
    login(16)
    users[16]["email_verified"] = True
    await db.users.update_one({"_id": users[16]["_id"]}, {"$set": {"football.age_group": "25–34"}})
    url = BASE + "/field"
    key = (await c.put(SEARCH, json=example())).json()["id"]
    base = url + "/" + key
    assert (await c.post(base + "/game", json=dict(title="Игра", capacity=10, hourly_rate=0, field="Парк"))).status_code == 404
    login(0)
    reply = base + "/action/reply"
    assert (await c.post(reply, json={})).status_code == 422
    assert (await c.post(reply, json={"suggestion": path.split("/")[-1]})).status_code == 200
    login(16)
    row, = (await c.get(url + "?mine=true")).json()
    offer, = row["replies"]
    assert offer["game"] == path.split("/")[-1]
    assert row["searching"] and row["id"] == key and "game_id" not in row
    assert await db.games.count_documents({}) == 1
    assert await db.participants.count_documents({"user_id": users[16]["_id"]}) == 0
    assert (await c.post(base + "/action/accept", json={"key": offer["key"]})).status_code == 422
    await db.games.update_one({}, {"$set": {"is_public": False}})
    assert "game" not in (await c.get(url + "?mine=true")).json()[0]["replies"][0]


@pytest.mark.asyncio
async def test_simple_game_coach_optional_score_and_target(group):
    db, c, _, users, login, _ = group
    login(0)
    body = dict(title="Во дворе", start_at=stamp(3), city="Киев", hourly_rate=0,
                max_players=12, target_players=8, team_format=False)
    for bad in ({"max_players": 1, "target_players": 1}, {"target_players": 1}, {"coach": "Иван"}, {"payment_timing": "before"}, {"target_players": 13}):
        assert (await c.post("/games", json={**body, **bad})).status_code == 422
    game = (await c.post("/games", json=body)).json()
    assert not game["team_format"] and game["format_description"] == "Игра"
    assert game["target_players"] == 8 and not game["live_active"]
    assert (await c.patch("/admin/games/" + game["id"], json={
        "team_format": True, "teams_count": 2, "players_per_team": 4,
    })).is_success
    changed = (await c.get("/games/" + game["id"])).json()
    assert changed["max_players"] == 12 and changed["team_format"] and changed["players_per_team"] == 4
    path = "/games/" + game["id"]
    assert (await c.patch("/admin" + path, json={"target_players": 1})).status_code == 422
    assert (await c.patch("/admin" + path, json={"target_players": 13})).status_code == 422
    assert (await c.patch("/admin" + path, json={"target_players": 7})).status_code == 200
    assert (await c.post("/admin" + path + "/start")).status_code == 200
    started = (await c.get(path)).json()
    assert started["target_players"] == 7 and not started["live_active"] and "score" not in started
    finish = "/admin" + path + "/finish"
    assert (await c.post(finish, json={"score": [0, -1]})).status_code == 422
    assert (await c.post(finish, json={"score": [0, 0]})).status_code == 200
    assert (await c.get(path)).json()["score"] == [0, 0]
    lesson = (await c.post("/games", json={**body, "kind": "training", "coach": " Игорь ", "max_players": 1, "target_players": 1})).json()
    assert lesson["coach"] == "Игорь" and not lesson["team_format"]
    assert lesson["max_players"] == lesson["target_players"] == 1
    path = "/games/" + lesson["id"]
    assert (await c.patch("/admin" + path, json={"max_players": 2})).is_success
    assert (await c.patch("/admin" + path, json={"max_players": 1})).is_success
    assert (await c.post("/admin" + path + "/finish", json={"score": [2, 3]})).status_code == 422
    assert (await c.post("/admin" + path + "/finish", json={})).status_code == 200
    assert "score" not in (await c.get(path)).json()


@pytest.mark.asyncio
async def test_gathering_uses_one_roster_until_manager_confirms(group):
    from app.repositories.games import GameRepository
    from app.services.scheduler import check_and_start_due_games_job

    db, c, _, users, login, _ = group
    login(0)
    body = dict(start_at=stamp(3), city="Киев", max_players=10, target_players=8, hourly_rate=200,
                status="gathering", payment_timing="before", location_pending=True, is_public=True, creation_key="gathering-game-1")
    game = (await c.post("/games", json=body)).json()
    assert game["status"] == "gathering" and "preliminary" not in game
    gid = game["id"]
    path = "/games/" + gid
    confirm = "/admin" + path + "/confirm"
    assert (await c.put(BASE + "/games/" + gid + "/recruitment", json={})).is_success
    field = BASE + "/field?field=true&city=Киев"
    assert (await c.get(field)).json()[0]["game_status"] == "gathering"
    assert (await c.post("/games", json={**body, "status": "registration_open"})).status_code == 409
    assert "live_summary" not in (await c.get(path)).json()
    assert (await c.post("/admin" + path + "/start")).status_code == 409
    assert (await c.post("/admin" + path + "/finish", json={})).status_code == 409
    login(5)
    joined = await c.post(path + "/join", params={"version": game["join_version"]})
    assert joined.is_success
    assert (await c.post(confirm)).status_code == 403
    inbox = BASE + "/inbox"
    assert not any(n["target"] == gid for n in (await c.get(inbox)).json()["items"])
    login(0)
    repo = GameRepository(db)
    assert not await repo.finish_game(gid)
    assert await repo.open_friends(gid)
    assert (await repo.get(gid))["status"] == "gathering"
    assert await repo.close_registration(gid)
    assert (await repo.get(gid))["status"] == "gathering_closed"
    assert await repo.open_registration(gid, confirmed_count=1)
    assert (await repo.get(gid))["status"] == "gathering"
    assert await repo.close_friends(gid)
    advance = "/finance" + path + "/" + joined.json()["id"]
    payment = dict(key="gathering-advance", action="advance", version=0, method="cash", amount=1000)
    assert (await c.post(advance, json=payment)).status_code == 409
    login(6)
    extra = (await c.post(path + "/join")).json()
    login(0)
    assert await ParticipantRepository(db).move_to_reserve(gid, extra["id"])
    await db.games.update_one({"_id": ObjectId(gid)}, {"$set": {"start_at": datetime.now(UTC) - timedelta(minutes=1)}})
    await check_and_start_due_games_job(None)
    assert (await repo.get(gid))["status"] == "gathering"
    assert (await c.post(confirm)).status_code == 409
    assert (await c.patch("/admin" + path, json={"start_at": stamp(2)})).is_success
    before = (await c.get(path)).json()
    assert before["status"] == "gathering" and before["confirmed_count"] == 1 and not before.get("can_collect_advance")
    assert (await c.post(confirm)).is_success
    assert (await c.post(confirm)).status_code == 409
    after = (await c.get(path)).json()
    assert after["status"] == "registration_open"
    assert before["join_version"] != after["join_version"]
    assert after["participants"] == before["participants"]
    rows = (await c.get(field + "&focus=" + gid)).json()
    assert len(rows) == 2 and rows[1]["game_title"] == "Test"
    row = rows[0]
    assert row["game_id"] == gid and row["game_status"] == "registration_open" and row["left"] == 9
    assert after["can_collect_advance"]
    assert after["reserve_count"] == 1
    assert (await c.post(advance, json=payment)).is_success
    login(5)
    notice, = [n for n in (await c.get(inbox)).json()["items"] if n["target"] == gid]
    assert notice["game_confirmed"]
    login(0)
    assert (await c.post("/admin" + path + "/start")).is_success


@pytest.mark.asyncio
async def test_inline_profile_visibility_and_revocation(group, monkeypatch):
    from app.bot import cards
    from app.config.settings import get_settings

    db, c, path, users, login, _ = group
    gid = path.split("/")[-1]
    uid = users[5]["_id"]
    profile = "/users/" + str(uid)
    link = get_settings().webapp_url.rstrip("/") + "/cabinet/players/" + str(uid)
    await db.games.update_one({}, {"$set": {"inline_messages": [{"inline_message_id": "A"}]}})
    await db.users.update_one({"_id": uid}, {"$set": {
        "display_name": "Артём & Дима", "telegram_username": "secret", "bio": "Private bio",
        "player_profile.primary_position": "GK", "avatar_url": "/private-photo", "city": "Private city",
    }})
    game = await db.games.find_one({})
    syncs = []
    monkeypatch.setattr("app.api.sync.trigger_sync", syncs.append)

    async def article():
        return (await cards._build_inline_game_article(db, game)).input_message_content.message_text

    async def save(mode):
        login(5)
        result = await c.put("/football/me", json={"age_group": "25–34", "inline_visibility": mode})
        assert result.is_success, result.text
        assert (await c.get("/football/me")).json()["settings"]["inline_visibility"] == mode
        login(6)

    login(5)
    assert (await c.get("/football/me")).json()["settings"]["inline_visibility"] == "hidden"
    for age in (None, "<18"):
        assert (await c.put("/football/me", json={"age_group": age, "inline_visibility": "profile"})).status_code == 422
    anonymous = await article()
    assert "1. Игрок" in anonymous and "Player" not in anonymous and "Артём" not in anonymous
    assert str(uid) not in anonymous and "secret" not in anonymous
    await save("name")
    named = await article()
    assert "Артём &amp; Дима" in named and str(uid) not in named and "secret" not in named
    assert (await c.get(profile)).status_code == 403
    await save("profile")
    linked = await article()
    assert f'<a href="{link}">Артём &amp; Дима</a>' in linked and "secret" not in linked
    limited = await c.get(profile)
    assert limited.json()["limited"] and limited.json()["player_profile"]["primary_position"] == "GK"
    assert "Private" not in limited.text and "private-photo" not in limited.text and "football" not in limited.text
    assert (await c.get("/football/" + str(uid))).status_code == 403
    await db.users.update_one({"_id": uid}, {"$set": {"community_blocks": [users[6]["_id"]]}})
    assert (await c.get(profile)).status_code == 403
    await db.users.update_one({"_id": uid}, {"$unset": {"community_blocks": ""}})
    await db.users.update_one({"_id": users[6]["_id"]}, {"$set": {"community_blocks": [uid]}})
    assert (await c.get(profile)).status_code == 403
    await db.users.update_one({"_id": users[6]["_id"]}, {"$unset": {"community_blocks": ""}})
    await save("hidden")
    assert syncs == [gid, gid, gid]
    assert (await c.get(profile)).status_code == 403
    bot = AsyncMock()
    await cards.deliver_game_message(bot, db, game)
    assert bot.edit_message_text.await_args.kwargs["text"] == anonymous
    assert "Player 5" in (await cards.render_game_card_payload(db, game))[2]

    await save("name")
    await db.participants.update_one({"user_id": uid}, {"$set": {"status": "reserve"}})
    login(5)
    assert (await c.patch("/users/me/profile", json={"display_name": "Новое имя"})).is_success
    assert syncs[-2:] == [gid, gid] and len(syncs) == 5
    reserve = (await article()).split("<b>Резерв</b>")[-1]
    assert reserve == "\n1. Новое имя"
    await db.users.update_one({"_id": uid}, {"$set": {"display_name": "@secret"}})
    assert (await article()).endswith("1. Игрок")


@pytest.mark.asyncio
async def test_gathering_inline_cards_share_roster_and_confirmation(group):
    from aiogram.types import User
    from app.bot import cards, dialogs
    from app.bot.admin import admin_callback
    from app.bot.roster import game_callback
    from app.repositories.games import GameRepository

    db, c, _, users, login, _ = group
    login(0)
    owner = User(id=81000, first_name="Артём", is_bot=False)
    await db.users.update_one({"_id": users[0]["_id"]}, {"$set": {
        "telegram_id": owner.id, "bot_started": True, "notify_dm_games": True,
    }})
    game = (await c.post("/games", json=dict(kind="training", start_at=stamp(2), city="Киев",
        status="gathering", max_players=2, target_players=2, location_pending=True, hourly_rate=0))).json()
    gid = game["id"]
    repo = GameRepository(db)
    query = SimpleNamespace(query="game_" + gid, from_user=owner, answer=AsyncMock())
    await cards.handle_inline_query(query)
    article, = query.answer.await_args.args[0]
    assert "Ждём подтверждения организатора" in article.input_message_content.message_text
    assert "Состав · 0 из 2" in article.input_message_content.message_text
    assert [[b.text for b in row] for row in article.reply_markup.inline_keyboard] == [["✅ Буду", "❌ Не буду"]]
    join = article.reply_markup.inline_keyboard[0][0].callback_data
    bot = AsyncMock()
    bot.send_message.side_effect = [SimpleNamespace(message_id=i) for i in range(51, 58)]
    for group_id, player in [("A", 1), ("B", 1), ("B", 2)]:
        cb = SimpleNamespace(data=join, message=None, inline_message_id=group_id, bot=bot, answer=AsyncMock(),
                             from_user=User(id=81000 + player, first_name=f"Имя{player}", is_bot=False))
        await game_callback(cb, AsyncMock())
    places = await ParticipantRepository(db).list_by_game(gid)
    assert len(places) == 2 and all(p["status"] == "confirmed" for p in places)
    bot.send_message.assert_not_awaited()
    bot.delete_message.assert_not_awaited()
    edits = {entry.kwargs["inline_message_id"]: entry.kwargs["text"] for entry in bot.edit_message_text.await_args_list}
    assert set(edits) == {"A", "B"}
    assert all("Состав · 2 из 2" in text and "Имя" not in text for text in edits.values())
    menu = dialogs.admin_markup(await repo.get(gid), True)
    confirm = next(b for row in menu.inline_keyboard for b in row if b.text.endswith("Подтвердить тренировку"))
    cb = SimpleNamespace(data=confirm.callback_data, message=None, inline_message_id=None, bot=bot,
                         answer=AsyncMock(), from_user=owner)
    bot.edit_message_text.reset_mock()
    await admin_callback(cb, AsyncMock())
    assert (await repo.get(gid))["status"] == "registration_open"
    assert bot.edit_message_text.await_count == 2
    for edit in bot.edit_message_text.await_args_list:
        assert "Тренировка подтверждена" in edit.kwargs["text"] and "Имя" not in edit.kwargs["text"]


@pytest.mark.asyncio
@pytest.mark.parametrize("photo", [True, False], ids=["photo", "text"])
async def test_group_call_replies_follow_the_reposted_game_card(group, monkeypatch, photo):
    from aiogram.types import User
    from app.bot.roster import game_callback

    db, client, _, _, login, cid = group
    login(0)
    game = (await client.post("/games", json=dict(
        title="Вечерняя игра", start_at=stamp(4), status="gathering", club_id=cid, hourly_rate=0,
    ))).json()
    gid = game["id"]
    path = f"/admin/games/{gid}/publish"
    bot = AsyncMock()
    messages = iter(range(11, 25))
    bot.send_message.side_effect = lambda **kwargs: SimpleNamespace(message_id=next(messages))
    bot.send_photo.side_effect = lambda **kwargs: SimpleNamespace(message_id=next(messages), photo=True)
    if not photo:
        monkeypatch.setattr("app.services.game_photo.group_photo", AsyncMock(return_value=None))
    publish = bot.send_photo if photo else bot.send_message
    monkeypatch.setattr("app.api.routers.admin.get_bot", lambda: bot)
    monkeypatch.setattr("app.api.routers.admin.verify_user_can_publish_to_chat", AsyncMock(return_value=True))
    broadcasts = []
    monkeypatch.setattr("app.api.routers.admin.trigger_dm_broadcast", broadcasts.append)
    assert (await client.post(path, json={"chat_ids": [-101, -102]})).is_success
    assert broadcasts == [gid]
    assert "recruitment" not in await db.games.find_one({"_id": ObjectId(gid)})
    assert publish.await_count == 2
    for publication in publish.await_args_list:
        markup = publication.kwargs["reply_markup"]
        assert [[b.text for b in row] for row in markup.inline_keyboard] == [["✅ Буду", "❌ Не буду"]]
        if photo:
            assert publication.kwargs["photo"].data
            lines = publication.kwargs["caption"].splitlines()
            assert lines[:3] == ["Пока никто не записался", "", "Ждём подтверждения организатора"]
            assert len(lines) == 4 and lines[3].startswith("Запись друзей с ")
        else:
            assert "Состав · 0 из" in publication.kwargs["text"] and "Резерв" not in publication.kwargs["text"]
    join = publish.await_args_list[0].kwargs["reply_markup"].inline_keyboard[0][0].callback_data
    cb = SimpleNamespace(data=join, message=None, inline_message_id=None, bot=bot, answer=AsyncMock(),
                         from_user=User(id=85001, first_name="Дима", is_bot=False))
    await game_callback(cb, AsyncMock())
    replies = [entry.kwargs for entry in bot.send_message.await_args_list if "reply_parameters" in entry.kwargs]
    assert {(r["chat_id"], r["reply_parameters"].message_id) for r in replies} == {(-101, 11), (-102, 12)}
    assert all(r["text"] == "✅ <b>Дима</b> записался" for r in replies)
    assert (await client.post(path, json={"chat_ids": [-101]})).is_success
    assert broadcasts == [gid]
    assert publish.await_args.kwargs["chat_id"] == -101
    deleted = {(e.kwargs["chat_id"], e.kwargs["message_id"]) for e in bot.delete_message.await_args_list}
    assert (-101, 11) in deleted and len(deleted) == 2
    cb.data = f"game:{gid}:decline"
    await game_callback(cb, AsyncMock())
    replies = [entry.kwargs for entry in bot.send_message.await_args_list[-2:]]
    assert {(r["chat_id"], r["reply_parameters"].message_id) for r in replies} == {(-101, 15), (-102, 12)}
    assert all("Дима" in r["text"] and "не сможет" in r["text"] for r in replies)
    assert bot.delete_message.await_count == 3
