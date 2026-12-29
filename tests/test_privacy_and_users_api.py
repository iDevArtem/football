import json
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
from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.repositories.users import UserRepository


JWT_SECRET = "test-jwt-secret-key-at-least-32-chars-long"
BOT_TOKEN = "123456789:ABCdefGHIjklMNOpqrSTUvwxYZ"


class InMemoryCollection:
    """Async MongoDB collection double supporting filters, sort, and unique indexes."""

    def __init__(self, unique_fields: tuple[str | tuple[str, ...], ...] = ()):
        self.docs: list[dict] = []
        self.unique_fields = unique_fields

    def _matches(self, doc: dict, flt: dict) -> bool:
        for key, val in flt.items():
            if key == "$or":
                if not any(self._matches(doc, sub) for sub in val):
                    return False
                continue
            doc_val = doc.get(key)
            if isinstance(val, dict):
                if "$in" in val:
                    if isinstance(doc_val, list):
                        if not any(item in val["$in"] for item in doc_val):
                            return False
                    elif doc_val not in val["$in"]:
                        return False
                if "$ne" in val and doc_val == val["$ne"]:
                    return False
            else:
                if isinstance(doc_val, list):
                    if val not in doc_val and doc_val != val:
                        return False
                elif doc_val != val:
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
                    raise DuplicateKeyError(f"Duplicate key on {fields}")

    async def insert_one(self, doc: dict):
        stored = dict(doc)
        if "_id" not in stored:
            stored["_id"] = ObjectId()
        self._check_unique(stored)
        self.docs.append(stored)
        doc["_id"] = stored["_id"]
        return SimpleNamespace(inserted_id=stored["_id"])

    async def find_one(self, flt: dict):
        for doc in self.docs:
            if self._matches(doc, flt):
                return dict(doc)
        return None

    def find(self, flt: dict):
        matched = [dict(doc) for doc in self.docs if self._matches(doc, flt)]

        class _Cursor:
            def __init__(self, items):
                self._items = items
                self._idx = 0

            def sort(self, key_or_list, direction=1):
                if isinstance(key_or_list, str):
                    self._items.sort(
                        key=lambda d: (d.get(key_or_list) is None, d.get(key_or_list)),
                        reverse=(direction == -1),
                    )
                return self

            def __aiter__(self):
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
            return SimpleNamespace(matched_count=0, modified_count=0, upserted_id=None)
        candidate = dict(target)
        candidate.update(update.get("$set", {}))
        self._check_unique(candidate, exclude_id=target["_id"])
        target.update(update.get("$set", {}))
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
            return None
        before = dict(target)
        candidate = dict(target)
        candidate.update(update.get("$set", {}))
        self._check_unique(candidate, exclude_id=target["_id"])
        target.update(update.get("$set", {}))
        return dict(target) if return_document == ReturnDocument.AFTER else before


def make_fake_db():
    return SimpleNamespace(
        users=InMemoryCollection(unique_fields=("email", "google_id", "telegram_id")),
        clubs=InMemoryCollection(unique_fields=("slug",)),
        club_memberships=InMemoryCollection(unique_fields=(("club_id", "user_id"),)),
    )


def make_test_settings() -> Settings:
    return Settings(
        bot_token=BOT_TOKEN,
        bot_username="mini_football_robot",
        webapp_url="https://football.idev.wtf",
        jwt_secret=JWT_SECRET,
        admin_telegram_ids="999",
        allow_insecure_defaults=True,
    )


@pytest.fixture
def users_api_env():
    fake_db = make_fake_db()
    test_settings = make_test_settings()
    app.dependency_overrides[get_settings] = lambda: test_settings
    with (
        patch("app.db.mongo.get_db", return_value=fake_db),
        patch("app.api.dependencies.get_db", return_value=fake_db),
    ):
        client = TestClient(app)
        yield client, fake_db, test_settings
    app.dependency_overrides.clear()


def _auth_header(user_doc: dict) -> dict[str, str]:
    token = create_access_token(
        user_doc["_id"],
        bool(user_doc.get("is_super_admin", False)),
        JWT_SECRET,
    )
    return {"Authorization": f"Bearer {token}"}


