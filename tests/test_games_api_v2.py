from datetime import datetime, timedelta, timezone
from types import SimpleNamespace
from unittest.mock import patch

import pytest
from bson import ObjectId
from fastapi.testclient import TestClient
from pymongo import ReturnDocument
from pymongo.errors import DuplicateKeyError

from app.api.auth import create_access_token
from app.config.settings import Settings, get_settings
from app.main import app


BOT_TOKEN = "123456789:ABCdefGHIjklMNOpqrSTUvwxYZ"
JWT_SECRET = "test-jwt-secret-key-at-least-32-chars-long"


def _deep_copy(obj):
    if isinstance(obj, dict):
        return {k: _deep_copy(v) for k, v in obj.items()}
    if isinstance(obj, list):
        return [_deep_copy(v) for v in obj]
    return obj


def _get_field_values(doc: dict, dotted_key: str):
    parts = dotted_key.split(".")
    if len(parts) == 2 and parts[1].isdigit() and isinstance(doc.get(parts[0]), list):
        index = int(parts[1])
        return doc[parts[0]][index:index + 1]
    current = [doc]
    for part in parts:
        nxt = []
        for item in current:
            if isinstance(item, dict) and part in item:
                val = item[part]
                if isinstance(val, list):
                    nxt.extend(val)
                else:
                    nxt.append(val)
            elif isinstance(item, list):
                for sub in item:
                    if isinstance(sub, dict) and part in sub:
                        val = sub[part]
                        if isinstance(val, list):
                            nxt.extend(val)
                        else:
                            nxt.append(val)
        current = nxt
    return current


class InMemoryCollection:
    """Async MongoDB collection double supporting filters, sorting, bulk_write, and updates."""

    def __init__(self, unique_fields: tuple[str | tuple[str, ...], ...] = (), db_ref=None):
        self.docs: list[dict] = []
        self.unique_fields = unique_fields
        self._db_ref = db_ref

    def _match_value(self, doc_val, cond, exists: bool) -> bool:
        if isinstance(cond, dict):
            for op, expected in cond.items():
                if op == "$exists":
                    if exists != bool(expected):
                        return False
                elif op == "$eq":
                    if isinstance(doc_val, list):
                        if expected not in doc_val and doc_val != expected:
                            return False
                    elif doc_val != expected:
                        return False
                elif op == "$ne":
                    if isinstance(doc_val, list):
                        if expected in doc_val:
                            return False
                    elif doc_val == expected:
                        return False
                elif op == "$in":
                    if isinstance(doc_val, list):
                        if not any(item in expected for item in doc_val):
                            return False
                    elif doc_val not in expected:
                        return False
                elif op == "$nin":
                    if isinstance(doc_val, list):
                        if any(item in expected for item in doc_val):
                            return False
                    elif doc_val in expected:
                        return False
                elif op == "$lte":
                    if doc_val is None or not (doc_val <= expected):
                        return False
                elif op == "$gt":
                    if doc_val is None or not (doc_val > expected):
                        return False
                else:
                    raise NotImplementedError(f"Unsupported operator: {op}")
            return True

        if isinstance(doc_val, list):
            return cond in doc_val or doc_val == cond
        return doc_val == cond

    def _matches(self, doc: dict, flt: dict) -> bool:
        for key, val in flt.items():
            if key == "$and":
                if not all(self._matches(doc, sub) for sub in val):
                    return False
                continue
            if key == "$or":
                if not any(self._matches(doc, sub) for sub in val):
                    return False
                continue

            if "." in key:
                vals = _get_field_values(doc, key)
                if not self._match_value(vals, val, bool(vals)):
                    return False
            else:
                exists = key in doc
                doc_val = doc.get(key)
                if not self._match_value(doc_val, val, exists):
                    return False
        return True

    def _check_unique(self, candidate: dict, exclude_id: ObjectId | None = None) -> None:
        for spec in self.unique_fields:
            fields = (spec,) if isinstance(spec, str) else spec
            vals = tuple(candidate.get(f) for f in fields)
            if any(v is None for v in vals):
                continue
            for existing in self.docs:
                if exclude_id is not None and existing.get("_id") == exclude_id:
                    continue
                if tuple(existing.get(f) for f in fields) == vals:
                    raise DuplicateKeyError(f"E11000 duplicate key on {fields}: {vals!r}")

    def _apply_update(self, target: dict, update: dict, is_insert: bool = False) -> None:
        if is_insert:
            for k, v in update.get("$setOnInsert", {}).items():
                target[k] = _deep_copy(v)
        for k, v in update.get("$set", {}).items():
            target[k] = _deep_copy(v)
        for k in update.get("$unset", {}):
            target.pop(k, None)
        for k, inc in update.get("$inc", {}).items():
            target[k] = (target.get(k) or 0) + inc
        for k, item in update.get("$addToSet", {}).items():
            arr = target.setdefault(k, [])
            if item not in arr:
                arr.append(_deep_copy(item))
        for k, item in update.get("$push", {}).items():
            arr = target.setdefault(k, [])
            arr.append(_deep_copy(item))
        for k, cond in update.get("$pull", {}).items():
            arr = target.get(k)
            if isinstance(arr, list):
                if isinstance(cond, dict):
                    target[k] = [
                        el
                        for el in arr
                        if not (isinstance(el, dict) and self._matches(el, cond))
                    ]
                else:
                    target[k] = [el for el in arr if el != cond]

    def _sort_items(self, items: list[dict], sort_spec) -> list[dict]:
        if not sort_spec:
            return items
        if isinstance(sort_spec, tuple):
            specs = [sort_spec]
        else:
            specs = list(sort_spec)
        result = list(items)
        for field, direction in reversed(specs):
            result.sort(
                key=lambda d: (d.get(field) is None, d.get(field)),
                reverse=(direction < 0),
            )
        return result

    async def insert_one(self, doc: dict):
        stored = _deep_copy(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._check_unique(stored)
        self.docs.append(stored)
        doc["_id"] = stored["_id"]
        return SimpleNamespace(inserted_id=stored["_id"])

    async def find_one(self, flt: dict, sort=None, projection=None):
        matched = [doc for doc in self.docs if self._matches(doc, flt)]
        if not matched:
            return None
        if sort:
            matched = self._sort_items(matched, sort)
        return _deep_copy(matched[0])

    def find(self, flt: dict, projection=None):
        matched = [_deep_copy(doc) for doc in self.docs if self._matches(doc, flt)]
        collection = self

        class _Cursor:
            def __init__(self, items):
                self._items = items
                self._idx = 0

            def sort(self, key_or_list, direction=1):
                if isinstance(key_or_list, str):
                    spec = [(key_or_list, direction)]
                else:
                    spec = list(key_or_list)
                self._items = collection._sort_items(self._items, spec)
                return self

            def skip(self, n: int):
                self._items = self._items[n:]
                return self

            def limit(self, n: int):
                self._items = self._items[:n]
                return self

            def __aiter__(self):
                self._idx = 0
                return self

            async def __anext__(self):
                if self._idx >= len(self._items):
                    raise StopAsyncIteration
                item = self._items[self._idx]
                self._idx += 1
                return item

        return _Cursor(matched)

    async def count_documents(self, flt: dict) -> int:
        return sum(1 for doc in self.docs if self._matches(doc, flt))

    async def update_one(self, flt: dict, update: dict, upsert: bool = False):
        target = None
        for doc in self.docs:
            if self._matches(doc, flt):
                target = doc
                break
        if target is None:
            if not upsert:
                return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=None)
            new_doc = {"_id": ObjectId()}
            for k, v in flt.items():
                if not isinstance(v, dict) and "." not in k:
                    new_doc[k] = _deep_copy(v)
            self._apply_update(new_doc, update, is_insert=True)
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=new_doc["_id"])

        candidate = _deep_copy(target)
        self._apply_update(candidate, update, is_insert=False)
        self._check_unique(candidate, exclude_id=target["_id"])
        self._apply_update(target, update, is_insert=False)
        return SimpleNamespace(matched_count=1, modified_count=1, upserted_id=None)

    async def find_one_and_update(
        self,
        flt: dict,
        update: dict,
        upsert: bool = False,
        return_document=ReturnDocument.BEFORE,
    ):
        target = None
        for doc in self.docs:
            if self._matches(doc, flt):
                target = doc
                break
        if target is None:
            if not upsert:
                return None
            new_doc = {"_id": ObjectId()}
            for k, v in flt.items():
                if not isinstance(v, dict) and "." not in k:
                    new_doc[k] = _deep_copy(v)
            self._apply_update(new_doc, update, is_insert=True)
            self._check_unique(new_doc)
            self.docs.append(new_doc)
            return _deep_copy(new_doc) if return_document == ReturnDocument.AFTER else None

        before = _deep_copy(target)
        candidate = _deep_copy(target)
        self._apply_update(candidate, update, is_insert=False)
        self._check_unique(candidate, exclude_id=target["_id"])
        self._apply_update(target, update, is_insert=False)
        return _deep_copy(target) if return_document == ReturnDocument.AFTER else before

    async def bulk_write(self, operations, *, ordered=True):
        modified = 0
        for op in operations:
            res = await self.update_one(op._filter, op._doc, upsert=bool(getattr(op, "_upsert", False)))
            modified += res.modified_count
        return SimpleNamespace(modified_count=modified)

    async def aggregate(self, pipeline: list[dict]):
        items = [_deep_copy(doc) for doc in self.docs]
        for stage in pipeline:
            if "$match" in stage:
                flt = stage["$match"]
                items = [d for d in items if self._matches(d, flt)]
            elif "$lookup" in stage:
                spec = stage["$lookup"]
                other_col = getattr(self._db_ref, spec["from"])
                local_field = spec["localField"]
                foreign_field = spec["foreignField"]
                as_field = spec["as"]
                for d in items:
                    lval = d.get(local_field)
                    d[as_field] = [
                        _deep_copy(o) for o in other_col.docs if o.get(foreign_field) == lval
                    ]
            elif "$unwind" in stage:
                field = stage["$unwind"].lstrip("$")
                unwound = []
                for d in items:
                    vals = d.get(field)
                    if isinstance(vals, list):
                        for v in vals:
                            copy_d = _deep_copy(d)
                            copy_d[field] = v
                            unwound.append(copy_d)
                items = unwound
            elif "$sort" in stage:
                sort_spec = list(stage["$sort"].items())
                for field, direction in reversed(sort_spec):
                    items.sort(
                        key=lambda d: (
                            _get_field_values(d, field)[0] if _get_field_values(d, field) else None
                        ),
                        reverse=(direction < 0),
                    )

        class _AggCursor:
            def __init__(self, rows):
                self._rows = rows
                self._idx = 0

            def __aiter__(self):
                self._idx = 0
                return self

            async def __anext__(self):
                if self._idx >= len(self._rows):
                    raise StopAsyncIteration
                row = self._rows[self._idx]
                self._idx += 1
                return row

        return _AggCursor(items)


