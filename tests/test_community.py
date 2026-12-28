import asyncio
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock

import pytest
import pytest_asyncio
import test_live_api
from bson import ObjectId

from app.api.dependencies import get_current_user
from app.api.routers.calls import Call
from app.api.routers.community import terms
from app.main import app
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.participants import ParticipantRepository
from app.services.community import Audience, overlaps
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
async def test_publish_call_for_private_game_and_open_on_field(group, monkeypatch):
    db, client, path, _, login, cid = group
    await db.games.update_one({}, {"$set": {"is_public": False}})
    game = (await client.get(BASE + "/me")).json()["games"][0]
    assert game["id"] == path.split("/")[-1] and game["club"] == cid and not game["public"]
    body = example(
        game=game["id"],
        club=cid,
        start=game["start"],
        end=game["start"] + game["duration"] * 60000,
        expires=game["start"] - 30 * 60000,
        position="GK",
        level="amateur",
        price=100,
        payer="organizer",
    )
    url = BASE + "/calls"
    assert (await client.post(url, json={**body, "club": None})).status_code == 403
    assert (await client.post(url, json={**body, "expires": game["start"] + 60000})).status_code == 422
    response = await client.post(url, json=body)
    assert response.is_success, response.text
    assert (await client.post(url, json=body)).status_code == 429
    # After the posting cooldown, the duplicate check still prevents a second call.
    later = datetime.now(UTC) + timedelta(seconds=61)
    monkeypatch.setattr("app.services.community.now", lambda: later)
    assert (await client.post(url, json=body)).status_code == 409
    field = url + "?field=true&focus=" + response.json()["id"]
    row = (await client.get(field)).json()[0]
    assert row["mine"] and row["linked"] and row["game_id"] == game["id"] and row["club_id"] == cid
    for key in ("description", "position", "level", "start", "end", "expires", "price", "payer"):
        assert row[key] == body[key]
    login(5)
    assert (await client.get(field)).status_code == 404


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
async def test_call_settings_and_joined_alias_stay_private(group):
    db, c, _, users, login, _ = group
    created = await c.post(BASE + "/calls", json=example(places=2))
    key = created.json()["id"]
    action = BASE + "/calls/" + key + "/action/"
    me = BASE + "/me"
    mine = BASE + "/calls?mine=true"
    target = users[16]["_id"]
    await db.users.update_one({"_id": target}, {"$set": {
        "community": {**CARD, "alias": "Капитан", "scope": "hidden", "invites": False},
        "football.formats": [5], "avatar_url": "private-photo",
    }})
    for i in (16, 1):
        login(i)
        assert (await c.post(action + "reply", json={})).is_success
    login(0)
    for reply in (await c.get(mine)).json()[0]["replies"]:
        assert (await c.post(action + "accept", json={"key": reply["key"]})).is_success
    res = await c.post(BASE + "/calls/" + key + "/game", json={
        "title": "Игра", "capacity": 10, "hourly_rate": 600, "field": "Манеж",
    })
    path = "/games/" + res.json()["game"]
    login(1)
    assert (await c.get(mine)).json()[0]["join_blocker"] == "club"
    assert (await c.patch(me, json={"age_group": "25–34"})).status_code == 409
    assert (await c.post(action + "join", json={})).status_code == 403
    login(16)
    assert (await c.get(me)).json()["age_missing"]
    assert (await c.get(mine)).json()[0]["join_blocker"] == "age"
    assert (await c.patch(me, json={"age_group": "18"})).status_code == 422
    assert (await c.patch(me, json={"age_group": "25–34", "invites": True})).status_code == 422
    assert (await c.patch(me, json={"age_group": "25–34"})).is_success
    assert (await c.get(mine)).json()[0]["join_blocker"] == "invites"
    assert (await c.post(action + "join", json={})).status_code == 403
    assert (await c.patch(me, json={"invites": "true"})).status_code == 422
    assert (await c.patch(me, json={"invites": True})).is_success
    profile = (await c.get(me)).json()
    assert profile["wide"] and profile["card"]["scope"] == "hidden"
    assert (await c.get("/football/me")).json()["settings"]["formats"] == [5]
    row = (await c.get(mine)).json()[0]
    assert "join_blocker" not in row
    assert (await c.post(action + "join", json={"version": row["offer"]["version"]})).is_success
    login(0)
    game = await db.games.find_one({"_id": ObjectId(res.json()["game"])})
    await ParticipantRepository(db).join_player(game, users[5], keep_active=True)
    detail = (await c.get(path)).json()
    entry = detail["participants"][0]
    assert entry["display_name"] == "Капитан" and entry["is_masked"]
    assert not entry["user_id"] and not entry["avatar_url"] and not entry["primary_position"]
    assert str(target) not in str(entry) and "Player 16" not in str(entry)
    assert "join_blocker" not in (await c.get(mine)).json()[0]
    session = await c.post(path + "/live", json={
        "command_id": "check_names", "expected_roster_key": detail["live_summary"]["roster_key"],
    })
    assert session.is_success, session.text
    live = session.json()["snapshot"]
    assert live["people"][0]["display_name"] == "Капитан"
    assert live["people"][0]["is_masked"] and "private-photo" not in str(live)
    assert live["people"][1]["display_name"] == "Игрок 2"  # Joined outside the call.
    login(5)
    spectator = (await c.get(path + "/live")).json()
    assert spectator["people"][0]["display_name"] == "Игрок 1"
    assert "Капитан" not in str(spectator) and "private-photo" not in str(spectator)
    login(0)
    await db.users.update_one({"_id": target}, {"$set": {"community_blocks": [users[0]["_id"]]}})
    blocked = (await c.get(path + "/live")).json()
    assert blocked["view_revision"] != live["view_revision"]
    assert blocked["people"][0]["display_name"] == "Игрок 1"
    await db.users.update_one({"_id": target}, {"$set": {"community_blocks": [], "football.age_group": "<18"}})
    assert (await c.get(path)).json()["participants"][0]["display_name"] == "Игрок 1"