@pytest.mark.asyncio
async def test_private_organizer_defaults_and_notifications_update_independently(users_api_env):
    client, fake_db, _ = users_api_env
    repo = UserRepository(fake_db)
    user = await repo.create_email_user(
        email="owner@example.invalid", password_hash="hashed", display_name="Игрок"
    )
    headers = _auth_header(user)
    path = "/users/me/profile"
    card = {"card_number": "0000 0000 0000 0000", "recipient": "Игрок"}
    field = {"title": "Поле", "address": "Парк", "latitude": 0, "longitude": 32.2}
    for key, value in (
        ("default_payment_details", card),
        ("default_location", field),
        ("notify_dm_games", False),
    ):
        response = client.patch(path, headers=headers, json={key: value})
        assert response.status_code == 200
        assert response.json()[key] == value

    bad = client.patch(path, headers=headers, json={"default_location": {**field, "latitude": 91}})
    assert bad.status_code == 422
    assert await repo.get_default_location(user["_id"]) == field
    assert await repo.get_default_payment_details(user["_id"]) == card
    profile = client.get(path, headers=headers).json()
    assert profile["default_location"] == field
    assert profile["default_payment_details"] == card
    assert profile["notify_dm_games"] is False
    auth = client.get("/auth/me", headers=headers)
    assert auth.status_code == 200
    assert not {"default_location", "default_payment_details"}.intersection(auth.json())

    empty = {"card_number": "", "recipient": ""}
    cleared = client.patch(path, headers=headers, json={"default_payment_details": empty}).json()
    assert cleared["default_payment_details"] == empty
    assert cleared["default_location"] == field
    cleared = client.patch(path, headers=headers, json={"default_location": None}).json()
    assert cleared["default_location"] is None
    assert cleared["notify_dm_games"] is False