def make_fake_db():
    db = SimpleNamespace()
    db.users = InMemoryCollection(unique_fields=("email", "google_id", "telegram_id"), db_ref=db)
    db.clubs = InMemoryCollection(unique_fields=("slug",), db_ref=db)
    db.club_memberships = InMemoryCollection(unique_fields=(("club_id", "user_id"),), db_ref=db)
    db.club_invites = InMemoryCollection(unique_fields=("token",), db_ref=db)
    db.chats = InMemoryCollection(unique_fields=("chat_id",), db_ref=db)
    db.games = InMemoryCollection(db_ref=db)
    db.participants = InMemoryCollection(db_ref=db)
    db.payments = InMemoryCollection(unique_fields=(("game_id", "participant_id"),), db_ref=db)
    db.settings = InMemoryCollection(db_ref=db)
    return db


def make_test_settings(**overrides) -> Settings:
    defaults = {
        "bot_token": BOT_TOKEN,
        "bot_username": "mini_football_robot",
        "webapp_url": "https://football.idev.wtf",
        "jwt_secret": JWT_SECRET,
        "admin_telegram_ids": "999000",
        "allow_insecure_defaults": True,
    }
    defaults.update(overrides)
    return Settings(**defaults)


def seed_user(
    db,
    *,
    display_name: str,
    email: str | None = None,
    email_verified: bool = True,
    password_hash: str | None = "hashed-secret-pw",
    google_id: str | None = None,
    telegram_id: int | None = None,
    telegram_username: str | None = None,
    is_super_admin: bool = False,
    primary_position: str | None = None,
    secondary_positions: list[str] | None = None,
    avatar_url: str | None = None,
) -> dict:
    now = datetime.now(timezone.utc)
    oid = ObjectId()
    parts = display_name.split(None, 1)
    doc = {
        "_id": oid,
        "display_name": display_name,
        "first_name": parts[0],
        "last_name": parts[1] if len(parts) > 1 else None,
        "email": email,
        "email_verified": email_verified,
        "password_hash": password_hash,
        "google_id": google_id,
        "telegram_id": telegram_id,
        "telegram_username": telegram_username,
        "bot_started": telegram_id is not None,
        "notify_dm_games": True,
        "avatar_url": avatar_url,
        "city": "Kyiv",
        "bio": None,
        "player_profile": {
            "primary_position": primary_position,
            "secondary_positions": list(secondary_positions or []),
            "preferred_foot": "right",
        },
        "coach_profile": {
            "specialization": None,
            "experience_years": None,
            "bio": None,
        },
        "is_super_admin": is_super_admin,
        "default_payment_details": {"card_number": "", "recipient": ""},
        "default_location": None,
        "is_active": True,
        "created_at": now,
        "updated_at": now,
    }
    db.users.docs.append(doc)
    return doc


def auth_headers_for(user_doc: dict) -> dict[str, str]:
    token = create_access_token(
        user_doc["_id"],
        bool(user_doc.get("is_super_admin")),
        JWT_SECRET,
    )
    return {"Authorization": f"Bearer {token}"}


def seed_club(db, *, name: str, slug: str, created_by: ObjectId, is_active: bool = True, **overrides) -> dict:
    now = datetime.now(timezone.utc)
    doc = {
        "_id": ObjectId(),
        "name": name,
        "slug": slug,
        "description": f"{name} FC",
        "city": "Kyiv",
        "logo_url": None,
        "visibility": "public",
        "created_by": created_by,
        "default_location": {
            "title": "Arena 1",
            "address": "Main St 1",
            "latitude": 50.45,
            "longitude": 30.52,
        },
        "default_hourly_rate": 800,
        "default_duration_minutes": 120,
        "default_max_players": 12,
        "rating_metrics": None,
        "is_active": is_active,
        "created_at": now,
        "updated_at": now,
    }
    doc.update(overrides)
    db.clubs.docs.append(doc)
    return doc


def seed_membership(db, club_id: ObjectId, user_id: ObjectId, roles: list[str], status: str = "active") -> dict:
    now = datetime.now(timezone.utc)
    doc = {
        "_id": ObjectId(),
        "club_id": club_id,
        "user_id": user_id,
        "roles": list(roles),
        "status": status,
        "joined_via": "manual",
        "invited_by": None,
        "approved_by": None,
        "created_at": now,
        "updated_at": now,
    }
    db.club_memberships.docs.append(doc)
    return doc


@pytest.fixture
def api_env():
    fake_db = make_fake_db()
    test_settings = make_test_settings()
    dm_broadcasts: list[str] = []

    app.dependency_overrides[get_settings] = lambda: test_settings
    with (
        patch("app.db.mongo.get_db", return_value=fake_db),
        patch("app.api.dependencies.get_db", return_value=fake_db),
        patch("app.api.routers.games.get_db", return_value=fake_db),
        patch("app.api.routers.admin.get_db", return_value=fake_db),
        patch("app.api.routers.games.trigger_sync"),
        patch("app.api.routers.admin.trigger_sync"),
        patch("app.api.routers.games.trigger_all_paid_check"),
        patch("app.api.routers.admin.trigger_all_paid_check"),
        patch("app.api.routers.games.get_bot", return_value=None),
        patch("app.api.routers.admin.get_bot", return_value=None),
        patch("app.api.sync.trigger_dm_broadcast", side_effect=lambda gid: dm_broadcasts.append(gid), create=True),
    ):
        client = TestClient(app)
        yield SimpleNamespace(
            client=client,
            db=fake_db,
            settings=test_settings,
            dm_broadcasts=dm_broadcasts,
        )

    app.dependency_overrides.clear()