@pytest.mark.asyncio
async def test_field_keeper_uses_visible_players_not_the_vacancy(group):
    db, client, _, users, login, club = group
    users[0]["player_profile"] = {"primary_position": "GK"}
    await db.users.update_one({"_id": users[0]["_id"]}, {"$set": {"community.position": "DEF"}})
    call = (await client.post(BASE + "/calls", json=example(club=club, position="GK"))).json()
    field = BASE + "/calls?field=true&focus=" + call["id"]
    path = BASE + "/calls/" + call["id"] + "/action/"
    assert (await client.get(field)).json()[0]["keeper"]
    login(1)
    assert not (await client.get(field)).json()[0].get("keeper")
    assert (await client.post(path + "reply", json={})).is_success
    login(0)
    reply = (await client.get(field)).json()[0]["replies"][0]
    assert (await client.post(path + "accept", json={"key": reply["key"]})).is_success
    assert (await client.get(field)).json()[0]["replies"][0]["keeper"]
    await db.users.update_one({"_id": users[1]["_id"]}, {"$set": {"community.scope": "hidden"}})
    assert not (await client.get(field)).json()[0]["replies"][0].get("keeper")
    login(1)
    member = (await client.get(field)).json()[0]
    assert member["my_keeper"] and "replies" not in member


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
async def test_city_pages_mix_legacy_and_indexed_calls_after_visibility_checks(group, monkeypatch):
    db, client, _, users, login, _ = group
    url = BASE + "/calls"
    created = (await client.post(url, json=example(city="  КиЕв  ", price=100))).json()["id"]
    original = await db.calls.find_one({"_id": ObjectId(created)})
    assert original.pop("city_key") == "киев"
    original.pop("_id")
    rows = [
        {**original, "_id": ObjectId(), "price": 0, **({"city_key": "киев"} if i % 2 else {})}
        for i in range(36)
    ]
    await db.calls.insert_many([
        *rows,
        *[{**original, "owner": users[1]["_id"]} for _ in range(33)],
        {**original, "owner": users[6]["_id"], "city": "Одесса"},
        {**original, "owner": users[6]["_id"], "city": "Одесса", "city_key": "одесса"},
    ])
    login(5)
    loaded = set()
    load = Audience.load

    async def track(self, ids):
        loaded.update(ids)
        await load(self, ids)

    monkeypatch.setattr(Audience, "load", track)
    expected = [str(row["_id"]) for row in reversed(rows)] + [created]
    first = (await client.get(url, params={"city": " КИЕВ "})).json()
    second = (await client.get(url, params={"city": "киев", "offset": 30})).json()
    assert [r["id"] for r in first] == expected[:31]
    assert [r["id"] for r in second] == expected[30:]
    assert all("city_key" not in row for row in first + second)
    assert users[6]["_id"] not in loaded
    params = {"field": True, "focus": created, "city": "Одесса", "budget": 0, "offset": 6}
    assert [r["id"] for r in (await client.get(url, params=params)).json()] == expected[6:13]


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
    _, c, _, users, login, cid = group
    call = (await c.post(BASE + "/calls", json=example(club=cid, places=3))).json()["id"]
    params = {"city": "Киев", "calls": [call]}
    assert (await c.post(CHAT, json={"city": "Киев", "text": "На поле"})).is_success
    login(4)
    path = BASE + "/calls/" + call + "/action/"
    assert (await c.post(path + "reply", json={})).is_success
    assert (await c.post(CHAT, json={"city": "Киев", "reaction": "❤️"})).is_success
    login(0)
    key = (await c.get(BASE + "/calls?mine=true")).json()[0]["replies"][0]["key"]
    assert (await c.post(path + "accept", json={"key": key})).is_success
    items = (await c.get(CHAT, params=params)).json()["items"]
    assert [m["anchors"] for m in items] == [[call], [call + "-" + key]]
    login(1)
    team = await c.get(CHAT, params=params)
    assert team.json()["items"][0]["anchors"] == [call] and key not in team.text
    login(5)
    outside = await c.get(CHAT, params=params)
    assert len(outside.json()["items"]) == 2 and call not in outside.text and key not in outside.text
    assert str(users[4]["_id"]) not in outside.text
    assert (await c.get(CHAT, params={**params, "calls": [call] * 7})).status_code == 422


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
    assert report["message"] and report["snapshot"]["message"] == "Спам" and not report["call"]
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
    url = BASE + "/calls"
    for invalid in [hidden, other, str(ObjectId())]:
        res = await client.post(url, json=example(pitch={**pitch, "space": invalid}))
        assert res.status_code == 404
    assert (await client.post(url, json=example(pitch=pitch, city="Львов"))).status_code == 422
    assert (await client.post(url, json=example(pitch={**pitch, "lat": 48}))).status_code == 422
    await db.venues.update_one({}, {"$set": {CALENDAR.channel + ".published": False}})
    assert (await client.post(url, json=example(pitch=pitch))).status_code == 404
    await db.venues.update_one({}, {"$set": {CALENDAR.channel + ".published": True}})
    created = await client.post(url, json=example(pitch=pitch))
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
    game = (await c.post("/games", json=dict(
        kind="practice", start_at=stamp(4), city="Киев", max_players=2, hourly_rate=200,
        duration_minutes=60, is_public=True,
    ))).json()
    path = "/games/" + game["id"]
    calls = BASE + "/calls"
    url = calls + "/recruit/" + game["id"]
    payload = {"position": "GK", "description": "Нужен вратарь", "area": "Центр"}
    assert (await c.post(url, json={"description": "https://example.org"})).status_code == 422
    key = (await c.post(url, json=payload)).json()["id"]
    assert (await c.post(url, json=payload)).json()["id"] == key
    assert await db.calls.count_documents({"game": ObjectId(game["id"])}) == 1
    login(5)
    assert (await c.post(url, json={})).status_code == 409
    field = calls + "?field=true&city=Киев"
    row, = (await c.get(field)).json()
    assert row["game_id"] == game["id"] and row["kind"] == "practice"
    assert row["left"] == 2 and row["price"] == 100 and row["position"] == "GK"
    assert (await c.post(calls + "/" + key + "/action/reply", json={})).status_code == 409
    assert (await c.post(path + "/join", params={"version": game["join_version"]})).status_code == 200
    row, = (await c.get(field)).json()
    assert row["playing"] and row["left"] == 1 and not row.get("replies")
    assert (await db.calls.find_one({"_id": ObjectId(key)}))["responses"] == {}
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
    assert (await c.get(field)).json() == []
    login(5)
    assert (await c.get(field)).json()[0]["state"] == "filled"
    assert (await c.post(path + "/leave")).status_code == 200
    assert (await c.get(field)).json()[0]["left"] == 1
    login(0)
    assert (await c.patch("/admin" + path, json={"is_public": False})).status_code == 200
    login(4)
    assert (await c.get(field)).json() == []
    assert (await c.get(field + "&focus=" + key)).status_code == 404