@pytest.mark.asyncio
async def test_profile_position_validation_rejects_duplicate_and_overflow(users_api_env):
    client, fake_db, _ = users_api_env
    user_repo = UserRepository(fake_db)
    user = await user_repo.create_email_user(
        email="gk@example.com",
        password_hash="hashed",
        display_name="Андрей Вратарь",
    )
    headers = _auth_header(user)

    # Duplicate between primary and secondary -> 422
    res_dup = client.patch(
        "/users/me/profile",
        headers=headers,
        json={
            "player_profile": {
                "primary_position": "GK",
                "secondary_positions": ["GK", "DEF"],
            }
        },
    )
    assert res_dup.status_code == 422

    # More than 3 secondary positions -> 422
    res_overflow = client.patch(
        "/users/me/profile",
        headers=headers,
        json={
            "player_profile": {
                "primary_position": None,
                "secondary_positions": ["GK", "DEF", "MID", "FWD"],
            }
        },
    )
    assert res_overflow.status_code == 422

    # Duplicate inside secondary_positions -> 422
    res_inner_dup = client.patch(
        "/users/me/profile",
        headers=headers,
        json={
            "player_profile": {
                "primary_position": "GK",
                "secondary_positions": ["DEF", "DEF"],
            }
        },
    )
    assert res_inner_dup.status_code == 422

    # Invalid position / preferred_foot / coach experience_years -> 422
    assert (
        client.patch(
            "/users/me/profile",
            headers=headers,
            json={"player_profile": {"primary_position": "ST"}},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/users/me/profile",
            headers=headers,
            json={"player_profile": {"preferred_foot": "middle"}},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/users/me/profile",
            headers=headers,
            json={"coach_profile": {"experience_years": 99}},
        ).status_code
        == 422
    )

    # Ensure none of the invalid requests mutated DB
    stored_before = await user_repo.get_by_id(user["_id"])
    assert stored_before["player_profile"]["primary_position"] is None
    assert stored_before["player_profile"]["secondary_positions"] == []

    # Valid update -> 200 and persisted
    res_ok = client.patch(
        "/users/me/profile",
        headers=headers,
        json={
            "display_name": "Андрей П.",
            "city": "Киев",
            "bio": "Играю в воротах по вторникам",
            "notify_dm_games": False,
            "player_profile": {
                "primary_position": "GK",
                "secondary_positions": ["DEF"],
                "preferred_foot": "right",
            },
            "coach_profile": {
                "specialization": "Вратари",
                "experience_years": 5,
                "bio": "Тренирую 5 лет",
            },
        },
    )
    assert res_ok.status_code == 200
    body = res_ok.json()
    assert body["display_name"] == "Андрей П."
    assert body["city"] == "Киев"
    assert body["notify_dm_games"] is False
    assert body["player_profile"] == {
        "primary_position": "GK",
        "secondary_positions": ["DEF"],
        "preferred_foot": "right",
    }
    assert body["coach_profile"] == {
        "specialization": "Вратари",
        "experience_years": 5,
        "bio": "Тренирую 5 лет",
    }

    # Partial update conflicting with persisted primary_position -> 422 without mutation
    res_partial_conflict = client.patch(
        "/users/me/profile",
        headers=headers,
        json={"player_profile": {"secondary_positions": ["GK", "MID"]}},
    )
    assert res_partial_conflict.status_code == 422

    # GET /users/me/profile returns persisted values
    res_get = client.get("/users/me/profile", headers=headers)
    assert res_get.status_code == 200
    fetched = res_get.json()
    assert fetched["player_profile"]["primary_position"] == "GK"
    assert fetched["player_profile"]["secondary_positions"] == ["DEF"]
    assert "default_payment_details" in fetched
    assert "default_location" in fetched

    # 3 secondary positions (max allowed) with primary_position=None -> 200
    res_max = client.patch(
        "/users/me/profile",
        headers=headers,
        json={
            "player_profile": {
                "primary_position": None,
                "secondary_positions": ["GK", "DEF", "MID"],
            }
        },
    )
    assert res_max.status_code == 200
    assert res_max.json()["player_profile"]["secondary_positions"] == ["GK", "DEF", "MID"]

    # Blank display_name and invalid coordinates -> 422
    assert (
        client.patch(
            "/users/me/profile",
            headers=headers,
            json={"display_name": "   "},
        ).status_code
        == 422
    )
    assert (
        client.patch(
            "/users/me/profile",
            headers=headers,
            json={
                "default_location": {
                    "title": "Bad",
                    "address": "",
                    "latitude": 95.0,
                    "longitude": 30.5,
                }
            },
        ).status_code
        == 422
    )

    # Valid payment details and default location -> 200, then clear location with null
    res_pay_loc = client.patch(
        "/users/me/profile",
        headers=headers,
        json={
            "default_payment_details": {"card_number": "4149 0000", "recipient": "Андрей"},
            "default_location": {
                "title": "Поле Подол",
                "address": "ул. Примерная 1",
                "latitude": 50.46,
                "longitude": 30.51,
            },
        },
    )
    assert res_pay_loc.status_code == 200
    assert res_pay_loc.json()["default_payment_details"] == {
        "card_number": "4149 0000",
        "recipient": "Андрей",
    }
    assert res_pay_loc.json()["default_location"]["title"] == "Поле Подол"

    res_clear_loc = client.patch(
        "/users/me/profile",
        headers=headers,
        json={"default_location": None},
    )
    assert res_clear_loc.status_code == 200
    assert res_clear_loc.json()["default_location"] is None