def _future_iso(days: int = 3) -> str:
    return (datetime.now(timezone.utc) + timedelta(days=days)).isoformat()


def _assert_no_sensitive_fields(payload) -> None:
    forbidden_keys = {"telegram_id", "added_by_telegram_id", "email", "password_hash", "google_id", "telegram_username"}
    if isinstance(payload, dict):
        for k, v in payload.items():
            assert k not in forbidden_keys, f"Sensitive key {k!r} leaked in response"
            _assert_no_sensitive_fields(v)
    elif isinstance(payload, list):
        for item in payload:
            _assert_no_sensitive_fields(item)


@pytest.mark.asyncio
async def test_saved_game_poster_matches_telegram_and_respects_access(api_env):
    from app.services.game_photo import group_photo
    from app.services.lime import render_jpeg

    client, db = api_env.client, api_env.db
    owner = seed_user(db, display_name="Организатор", email="owner@example.com")
    other = seed_user(db, display_name="Другой", email="other@example.com")
    headers = auth_headers_for(owner)
    created = client.post(
        "/games",
        json={"title": "Вечерний футбол", "is_public": False, "start_at": _future_iso(2)},
        headers=headers,
    )
    assert created.status_code in (200, 201), created.text
    gid = created.json()["id"]
    path = f"/games/{gid}/poster.jpg"
    assert client.get(path).status_code == 401
    assert client.get(path, headers=auth_headers_for(other)).status_code == 403
    detail = client.get(f"/games/{gid}", headers=headers).json()
    count, reserve = detail["confirmed_count"], detail["reserve_count"]
    snapshot = f"{detail['join_version']}.{detail['status']}.{count}.{reserve}"
    result = client.get(path, headers=headers, params={"snapshot": snapshot})
    assert result.status_code == 200
    assert result.headers["cache-control"] == "private, no-store"
    assert result.headers["content-type"] == "image/jpeg"
    assert client.get(path + "?snapshot=old", headers=headers).status_code == 409
    game = next(g for g in db.games.docs if str(g["_id"]) == gid)
    assert result.content == await group_photo(db, game, detail["participants"])
    game["is_public"] = True
    assert client.get(path).content == result.content
    night = client.get(path + "?dark=true", headers=headers)
    assert night.content == render_jpeg(game, count, reserve, dark=True) != result.content


def test_public_game_masks_participants_and_friends_for_guest_and_outsider(api_env):
    client = api_env.client
    db = api_env.db

    owner = seed_user(
        db,
        display_name="Алиса Капитан",
        email="alice@example.com",
        telegram_id=10101,
        primary_position="MID",
        secondary_positions=["FWD"],
        avatar_url="https://img.example.com/alice.png",
    )
    club_mate = seed_user(
        db,
        display_name="Дмитрий Одноклубник",
        email="dima@example.com",
        primary_position="DEF",
    )
    outsider_player = seed_user(
        db,
        display_name="Боб Чужак",
        email="bob@example.com",
        telegram_id=20202,
        google_id="google-bob",
        primary_position="GK",
    )
    outsider_viewer = seed_user(
        db,
        display_name="Зритель Снаружи",
        email="viewer@example.com",
    )

    club = seed_club(db, name="ФК Динамо Киев", slug="fk-dynamo", created_by=owner["_id"])
    seed_membership(db, club["_id"], owner["_id"], ["owner", "player"], status="active")
    seed_membership(db, club["_id"], club_mate["_id"], ["player"], status="active")

    # Owner creates a public club game
    create_res = client.post(
        "/games",
        json={
            "title": "Открытый матч пятницы",
            "start_at": _future_iso(2),
            "club_id": str(club["_id"]),
            "is_public": True,
            "friends_open_after_hours": 0,
        },
        headers=auth_headers_for(owner),
    )
    assert create_res.status_code in (200, 201), create_res.text
    game_id = create_res.json()["id"]

    # Enable friends so both alice and outsider_player can add friends
    toggle_res = client.post(
        f"/admin/games/{game_id}/friends/toggle",
        json={"allowed": True},
        headers=auth_headers_for(owner),
    )
    assert toggle_res.status_code == 200, toggle_res.text

    # Roster order:
    # 1. owner ("Алиса Капитан")
    # 2. owner's friend ("Саша Друг Алисы")
    # 3. outsider_player ("Боб Чужак")
    # 4. outsider_player's friend ("Тайный Друг Боба")
    assert client.post(f"/games/{game_id}/join", headers=auth_headers_for(owner)).status_code == 200
    assert (
        client.post(
            f"/games/{game_id}/friends",
            json={"friend_name": "Саша Друг Алисы"},
            headers=auth_headers_for(owner),
        ).status_code
        == 200
    )
    assert client.post(f"/games/{game_id}/join", headers=auth_headers_for(outsider_player)).status_code == 200
    assert (
        client.post(
            f"/games/{game_id}/friends",
            json={"friend_name": "Тайный Друг Боба"},
            headers=auth_headers_for(outsider_player),
        ).status_code
        == 200
    )

    # 1. Guest (unauthenticated) on GET /games/public AND GET /games/{id}
    for path in ("/games/public", f"/games/{game_id}"):
        res = client.get(path)
        assert res.status_code == 200, f"{path}: {res.text}"
        data = res.json()
        _assert_no_sensitive_fields(data)
        game_obj = data[0] if isinstance(data, list) else data
        assert game_obj["club_id"] == str(club["_id"])
        assert game_obj["club_name"] == "ФК Динамо Киев"

        roster = game_obj["participants"]
        assert len(roster) == 4
        assert [p["display_name"] for p in roster] == ["Игрок 1", "Игрок 2", "Игрок 3", "Игрок 4"]
        for p in roster:
            assert p["is_masked"] is True
            assert p["user_id"] is None
            assert p["added_by_user_id"] is None
            assert p["primary_position"] is None

        raw_text = res.text
        for leaked in ("Алиса Капитан", "Саша Друг Алисы", "Боб Чужак", "Тайный Друг Боба", "alice@example.com"):
            assert leaked not in raw_text

    # 2. Authenticated outsider (shares no active club with anyone) on GET /games/public AND GET /games/{id}
    for path in ("/games/public", f"/games/{game_id}"):
        res = client.get(path, headers=auth_headers_for(outsider_viewer))
        assert res.status_code == 200, f"{path}: {res.text}"
        data = res.json()
        _assert_no_sensitive_fields(data)
        game_obj = data[0] if isinstance(data, list) else data
        roster = game_obj["participants"]
        assert [p["display_name"] for p in roster] == ["Игрок 1", "Игрок 2", "Игрок 3", "Игрок 4"]
        assert all(p["is_masked"] is True and p["user_id"] is None and p["added_by_user_id"] is None for p in roster)
        for leaked in ("Алиса Капитан", "Саша Друг Алисы", "Боб Чужак", "Тайный Друг Боба"):
            assert leaked not in res.text

    # 3. Active club mate sees owner & owner's friend unmasked with primary_position, but outsider & friend masked!
    for path in ("/games/public", f"/games/{game_id}"):
        res = client.get(path, headers=auth_headers_for(club_mate))
        assert res.status_code == 200, f"{path}: {res.text}"
        data = res.json()
        _assert_no_sensitive_fields(data)
        game_obj = data[0] if isinstance(data, list) else data
        roster = game_obj["participants"]
        assert len(roster) == 4

        # Slot 1: Alice (visible club mate)
        assert roster[0]["display_name"] == "Алиса Капитан"
        assert roster[0]["user_id"] == str(owner["_id"])
        assert roster[0]["primary_position"] == "MID"
        assert roster[0]["is_masked"] is False

        # Slot 2: Alice's friend (visible because inviter is visible)
        assert roster[1]["display_name"] == "Саша Друг Алисы"
        assert roster[1]["added_by_user_id"] == str(owner["_id"])
        assert roster[1]["is_masked"] is False

        # Slot 3 & 4: Outsider + outsider's friend remain masked
        assert roster[2]["display_name"] == "Игрок 3"
        assert roster[2]["is_masked"] is True
        assert roster[2]["user_id"] is None
        assert roster[3]["display_name"] == "Игрок 4"
        assert roster[3]["is_masked"] is True
        assert roster[3]["added_by_user_id"] is None
        assert "Боб Чужак" not in res.text
        assert "Тайный Друг Боба" not in res.text