@pytest.mark.asyncio
async def test_recruitment_cannot_open_private_games_or_leak_club_posts(group):
    db, c, path, users, login, cid = group
    login(0)
    url = BASE + "/calls/recruit/" + path.split("/")[-1]
    await db.games.update_one({}, {"$set": {"city": "Киев", "is_public": False, "club_id": None}})
    assert (await c.post(url, json={})).status_code == 409
    await db.games.update_one({}, {"$set": {"club_id": ObjectId(cid), "max_players": 20}})
    key = (await c.post(url, json={})).json()["id"]
    field = BASE + "/calls?field=true&focus=" + key
    login(5)
    assert (await c.get(field)).status_code == 404
    login(1)
    row, = (await c.get(field)).json()
    assert row["club"] == "Факел" and row["left"] == 5 and row["playing"]
    login(0)
    assert (await c.post(BASE + "/calls/" + key + "/action/cancel", json={})).status_code == 200
    assert (await db.games.find_one({}))["status"] == "registration_open"
    assert await db.participants.count_documents({"status": "confirmed"}) == 15


@pytest.mark.asyncio
async def test_search_accepts_public_game_suggestions_without_booking(group):
    db, c, path, users, login, _ = group
    login(5)
    url = BASE + "/calls"
    key = (await c.post(url, json=example(intent="play", searching=True))).json()["id"]
    base = url + "/" + key
    assert (await c.post(base + "/game", json=dict(title="Игра", capacity=10, hourly_rate=0, field="Парк"))).status_code == 409
    login(0)
    reply = base + "/action/reply"
    assert (await c.post(reply, json={})).status_code == 422
    assert (await c.post(reply, json={"suggestion": path.split("/")[-1]})).status_code == 200
    login(5)
    row, = (await c.get(url + "?mine=true")).json()
    offer, = row["replies"]
    assert offer["game"] == path.split("/")[-1]
    assert (await c.post(base + "/action/accept", json={"key": offer["key"]})).status_code == 409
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