@pytest.mark.asyncio
async def test_get_user_profile_privacy_matrix(users_api_env):
    client, fake_db, _ = users_api_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    target = await user_repo.create_email_user(
        email="secret@example.com",
        password_hash="super-secret-hash",
        display_name="Максим Цель",
    )
    await user_repo.link_google(target["_id"], google_id="google-secret-123", email="secret@example.com")
    await user_repo.link_telegram(target["_id"], telegram_id=555777, telegram_username="maksim_secret")
    await user_repo.update_profile(
        target["_id"],
        {
            "city": "Киев",
            "bio": "Центр поля",
            "player_profile": {
                "primary_position": "MID",
                "secondary_positions": ["FWD"],
                "preferred_foot": "both",
            },
            "coach_profile": {
                "specialization": "Тактика",
                "experience_years": 3,
                "bio": "Опыт 3 года",
            },
        },
    )

    club_mate = await user_repo.create_email_user("mate@example.com", "hash", "Одноклубник")
    pending_peer = await user_repo.create_email_user("pending@example.com", "hash", "Ожидающий")
    outsider = await user_repo.create_email_user("outsider@example.com", "hash", "Чужой")
    super_admin = await user_repo.create_email_user("admin@example.com", "hash", "Суперадмин")
    await fake_db.users.update_one({"_id": super_admin["_id"]}, {"$set": {"is_super_admin": True}})
    super_admin = await user_repo.get_by_id(super_admin["_id"])

    club = await club_repo.create_club("FC Podil", created_by=target["_id"], city="Киев")
    await mem_repo.create_membership(club["_id"], target["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], club_mate["_id"], ["player"], "active", "invite")
    await mem_repo.create_membership(club["_id"], pending_peer["_id"], ["player"], "pending", "request")

    target_id_str = str(target["_id"])

    # 1. Guest -> 401
    assert client.get(f"/users/{target_id_str}").status_code == 401

    # 2. Outsider (no shared active club) -> 403
    assert client.get(f"/users/{target_id_str}", headers=_auth_header(outsider)).status_code == 403

    # 3. Pending membership in same club -> 403
    assert client.get(f"/users/{target_id_str}", headers=_auth_header(pending_peer)).status_code == 403

    # 4. Active club-mate -> 200 with safe fields only
    res_mate = client.get(f"/users/{target_id_str}", headers=_auth_header(club_mate))
    assert res_mate.status_code == 200
    data = res_mate.json()
    assert data["id"] == target_id_str
    assert data["display_name"] == "Максим Цель"
    assert data["player_profile"]["primary_position"] == "MID"
    assert data["coach_profile"]["specialization"] == "Тактика"
    assert len(data["shared_clubs"]) == 1
    assert data["shared_clubs"][0]["id"] == str(club["_id"])
    assert data["shared_clubs"][0]["name"] == "FC Podil"
    assert data["shared_clubs"][0]["roles"] == ["owner", "player"]
    for forbidden in ("email", "telegram_id", "telegram_username", "password_hash", "google_id"):
        assert forbidden not in data

    hidden = client.patch("/users/me/profile", headers=_auth_header(target), json={"show_coach": False})
    assert hidden.status_code == 200 and hidden.json()["show_coach"] is False
    assert hidden.json()["coach_profile"]["specialization"] == "Тактика"
    redacted = client.get(f"/users/{target_id_str}", headers=_auth_header(club_mate)).json()
    assert all(v is None for v in redacted["coach_profile"].values())
    assert "show_coach" not in redacted
    assert redacted["player_profile"] == data["player_profile"]
    restored = client.patch("/users/me/profile", headers=_auth_header(target), json={"show_coach": True})
    assert restored.status_code == 200
    assert client.get(f"/users/{target_id_str}", headers=_auth_header(club_mate)).json()["coach_profile"] == data["coach_profile"]

    # 5. Self -> 200
    res_self = client.get(f"/users/{target_id_str}", headers=_auth_header(target))
    assert res_self.status_code == 200
    assert res_self.json()["display_name"] == "Максим Цель"

    # 6. Super-admin (no shared club) -> 200 without sensitive fields
    res_admin = client.get(f"/users/{target_id_str}", headers=_auth_header(super_admin))
    assert res_admin.status_code == 200
    admin_data = res_admin.json()
    assert admin_data["display_name"] == "Максим Цель"
    for forbidden in ("email", "telegram_id", "telegram_username", "password_hash", "google_id"):
        assert forbidden not in admin_data

    # 7. Invalid user_id -> 400; nonexistent user_id -> 403 for non-admin, 404 for super-admin
    assert client.get("/users/not-an-object-id", headers=_auth_header(club_mate)).status_code == 400
    missing_oid = str(ObjectId())
    assert client.get(f"/users/{missing_oid}", headers=_auth_header(club_mate)).status_code == 403
    assert client.get(f"/users/{missing_oid}", headers=_auth_header(super_admin)).status_code == 404


@pytest.mark.asyncio
async def test_roster_masking_hides_outsiders_and_their_friends():
    from app.services.privacy import serialize_roster_for_viewer

    fake_db = make_fake_db()
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    viewer = await user_repo.create_email_user("viewer@example.com", "hash", "Зритель")
    club_mate = await user_repo.create_email_user("mate@example.com", "hash", "Иван Одноклубник")
    await user_repo.update_profile(
        club_mate["_id"],
        {
            "avatar_url": "https://example.com/ivan.png",
            "player_profile": {
                "primary_position": "DEF",
                "secondary_positions": ["MID"],
                "preferred_foot": "left",
            },
        },
    )
    club_mate = await user_repo.get_by_id(club_mate["_id"])

    outsider = await user_repo.create_email_user("outsider@example.com", "hash", "Олег Чужак")
    await user_repo.update_profile(
        outsider["_id"],
        {
            "avatar_url": "https://example.com/oleg.png",
            "player_profile": {
                "primary_position": "FWD",
                "secondary_positions": ["MID"],
                "preferred_foot": "right",
            },
        },
    )
    outsider = await user_repo.get_by_id(outsider["_id"])

    club = await club_repo.create_club("Club Alpha", created_by=viewer["_id"])
    await mem_repo.create_membership(club["_id"], viewer["_id"], ["player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], club_mate["_id"], ["player"], "active", "invite")

    game_id = ObjectId()
    participants = [
        {
            "_id": ObjectId(),
            "game_id": game_id,
            "type": "player",
            "user_id": club_mate["_id"],
            "display_name": "Иван Одноклубник",
            "status": "confirmed",
            "position": 1,
        },
        {
            "_id": ObjectId(),
            "game_id": game_id,
            "type": "player",
            "user_id": outsider["_id"],
            "display_name": "Олег Чужак",
            "status": "confirmed",
            "position": 2,
        },
        {
            "_id": ObjectId(),
            "game_id": game_id,
            "type": "friend",
            "user_id": None,
            "added_by_user_id": outsider["_id"],
            "display_name": "Саша",
            "status": "confirmed",
            "position": 3,
        },
    ]

    serialized = await serialize_roster_for_viewer(fake_db, participants, viewer)
    assert len(serialized) == 3

    # Slot 1: club_mate visible
    slot1 = serialized[0]
    assert slot1["is_masked"] is False
    assert slot1["display_name"] == "Иван Одноклубник"
    assert slot1["user_id"] == str(club_mate["_id"])
    assert slot1["primary_position"] == "DEF"
    assert slot1["secondary_positions"] == ["MID"]
    assert slot1["avatar_url"] == "https://example.com/ivan.png"

    # Slot 2: outsider masked as Игрок 2
    slot2 = serialized[1]
    assert slot2["is_masked"] is True
    assert slot2["display_name"] == "Игрок 2"
    assert slot2["user_id"] is None
    assert slot2["added_by_user_id"] is None
    assert slot2["primary_position"] is None
    assert slot2["secondary_positions"] == []
    assert slot2["avatar_url"] is None

    # Slot 3: friend of outsider masked as Игрок 3
    slot3 = serialized[2]
    assert slot3["is_masked"] is True
    assert slot3["display_name"] == "Игрок 3"
    assert slot3["user_id"] is None
    assert slot3["added_by_user_id"] is None
    assert slot3["primary_position"] is None
    assert slot3["secondary_positions"] == []
    assert slot3["avatar_url"] is None

    dumped = json.dumps(serialized, ensure_ascii=False)
    assert "Саша" not in dumped
    assert "Олег Чужак" not in dumped

    # Guest viewer sees all 3 slots masked
    guest_serialized = await serialize_roster_for_viewer(fake_db, participants, None)
    assert [p["display_name"] for p in guest_serialized] == ["Игрок 1", "Игрок 2", "Игрок 3"]
    assert all(p["is_masked"] is True and p["user_id"] is None for p in guest_serialized)
    assert "Иван Одноклубник" not in json.dumps(guest_serialized, ensure_ascii=False)

    # Super-admin sees everyone unmasked
    super_admin = await user_repo.create_email_user("sa@example.com", "hash", "SA")
    super_admin["is_super_admin"] = True
    sa_serialized = await serialize_roster_for_viewer(fake_db, participants, super_admin)
    assert [p["is_masked"] for p in sa_serialized] == [False, False, False]
    assert sa_serialized[1]["display_name"] == "Олег Чужак"
    assert sa_serialized[2]["display_name"] == "Саша"
    assert sa_serialized[2]["added_by_user_id"] == str(outsider["_id"])

    # Friend of visible club_mate is visible; self in roster is visible even without shared club
    participants_with_mate_friend = participants + [
        {
            "_id": ObjectId(),
            "game_id": game_id,
            "type": "friend",
            "user_id": None,
            "added_by_user_id": club_mate["_id"],
            "display_name": "Коля Друг",
            "status": "reserve",
            "position": 4,
        }
    ]
    mate_friend_res = await serialize_roster_for_viewer(
        fake_db,
        participants_with_mate_friend,
        viewer,
        users_by_id={club_mate["_id"]: club_mate},
    )
    assert mate_friend_res[3]["is_masked"] is False
    assert mate_friend_res[3]["display_name"] == "Коля Друг"
    assert mate_friend_res[3]["added_by_user_id"] == str(club_mate["_id"])

    # Outsider viewing roster sees self unmasked, club_mate masked as Игрок 1
    outsider_res = await serialize_roster_for_viewer(fake_db, participants, outsider)
    assert outsider_res[0]["is_masked"] is True
    assert outsider_res[0]["display_name"] == "Игрок 1"
    assert outsider_res[1]["is_masked"] is False
    assert outsider_res[1]["display_name"] == "Олег Чужак"
    assert outsider_res[2]["is_masked"] is False
    assert outsider_res[2]["display_name"] == "Саша"


@pytest.mark.asyncio
async def test_archived_club_does_not_grant_visibility_and_gates_added_by(users_api_env):
    from app.services.privacy import serialize_roster_for_viewer

    client, fake_db, _ = users_api_env
    user_repo = UserRepository(fake_db)
    club_repo = ClubRepository(fake_db)
    mem_repo = ClubMembershipRepository(fake_db)

    viewer = await user_repo.create_email_user("v@example.com", "hash", "Зритель")
    target = await user_repo.create_email_user("t@example.com", "hash", "Архивный Одноклубник")
    outsider = await user_repo.create_email_user("o@example.com", "hash", "Скрытый Админ")

    club = await club_repo.create_club("Archived FC", created_by=target["_id"])
    await mem_repo.create_membership(club["_id"], target["_id"], ["owner", "player"], "active", "creator")
    await mem_repo.create_membership(club["_id"], viewer["_id"], ["player"], "active", "invite")

    # Sanity check before archiving
    assert client.get(f"/users/{target['_id']}", headers=_auth_header(viewer)).status_code == 200

    # Archive the only shared club
    await club_repo.archive_club(club["_id"])

    # Profile endpoint must now deny access (403)
    assert client.get(f"/users/{target['_id']}", headers=_auth_header(viewer)).status_code == 403

    # Self still gets 200 with archived club excluded from shared_clubs
    res_self = client.get(f"/users/{target['_id']}", headers=_auth_header(target))
    assert res_self.status_code == 200
    assert res_self.json()["shared_clubs"] == []

    # Roster serialization must mask former club-mate and gate hidden added_by_user_id on visible player
    game_id = ObjectId()
    participants = [
        {
            "_id": ObjectId(),
            "game_id": game_id,
            "type": "player",
            "user_id": target["_id"],
            "display_name": "Архивный Одноклубник",
            "status": "confirmed",
            "position": 1,
        },
        {
            "_id": ObjectId(),
            "game_id": game_id,
            "type": "player",
            "user_id": viewer["_id"],
            "added_by_user_id": outsider["_id"],
            "display_name": "Зритель",
            "status": "confirmed",
            "position": 2,
        },
    ]
    serialized = await serialize_roster_for_viewer(fake_db, participants, viewer)
    assert serialized[0]["is_masked"] is True
    assert serialized[0]["display_name"] == "Игрок 1"
    assert serialized[0]["user_id"] is None
    assert "Архивный Одноклубник" not in json.dumps(serialized, ensure_ascii=False)

    # Viewer sees self unmasked, but added_by_user_id pointing to hidden outsider is redacted
    assert serialized[1]["is_masked"] is False
    assert serialized[1]["user_id"] == str(viewer["_id"])
    assert serialized[1]["added_by_user_id"] is None