def test_create_club_game_checks_club_role_and_filters_by_club(api_env):
    client = api_env.client
    db = api_env.db

    owner = seed_user(db, display_name="Owner One", email="owner@example.com")
    manager = seed_user(db, display_name="Manager One", email="manager@example.com")
    player = seed_user(db, display_name="Player One", email="player@example.com")
    unverified = seed_user(
        db,
        display_name="Unverified Email",
        email="unverified@example.com",
        email_verified=False,
        telegram_id=None,
        google_id=None,
    )
    outsider = seed_user(db, display_name="Outsider", email="outsider@example.com")

    club_a = seed_club(db, name="Club Alpha", slug="club-alpha", created_by=owner["_id"])
    club_b = seed_club(db, name="Club Beta", slug="club-beta", created_by=owner["_id"])
    seed_membership(db, club_a["_id"], owner["_id"], ["owner", "player"])
    seed_membership(db, club_a["_id"], manager["_id"], ["manager", "player"])
    seed_membership(db, club_a["_id"], player["_id"], ["player"])
    seed_membership(db, club_b["_id"], owner["_id"], ["owner", "player"])
    seed_membership(db, club_b["_id"], manager["_id"], ["manager"])

    # Unverified email-only user cannot create a public game (403 EMAIL_NOT_VERIFIED)
    unv_res = client.post(
        "/games",
        json={"title": "Public Unverified", "start_at": _future_iso(2), "is_public": True},
        headers=auth_headers_for(unverified),
    )
    assert unv_res.status_code == 403
    assert unv_res.json()["detail"] == "EMAIL_NOT_VERIFIED"

    # Login-only user (no email/Telegram/Google) cannot create public game, but can create private game
    login_only = seed_user(
        db,
        display_name="Login Only",
        email=None,
        email_verified=False,
        telegram_id=None,
        google_id=None,
    )
    login_pub = client.post(
        "/games",
        json={"title": "Public Login Only", "start_at": _future_iso(2), "is_public": True},
        headers=auth_headers_for(login_only),
    )
    assert login_pub.status_code == 403
    assert login_pub.json()["detail"] == "CONTACT_VERIFICATION_REQUIRED"
    login_priv = client.post(
        "/games",
        json={"title": "Private Login Only", "start_at": _future_iso(2), "is_public": False},
        headers=auth_headers_for(login_only),
    )
    assert login_priv.status_code in (200, 201), login_priv.text

    # Club player creating game with club_id -> 403
    player_res = client.post(
        "/games",
        json={"title": "Player Club Game", "start_at": _future_iso(2), "club_id": str(club_a["_id"])},
        headers=auth_headers_for(player),
    )
    assert player_res.status_code == 403

    # Club manager creating game with club_id -> 200/201, inherits club defaults, triggers DM broadcast hook
    mgr_res = client.post(
        "/games",
        json={"title": "Alpha Training", "start_at": _future_iso(2), "club_id": str(club_a["_id"])},
        headers=auth_headers_for(manager),
    )
    assert mgr_res.status_code in (200, 201), mgr_res.text
    alpha_game = mgr_res.json()
    assert alpha_game["club_id"] == str(club_a["_id"])
    assert alpha_game["club_name"] == "Club Alpha"
    assert alpha_game["max_players"] == 12  # inherited from club_a default_max_players
    assert alpha_game["hourly_rate"] == 800  # inherited from club_a default_hourly_rate
    assert alpha_game["duration_minutes"] == 120  # inherited from club_a default_duration_minutes
    assert alpha_game["id"] in api_env.dm_broadcasts

    # Owner creates a game in Club B and a standalone game
    beta_res = client.post(
        "/games",
        json={"title": "Beta Match", "start_at": _future_iso(3), "club_id": str(club_b["_id"])},
        headers=auth_headers_for(owner),
    )
    assert beta_res.status_code in (200, 201), beta_res.text
    beta_game_id = beta_res.json()["id"]

    standalone_res = client.post(
        "/games",
        json={"title": "Standalone Kickabout", "start_at": _future_iso(4)},
        headers=auth_headers_for(owner),
    )
    assert standalone_res.status_code in (200, 201), standalone_res.text
    standalone_game_id = standalone_res.json()["id"]

    # GET /games/my?club_id=<club_a> returns ONLY Club A games
    my_a = client.get(f"/games/my?club_id={club_a['_id']}", headers=auth_headers_for(player))
    assert my_a.status_code == 200, my_a.text
    my_a_games = my_a.json()
    assert [g["id"] for g in my_a_games] == [alpha_game["id"]]
    assert my_a_games[0]["club_id"] == str(club_a["_id"])
    assert my_a_games[0]["club_name"] == "Club Alpha"
    assert "participants" in my_a_games[0]

    # GET /games/my without club_id for owner includes all three (Club A, Club B, standalone)
    my_all = client.get("/games/my", headers=auth_headers_for(owner))
    assert my_all.status_code == 200, my_all.text
    returned_ids = {g["id"] for g in my_all.json()}
    assert {alpha_game["id"], beta_game_id, standalone_game_id}.issubset(returned_ids)

    # Outsider filtering by Club A gets 403; invalid club_id gets 400
    assert client.get(f"/games/my?club_id={club_a['_id']}", headers=auth_headers_for(outsider)).status_code == 403
    assert client.get("/games/my?club_id=not-an-oid", headers=auth_headers_for(owner)).status_code == 400

    # Club manager can manage Club B's game created by owner (PATCH /admin/games/{beta_game_id})
    edit_ok = client.patch(
        f"/admin/games/{beta_game_id}",
        json={"title": "Beta Match Updated"},
        headers=auth_headers_for(manager),
    )
    assert edit_ok.status_code == 200, edit_ok.text

    # Archiving Club B revokes club manager's access to Club B's game (require_game_manager verifies club is active!)
    for doc in db.clubs.docs:
        if doc["_id"] == club_b["_id"]:
            doc["is_active"] = False
    edit_archived = client.patch(
        f"/admin/games/{beta_game_id}",
        json={"title": "Should Fail"},
        headers=auth_headers_for(manager),
    )
    assert edit_archived.status_code == 403


def test_lime_training_venue_and_gathering_require_confirmation(api_env):
    client = api_env.client
    headers = auth_headers_for(seed_user(api_env.db, display_name="Тренер"))
    location = {"title": "Спорт", "setting": "Зал", "hint": "Вход со двора", "address": "Полевая, 8"}
    response = client.post("/games", headers=headers, json={
        "kind": "training", "title": "Пасы в парах", "coach": "Иван", "program": "Разминка и пасы",
        "start_at": _future_iso(), "location": location, "status": "gathering",
    })
    assert response.is_success, response.text
    game = response.json()
    assert game["location"] == location
    assert game["program"] == "Разминка и пасы" and game["coach"] == "Иван"
    for stage in ("gathering", "gathering_closed"):
        api_env.db.games.docs[0]["status"] = stage
        finish = client.post(f"/admin/games/{game['id']}/finish", headers=headers, json={})
        assert finish.status_code == 409 and "подтвердите" in finish.json()["detail"]
        assert api_env.db.games.docs[0]["status"] == stage


def test_web_only_user_full_game_lifecycle(api_env):
    client = api_env.client
    db = api_env.db

    organizer = seed_user(
        db,
        display_name="Web Organizer",
        email="org@example.com",
        telegram_id=None,
    )
    web_player = seed_user(
        db,
        display_name="Web Striker",
        email="striker@example.com",
        telegram_id=None,
        primary_position="FWD",
    )

    # Web-only organizer creates a public game
    create_res = client.post(
        "/games",
        json={
            "title": "Web-Only Sunday Game",
            "start_at": _future_iso(1),
            "max_players": 4,
            "hourly_rate": 600,
            "duration_minutes": 90,
            "is_public": True,
        },
        headers=auth_headers_for(organizer),
    )
    assert create_res.status_code in (200, 201), create_res.text
    game_id = create_res.json()["id"]

    # Web-only player joins game without telegram_id
    join_res = client.post(f"/games/{game_id}/join", headers=auth_headers_for(web_player))
    assert join_res.status_code == 200, join_res.text
    assert join_res.json()["status"] == "confirmed"

    # Web-only player declines and re-joins cleanly
    decline_res = client.post(f"/games/{game_id}/decline", headers=auth_headers_for(web_player))
    assert decline_res.status_code == 200, decline_res.text
    assert decline_res.json()["status"] == "declined"

    rejoin_res = client.post(f"/games/{game_id}/join", headers=auth_headers_for(web_player))
    assert rejoin_res.status_code == 200, rejoin_res.text
    assert rejoin_res.json()["status"] == "confirmed"

    # Organizer opens friends
    toggle_res = client.post(
        f"/admin/games/{game_id}/friends/toggle",
        json={"allowed": True},
        headers=auth_headers_for(organizer),
    )
    assert toggle_res.status_code == 200, toggle_res.text

    # Web-only player adds a friend and removes another
    f1_res = client.post(
        f"/games/{game_id}/friends",
        json={"friend_name": "Друг Веб-Игрока"},
        headers=auth_headers_for(web_player),
    )
    assert f1_res.status_code == 200, f1_res.text
    friend_1 = f1_res.json()
    assert friend_1["display_name"] == "Друг Веб-Игрока"
    assert friend_1["added_by_user_id"] == str(web_player["_id"])
    _assert_no_sensitive_fields(friend_1)

    f2_res = client.post(
        f"/games/{game_id}/friends",
        json={"friend_name": "Временный Друг"},
        headers=auth_headers_for(web_player),
    )
    assert f2_res.status_code == 200
    f2_id = f2_res.json()["id"]

    del_res = client.delete(
        f"/games/{game_id}/friends/{f2_id}",
        headers=auth_headers_for(web_player),
    )
    assert del_res.status_code == 200, del_res.text

    # Organizer finishes game and starts payment collection (web-only organizer!)
    fin_res = client.post(
        f"/admin/games/{game_id}/finish",
        json={"finish_note": "Отлично поиграли!"},
        headers=auth_headers_for(organizer),
    )
    assert fin_res.status_code == 200, fin_res.text

    pay_start = client.post(
        f"/admin/games/{game_id}/payment/start",
        json={
            "duration_minutes": 90,
            "card_number": "4149 4999 0000 1111",
            "card_recipient": "Web Organizer",
        },
        headers=auth_headers_for(organizer),
    )
    assert pay_start.status_code == 200, pay_start.text
    assert pay_start.json()["status"] == "payment_collection"
    assert pay_start.json()["price_per_player"] == 450  # 900 / 2 active (web_player + friend_1)

    # Web-only player toggles own payment to card -> paid, then cancels -> pending, then marks cash -> paid
    p_card = client.post(
        f"/games/{game_id}/payment/status",
        json={"payment_method": "card"},
        headers=auth_headers_for(web_player),
    )
    assert p_card.status_code == 200, p_card.text
    assert p_card.json() == {"status": "paid", "payment_method": "card", "action": "paid"}

    p_cancel = client.post(
        f"/games/{game_id}/payment/status",
        json={"payment_method": "card"},
        headers=auth_headers_for(web_player),
    )
    assert p_cancel.status_code == 200, p_cancel.text
    assert p_cancel.json() == {"status": "pending", "payment_method": None, "action": "cancelled"}

    # Web-only player pays for their friend via participant_id
    pf_cash = client.post(
        f"/games/{game_id}/payment/status",
        json={"participant_id": friend_1["id"], "payment_method": "cash"},
        headers=auth_headers_for(web_player),
    )
    assert pf_cash.status_code == 200, pf_cash.text
    assert pf_cash.json() == {"status": "paid", "payment_method": "cash", "action": "paid"}

    # Organizer overrides payment via PATCH /admin/games/{id}/participants/{pid} without telegram_id
    detail_res = client.get(f"/games/{game_id}", headers=auth_headers_for(web_player))
    assert detail_res.status_code == 200
    _assert_no_sensitive_fields(detail_res.json())
    my_part = next(p for p in detail_res.json()["participants"] if p["user_id"] == str(web_player["_id"]))

    override_res = client.patch(
        f"/admin/games/{game_id}/participants/{my_part['id']}",
        json={"payment_status": "paid", "payment_method": "card"},
        headers=auth_headers_for(organizer),
    )
    assert override_res.status_code == 200, override_res.text

    # Verify payment state persisted in detail response
    detail_after = client.get(f"/games/{game_id}", headers=auth_headers_for(web_player))
    assert detail_after.status_code == 200
    parts_after = {p["id"]: p for p in detail_after.json()["participants"]}
    assert parts_after[my_part["id"]]["payment_status"] == "paid"
    assert parts_after[my_part["id"]]["confirmed_by_admin"] is True
    assert parts_after[friend_1["id"]]["payment_status"] == "paid"
    assert parts_after[friend_1["id"]]["payment_method"] == "cash"


def test_public_limits_match_server_rules_and_active_game_quota(api_env):
    from app.api.routers.games import infer_format_from_max_players
    from app.config.limits import limits

    api_env.settings.max_active_games_per_user = 1
    client = api_env.client
    rules = client.get("/auth/config").json()["limits"]
    assert rules == {**limits.model_dump(), "max_active_games_per_user": 1}
    for cap in range(rules["min_players"], rules["max_players"] + 1):
        teams, size = infer_format_from_max_players(cap)
        assert rules["min_teams"] <= teams <= rules["max_teams"]
        assert rules["min_players_per_team"] <= size <= rules["max_players_per_team"]

    owner = auth_headers_for(seed_user(api_env.db, display_name="Owner"))
    game = {"title": "я" * rules["max_game_title_length"], "start_at": _future_iso()}
    too_many = {**game, "teams_count": rules["max_teams"], "players_per_team": rules["max_players_per_team"]}
    assert client.post("/games", headers=owner, json=too_many).status_code == 400
    created = client.post("/admin/games", headers=owner, json={**game, "max_players": rules["max_players"]})
    assert created.status_code == 200, created.text
    assert client.patch(f"/admin/games/{created.json()['id']}", headers=owner, json=too_many).status_code == 400
    blocked = client.post("/games", headers=owner, json=game)
    assert blocked.status_code == 400 and "лимит активных игр (1)" in blocked.json()["detail"]
    admin = auth_headers_for(seed_user(api_env.db, display_name="Admin", is_super_admin=True))
    for _ in range(2):
        assert client.post("/games", headers=admin, json=game).status_code == 201


@pytest.mark.asyncio
async def test_friend_quota_is_shared_across_bot_and_http(api_env, monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from tests.test_bot_game_flow import make_chat

    monkeypatch.setenv("MAX_FRIENDS_PER_GAME", "1")
    api_env.settings.max_friends_per_game = 1
    db = api_env.db
    _, send = make_chat(monkeypatch, db)
    await send("/new_game 2099-01-01 18:00")
    await send("/open_friends")
    gid = str(db.games.docs[0]["_id"])
    await send(f"game:{gid}:join", 201, button=True)
    headers = auth_headers_for(next(user for user in db.users.docs if user.get("telegram_id") == 201))
    path = f"/games/{gid}"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=headers) as client:
        assert (await client.get(path)).json()["max_friends_per_game"] == 1
        friend = await client.post(path + "/friends", json={"friend_name": "Первый"})
        assert friend.is_success, friend.text
        blocked = await send(f"game:{gid}:add_friend", 201, button=True)
        assert blocked.show_alert and "лимит друзей (1)" in blocked.text
        assert (await client.delete(f"{path}/friends/{friend.json()['id']}")).is_success
        await send(f"game:{gid}:add_friend", 201, button=True)
        await send("Второй", 201)
        rejected = await client.post(path + "/friends", json={"friend_name": "Лишний"})
        assert rejected.status_code == 400 and "Maximum 1" in rejected.json()["detail"]


@pytest.mark.parametrize("limit", [0, 1, 7])
def test_game_detail_and_organizer_actions_share_limit(api_env, limit):
    api_env.settings.max_co_organizers_per_game = limit
    client, db = api_env.client, api_env.db
    headers = auth_headers_for(seed_user(db, display_name="Owner"))
    created = client.post("/admin/games", headers=headers, json={"title": "Match", "start_at": _future_iso()})
    assert created.status_code == 200, created.text
    game_path = f"/games/{created.json()['id']}"
    add_path = f"/admin{game_path}/co-organizers"
    ids = [str(seed_user(db, display_name=f"Player {i}")["_id"]) for i in range(limit + 1)]

    for uid in ids[:limit]:
        added = client.post(add_path, headers=headers, json={"user_id": uid})
        assert added.status_code == 200, added.text
    detail = client.get(game_path, headers=headers).json()
    assert detail["max_co_organizers_per_game"] == limit
    assert detail["co_organizers"] == ids[:limit]
    rejected = client.post(add_path, headers=headers, json={"user_id": ids[-1]})
    assert rejected.status_code == 400
    assert f"Maximum {limit} " in rejected.json()["detail"]

    transferred = client.post(
        f"/admin{game_path}/transfer-ownership", headers=headers, json={"new_owner_user_id": ids[-1]},
    )
    assert transferred.status_code == 200, transferred.text
    assert transferred.json()["co_organizers"] == ids[:limit]


def test_concurrent_add_cannot_take_last_co_organizer_slot_twice(api_env, monkeypatch):
    api_env.settings.max_co_organizers_per_game = 1
    client, db = api_env.client, api_env.db
    headers = auth_headers_for(seed_user(db, display_name="Owner"))
    created = client.post("/admin/games", headers=headers, json={"title": "Match", "start_at": _future_iso()})
    game_id = created.json()["id"]
    first = seed_user(db, display_name="First")["_id"]
    second = seed_user(db, display_name="Second")["_id"]
    update_one = db.games.update_one

    async def take_last_slot(query, update):
        await update_one({"_id": ObjectId(game_id)}, {"$addToSet": {"co_organizers": first}})
        return await update_one(query, update)

    monkeypatch.setattr(db.games, "update_one", take_last_slot)
    res = client.post(f"/admin/games/{game_id}/co-organizers", headers=headers, json={"user_id": str(second)})
    assert res.status_code == 400
    assert db.games.docs[0]["co_organizers"] == [first]


def test_co_organizer_management_uses_user_id(api_env):
    client = api_env.client
    db = api_env.db

    owner = seed_user(db, display_name="Main Owner", email="main@example.com", telegram_id=None)
    co_org = seed_user(db, display_name="Co Organizer", email="co@example.com", telegram_id=None)
    regular = seed_user(db, display_name="Regular Player", email="reg@example.com", telegram_id=None)

    create_res = client.post(
        "/admin/games",
        json={"title": "Co-Org Test Game", "start_at": _future_iso(2), "is_public": True},
        headers=auth_headers_for(owner),
    )
    assert create_res.status_code == 200, create_res.text
    game_id = create_res.json()["id"]

    # Invalid user_id returns 400
    bad_add = client.post(
        f"/admin/games/{game_id}/co-organizers",
        json={"user_id": "invalid-object-id"},
        headers=auth_headers_for(owner),
    )
    assert bad_add.status_code == 400

    # Add co-organizer via canonical user_id string
    add_res = client.post(
        f"/admin/games/{game_id}/co-organizers",
        json={"user_id": str(co_org["_id"])},
        headers=auth_headers_for(owner),
    )
    assert add_res.status_code == 200, add_res.text
    assert add_res.json()["status"] == "added"
    assert add_res.json()["co_organizers"] == [str(co_org["_id"])]
    _assert_no_sensitive_fields(add_res.json())

    # Co-organizer can edit game and add/remove a registered player by user_id
    assert (
        client.patch(
            f"/admin/games/{game_id}",
            json={"title": "Edited by Co-Org"},
            headers=auth_headers_for(co_org),
        ).status_code
        == 200
    )

    bad_part_add = client.post(
        f"/admin/games/{game_id}/participants",
        json={"user_id": "bad-oid"},
        headers=auth_headers_for(co_org),
    )
    assert bad_part_add.status_code == 400

    add_part = client.post(
        f"/admin/games/{game_id}/participants",
        json={"user_id": str(regular["_id"]), "status": "confirmed"},
        headers=auth_headers_for(co_org),
    )
    assert add_part.status_code == 200, add_part.text
    part_id = add_part.json()["id"]
    _assert_no_sensitive_fields(add_part.json())

    del_part = client.delete(
        f"/admin/games/{game_id}/participants/{part_id}",
        headers=auth_headers_for(co_org),
    )
    assert del_part.status_code == 200, del_part.text

    # Co-organizer cannot add another co-organizer (403)
    assert (
        client.post(
            f"/admin/games/{game_id}/co-organizers",
            json={"user_id": str(regular["_id"])},
            headers=auth_headers_for(co_org),
        ).status_code
        == 403
    )

    # Invalid user_id on DELETE returns 400
    assert (
        client.delete(
            f"/admin/games/{game_id}/co-organizers/not-an-oid",
            headers=auth_headers_for(owner),
        ).status_code
        == 400
    )

    # Owner removes co-organizer by user_id
    rem_res = client.delete(
        f"/admin/games/{game_id}/co-organizers/{co_org['_id']}",
        headers=auth_headers_for(owner),
    )
    assert rem_res.status_code == 200, rem_res.text
    assert rem_res.json()["status"] == "removed"
    assert rem_res.json()["co_organizers"] == []

    # Former co-organizer can no longer edit game (403)
    assert (
        client.patch(
            f"/admin/games/{game_id}",
            json={"title": "Should Fail"},
            headers=auth_headers_for(co_org),
        ).status_code
        == 403
    )

    # Owner transfers ownership using new_owner_user_id (invalid -> 400, valid -> 200)
    assert (
        client.post(
            f"/admin/games/{game_id}/transfer-ownership",
            json={"new_owner_user_id": "invalid-oid"},
            headers=auth_headers_for(owner),
        ).status_code
        == 400
    )
    transfer_res = client.post(
        f"/admin/games/{game_id}/transfer-ownership",
        json={"new_owner_user_id": str(co_org["_id"])},
        headers=auth_headers_for(owner),
    )
    assert transfer_res.status_code == 200, transfer_res.text
    assert transfer_res.json()["created_by"] == str(co_org["_id"])
    assert str(owner["_id"]) in transfer_res.json()["co_organizers"]
    _assert_no_sensitive_fields(transfer_res.json())


@pytest.mark.parametrize("change, expected", [("rename", 200), ("cancel", 400), ("transfer", 403)])
def test_publish_rechecks_game_after_chat_lookup(api_env, change, expected):
    client, db = api_env.client, api_env.db
    headers = auth_headers_for(seed_user(db, display_name="Owner"))
    created = client.post("/games", headers=headers, json={"title": "First", "start_at": _future_iso()})
    assert created.status_code == 201
    gid = created.json()["id"]

    async def check_chat(*args):
        # Another organizer changes the match while Telegram checks membership.
        game = db.games.docs[0]
        if change == "rename":
            game["title"] = "Updated"
        elif change == "cancel":
            game["status"] = "cancelled"
        else:
            game["created_by"] = ObjectId()
        return True

    with (
        patch("app.api.routers.admin.get_bot", return_value=object()),
        patch("app.api.routers.admin.verify_user_can_publish_to_chat", side_effect=check_chat),
        patch("app.services.rich_message.send_game_message", return_value=SimpleNamespace(message_id=42)) as send,
    ):
        result = client.post(f"/admin/games/{gid}/publish", headers=headers, json={"chat_ids": [-1001]})
    assert result.status_code == expected, result.text
    if change == "rename":
        send.assert_awaited_once()
        assert send.await_args.args[2]["title"] == "Updated"
    else:
        send.assert_not_awaited()


def test_admin_chats_publish_dm_hook_and_club_validation_errors(api_env):
    client = api_env.client
    db = api_env.db

    super_admin = seed_user(
        db,
        display_name="Super Boss",
        email="boss@example.com",
        telegram_id=999000,
        is_super_admin=True,
    )
    web_user = seed_user(
        db,
        display_name="Web Only",
        email="webonly@example.com",
        telegram_id=None,
    )
    archived_club = seed_club(
        db,
        name="Archived Club",
        slug="archived-club",
        created_by=super_admin["_id"],
        is_active=False,
    )
    seed_membership(db, archived_club["_id"], super_admin["_id"], ["owner", "player"])

    # Invalid club_id -> 400; archived club_id -> 404
    assert (
        client.post(
            "/games",
            json={"title": "Bad Club", "start_at": _future_iso(2), "club_id": "bad-oid"},
            headers=auth_headers_for(super_admin),
        ).status_code
        == 400
    )
    assert (
        client.post(
            "/games",
            json={"title": "Archived Club Game", "start_at": _future_iso(2), "club_id": str(archived_club["_id"])},
            headers=auth_headers_for(super_admin),
        ).status_code
        == 404
    )

    # GET /admin/chats works cleanly for web-only user (returns []) and super-admin (returns active chats with club_id)
    active_club = seed_club(db, name="Active Club", slug="active-club", created_by=super_admin["_id"])
    db.chats.docs.append(
        {
            "_id": ObjectId(),
            "chat_id": -100123456,
            "title": "Club Chat",
            "type": "supergroup",
            "club_id": active_club["_id"],
            "is_active": True,
            "added_by": super_admin["_id"],
            "member_user_ids": [super_admin["_id"]],
        }
    )

    web_chats = client.get("/admin/chats", headers=auth_headers_for(web_user))
    assert web_chats.status_code == 200
    assert web_chats.json() == []

    admin_chats = client.get("/admin/chats", headers=auth_headers_for(super_admin))
    assert admin_chats.status_code == 200
    assert admin_chats.json() == [
        {
            "chat_id": -100123456,
            "title": "Club Chat",
            "type": "supergroup",
            "club_id": str(active_club["_id"]),
        }
    ]


def test_create_and_edit_game_with_custom_format(api_env):
    client = api_env.client
    db = api_env.db

    organizer = seed_user(
        db,
        display_name="Organizer",
        email="org-format@example.com",
        telegram_id=888111,
    )

    # Default title is neutral "Футбол", explicit 8x8 format
    res_8x8 = client.post(
        "/games",
        json={
            "start_at": _future_iso(4),
            "teams_count": 2,
            "players_per_team": 8,
        },
        headers=auth_headers_for(organizer),
    )
    assert res_8x8.status_code == 201, res_8x8.text
    g8 = res_8x8.json()
    assert g8["title"] == "Футбол"
    assert g8["teams_count"] == 2
    assert g8["players_per_team"] == 8
    assert g8["max_players"] == 16
    assert "8×8" in g8["format_description"]

    # 2 teams 8x8 with 2 subs (max_players=18)
    res_subs = client.post(
        "/games",
        json={
            "title": "Матч на большом поле",
            "start_at": _future_iso(6),
            "teams_count": 2,
            "players_per_team": 8,
            "max_players": 18,
        },
        headers=auth_headers_for(organizer),
    )
    assert res_subs.status_code == 201, res_subs.text
    g_subs = res_subs.json()
    assert g_subs["teams_count"] == 2
    assert g_subs["players_per_team"] == 8
    assert g_subs["max_players"] == 18

    # Patch format via admin endpoint
    patch_res = client.patch(
        f"/admin/games/{g_subs['id']}",
        json={"teams_count": 3, "players_per_team": 6},
        headers=auth_headers_for(organizer),
    )
    assert patch_res.status_code == 200, patch_res.text

    detail = client.get(f"/games/{g_subs['id']}", headers=auth_headers_for(organizer))
    assert detail.status_code == 200, detail.text
    updated = detail.json()
    assert updated["teams_count"] == 3
    assert updated["players_per_team"] == 6
    assert updated["max_players"] == 18
    assert "6×6" in updated["format_description"]




@pytest.mark.asyncio
async def test_web_and_telegram_share_roster_and_payments(api_env, monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from app.api import sync
    from app.bot import dialogs
    from app.repositories.games import GameRepository
    from tests.test_bot_game_flow import make_chat

    db = api_env.db
    bot, send = make_chat(monkeypatch, db)
    monkeypatch.setattr(sync, "get_db", lambda: db)
    monkeypatch.setattr(sync, "get_bot", lambda: bot)
    for module in ("games", "admin"):
        monkeypatch.setattr(f"app.api.routers.{module}.trigger_sync", sync.trigger_sync)
        monkeypatch.setattr(f"app.api.routers.{module}.trigger_all_paid_check", sync.trigger_all_paid_check)

    owner = auth_headers_for(seed_user(db, display_name="Организатор", telegram_id=101))
    player = auth_headers_for(seed_user(db, display_name="Игрок 201", telegram_id=201))
    web = auth_headers_for(seed_user(db, display_name="Игрок сайта"))

    async def last_group_card():
        await sync.drain_background_tasks()
        cards = [call.args[1].text for call in bot.session.await_args_list
                 if call.args[1].__api_method__ == "editMessageText" and call.args[1].chat_id == -1001]
        assert cards
        bot.session.reset_mock()
        return cards[-1]

    async def check_collection(playing):
        card = await last_group_card()
        assert "Открыть встречу" in card and (f"game_{gid}" in card or f"game_id={gid}" in card)
        assert not any(text in card for text in ("Оплатили:", "Не оплатили:", "Игрок сайта", "Игрок 201", "Гость"))
        summary = (await client.get(path)).json()["payment_summary"]
        assert summary == {
            "playing": playing, "paid": 2, "charged_minor": 15000 * playing, "collected_minor": 30000,
        }

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test", headers=owner) as client:
        created = await client.post("/games", json={
            "title": "Матч", "start_at": _future_iso(), "is_public": True, "max_players": 4,
        })
        assert created.is_success, created.text
        gid = created.json()["id"]
        path = f"/games/{gid}"
        admin = f"/admin{path}"
        await GameRepository(db).add_linked_message(gid, -1001, 17, "Матчи")
        await send(f"game:{gid}:join", 201, group=True, button=True)
        detail = (await client.get(path, headers=player)).json()
        assert detail["confirmed_count"] == 1
        pid = detail["participants"][0]["id"]
        assert (await client.post(path + "/join", headers=web)).is_success
        assert "Состав · 2 из 4" in await last_group_card()
        assert (await client.patch(f"{admin}/participants/{pid}", json={"status": "reserve"})).is_success
        assert "<b>Резерв</b>\n1. Игрок 201" in await last_group_card()
        assert (await client.post(path + "/join", headers=player)).json()["status"] == "reserve"
        await sync.drain_background_tasks()
        await send(f"admin:{gid}:do_finish_nocomment", button=True)
        game = (await client.get(path)).json()
        assert game["status"] == "finished"
        snapshot = {p["id"]: p["status"] for p in game["participants"]}
        web_pid = next(key for key in snapshot if key != pid)
        assert snapshot == {pid: "reserve", web_pid: "confirmed"}
        start = admin + "/payment/start"
        payload = {"expected_roster": snapshot, "expected_not_played_ids": [],
                   "duration_minutes": 30, "hourly_rate": 601, "excluded_participant_ids": []}
        stale = await client.post(start, json={**payload, "expected_roster": {pid: "confirmed"}})
        assert stale.status_code == 409
        mark_path = f"{admin}/participants/{web_pid}"
        assert (await client.patch(mark_path, json={"payment_status": "not_played"})).is_success
        await sync.drain_background_tasks()
        await send(f"admin:{gid}:confirm_payments", button=True)
        assert dialogs.PENDING_ROSTER_VERIFICATIONS[101]["excluded_ids"] == {pid, web_pid}
        assert (await client.post(start, json=payload)).status_code == 409
        assert (await client.post(start, json={})).status_code == 400
        assert (await client.get(path)).json()["hourly_rate"] != 601
        started = await client.post(start, json={**payload, "expected_not_played_ids": [web_pid]})
        assert started.is_success, started.text
        assert started.json()["price_per_player"] == 150
        assert "150 грн" in await last_group_card()
        await send(f"pay:{gid}:cash", 201, button=True)
        parts = (await client.get(path, headers=player)).json()["participants"]
        assert next(p for p in parts if p["id"] == pid)["payment_method"] == "cash"
        paid = await client.post(path + "/payment/status", headers=web, json={"payment_method": "card"})
        assert paid.is_success, paid.text
        await check_collection(2)
        assert db.games.docs[0]["all_paid_notified"]
        guest = await client.post(admin + "/participants/guest", json={"display_name": "Гость"})
        assert guest.json()["payment_status"] == "pending" and guest.json()["payment_amount"] == 150
        assert not db.games.docs[0]["all_paid_notified"]
        await check_collection(3)
        assert (await client.delete(f"{admin}/participants/{guest.json()['id']}")).is_success
        await check_collection(2)
        stale_move = await client.patch(f"{admin}/participants/{guest.json()['id']}", json={"status": "confirmed"})
        assert stale_move.status_code == 409
        assert (await client.get(path)).json()["confirmed_count"] == 1
        assert db.games.docs[0]["all_paid_notified"]
        await send(f"admin:{gid}:do_close_payments", button=True)
        assert (await client.get(path)).json()["status"] == "closed"
        assert (await client.patch(mark_path, json={"payment_status": "pending"})).status_code == 400

@pytest.mark.asyncio
async def test_bot_game_appears_in_web_schedule_and_updates_queue(api_env, monkeypatch):
    from httpx import ASGITransport, AsyncClient
    from tests.test_bot_game_flow import make_chat

    db = api_env.db
    _, send = make_chat(monkeypatch, db)
    owner = auth_headers_for(seed_user(db, display_name="Игрок 101", telegram_id=101))
    await send("/new_game 2099-01-01 18:00 2 2 100 90 6", group=True)
    gid = str(db.games.docs[0]["_id"])
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        assert (await client.get("/games/public")).json() == []
        schedule = (await client.get("/games/my", headers=owner)).json()
        assert [g["id"] for g in schedule] == [gid]
        for uid in range(201, 206):
            await send(f"game:{gid}:join", uid, group=True, button=True)
        reserve = auth_headers_for(next(u for u in db.users.docs if u.get("telegram_id") == 205))
        games = (await client.get("/games?scope=my", headers=reserve)).json()
        assert games[0]["confirmed_count"] == 4 and games[0]["reserve_count"] == 1
        await send(f"game:{gid}:decline", 201, group=True, button=True)
        current = (await client.get(f"/games/{gid}", headers=reserve)).json()
        assert current["confirmed_count"] == 4 and current["reserve_count"] == 0
        assert len(current["participants"]) == 4


def test_yard_gathering_edit_and_capacity(api_env):
    client, db = api_env.client, api_env.db
    owner, first, second, third, fourth = [
        auth_headers_for(seed_user(db, display_name=name, email=f"{name}@example.org"))
        for name in ("Owner", "One", "Two", "Three", "Four")
    ]
    payload = dict(start_at=_future_iso(), status="gathering", location_pending=True, entry_fee=None,
                   max_players=2, reserve_limit=1, is_public=True, organizer_plays=False)
    response = client.post("/games", json=payload, headers=owner)
    assert response.status_code == 201, response.text
    game = response.json()
    assert game["price_pending"] and game["location"] is None and not game["confirmed_count"]
    path = "/games/" + game["id"]
    admin = "/admin" + path
    assert client.post(path+"/join", headers=first).json()["status"] == "confirmed"
    assert client.patch(admin, headers=first, json={"entry_fee": 10}).status_code == 403
    place = {"title": "Поле", "address": "Адрес"}
    patch = client.patch(admin, headers=owner, json={"location": place, "expected_version": game["join_version"]})
    assert patch.is_success, patch.text
    changed = client.get(path, headers=owner).json()
    assert changed["price_pending"] and changed["location"] == place
    assert client.post(path+"/join", params={"version": game["join_version"]}, headers=second).status_code == 409
    assert client.patch(admin, headers=owner, json={"entry_fee": 150}).is_success
    assert client.post(path+"/join", headers=second).json()["status"] == "confirmed"
    assert client.post(path+"/join?allow_reserve=false", headers=third).status_code == 409
    assert client.post(path+"/join?allow_reserve=true", headers=third).json()["status"] == "reserve"
    assert client.post(path+"/join?allow_reserve=true", headers=fourth).status_code == 409
    assert client.patch(admin, headers=owner, json={"reserve_limit": 0}).is_success
    updated = client.get(path, headers=owner).json()
    assert updated["id"] == game["id"] and updated["invite_token"] == game["invite_token"]
    assert updated["confirmed_count"] == 2 and updated["reserve_count"] == 1
    assert updated["price"] == 150 and updated["fixed_fee"] and not updated["price_pending"]
    assert client.post(path+"/leave", headers=second).is_success
    assert client.get(path, headers=owner).json()["reserve_count"] == 0
    assert client.post(path+"/join", headers=second).status_code == 409
    assert client.patch(admin, headers=owner, json={"location": None}).is_success
    price_only = client.get(path, headers=owner).json()
    assert price_only["location"] is None and price_only["price"] == 150
    assert client.patch(admin, headers=owner, json={"entry_fee": 0}).is_success
    free = client.get(path, headers=owner).json()
    assert free["price"] == 0 and not free["price_pending"]
    assert client.patch(admin, headers=owner, json={"entry_fee": None}).is_success
    assert client.get(path, headers=owner).json()["price_pending"]


def test_yard_creator_retry_and_profile(api_env):
    client, db = api_env.client, api_env.db
    owner = auth_headers_for(seed_user(db, display_name="Owner", email="owner@example.org"))
    payload = dict(start_at=_future_iso(), organizer_plays=True, entry_fee=125, creation_key="owner-retry-key")
    game = client.post("/games", json=payload, headers=owner)
    assert game.is_success, game.text
    assert game.json()["confirmed_count"] == 1
    same = client.post("/games", json=payload, headers=owner).json()
    assert same["id"] == game.json()["id"] and same["confirmed_count"] == 1
    assert client.post("/games/" + same["id"] + "/leave", headers=owner).is_success
    assert client.post("/games", json=payload, headers=owner).json()["confirmed_count"] == 0
    assert client.post("/games", json={**payload, "hourly_rate": 500}, headers=owner).status_code == 422
    patch = {"player_profile": {"primary_position": "MID", "flank": "left", "shirt_number": 8}}
    response = client.patch("/users/me/profile", headers=owner, json=patch)
    assert response.is_success, response.text
    info = client.get("/users/me/profile", headers=owner).json()["player_profile"]
    assert info["shirt_number"] == 8 and info["flank"] == "left"
    patch["player_profile"]["shirt_number"] = 100
    assert client.patch("/users/me/profile", headers=owner, json=patch).status_code == 422


def test_yard_fixed_fee_is_not_zero_hourly_rent(api_env):
    client, db = api_env.client, api_env.db
    owner = auth_headers_for(seed_user(db, display_name="Organizer", email="org@example.org"))
    player = auth_headers_for(seed_user(db, display_name="Player", email="other@example.org"))
    payload = dict(start_at=_future_iso(), organizer_plays=True, entry_fee=125, is_public=True)
    created = client.post("/games", json=payload, headers=owner)
    assert created.is_success, created.text
    path = "/games/" + created.json()["id"]
    assert client.post(path + "/join", headers=player).is_success
    assert client.post("/admin" + path + "/finish", json={}, headers=owner).is_success
    result = client.post("/admin" + path + "/payment/start", headers=owner, json={
        "duration_minutes": 90, "card_number": "4149 4999 0000 1111", "card_recipient": "Organizer",
    })
    assert result.is_success, result.text
    assert result.json()["price_per_player"] == 125
    assert result.json()["total_cost"] == 250


def test_yard_lower_capacity_retains_players_and_pending_fee_blocks_collection(api_env):
    client, db = api_env.client, api_env.db
    owner, first, second = [
        auth_headers_for(seed_user(db, display_name=name, email=f"{name}@example.org"))
        for name in ("Owner", "First", "Second")
    ]
    created = client.post("/games", headers=owner, json={
        "start_at": _future_iso(), "entry_fee": None, "is_public": True,
        "max_players": 3, "reserve_limit": 0, "organizer_plays": True,
    })
    assert created.is_success, created.text
    path = "/games/" + created.json()["id"]
    for player in (first, second):
        assert client.post(path + "/join", headers=player).is_success
    before = client.get(path, headers=owner).json()
    patch = client.patch("/admin" + path, headers=owner, json={
        "max_players": 2, "target_players": 2, "expected_version": before["join_version"],
    })
    assert patch.is_success, patch.text
    after = client.get(path, headers=owner).json()
    assert after["confirmed_count"] == 2 and after["reserve_count"] == 1
    assert {p["id"] for p in before["participants"]} == {p["id"] for p in after["participants"]}
    assert client.post("/admin" + path + "/finish", headers=owner, json={}).is_success
    response = client.post("/admin" + path + "/payment/start", headers=owner, json={"hourly_rate": 0})
    assert response.status_code == 409, response.text
    assert client.get(path, headers=owner).json()["status"] == "finished"
