from datetime import datetime, timedelta, timezone
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from bson import ObjectId
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient

from app.api.auth import create_access_token
from app.config.settings import get_settings


@pytest.fixture
def app():
    from app.api.routers.admin import router as admin_router
    from app.api.routers.auth import router as auth_router
    from app.api.routers.games import router as games_router

    application = FastAPI()
    application.include_router(auth_router, prefix="/api/auth")
    application.include_router(games_router, prefix="/api/games")
    application.include_router(admin_router, prefix="/api/admin")
    return application


@pytest.fixture(autouse=True)
def isolate_admin_ids(monkeypatch):
    monkeypatch.setenv("ADMIN_TELEGRAM_IDS", "999")
    get_settings.cache_clear()


def _make_token(telegram_id: int, first_name: str, role: str = "player") -> str:
    return create_access_token(
        {
            "sub": str(telegram_id),
            "telegram_id": telegram_id,
            "first_name": first_name,
            "username": f"user_{telegram_id}",
            "role": role,
        },
        secret=get_settings().jwt_secret,
    )


@pytest.fixture
def owner_token():
    return _make_token(100, "Owner", "player")


@pytest.fixture
def co_org_token():
    return _make_token(200, "CoOrg", "player")


@pytest.fixture
def player_token():
    return _make_token(300, "Player", "player")


@pytest.fixture
def admin_token():
    return _make_token(999, "SuperAdmin", "admin")


@pytest.mark.asyncio
async def test_regular_user_can_create_game_and_hits_active_limit(app, owner_token):
    future_iso = (datetime.now(timezone.utc) + timedelta(days=2)).isoformat()
    created_id = ObjectId("6724123456789abcdef01234")
    personal_loc = {
        "title": "Арена 100",
        "address": "ул. Спортивная, 1",
        "latitude": 50.45,
        "longitude": 30.52,
    }

    db = MagicMock()
    with patch("app.api.routers.admin.get_db", return_value=db), \
         patch("app.api.routers.admin.GameRepository") as game_cls, \
         patch("app.api.routers.admin.UserRepository") as user_cls, \
         patch("app.api.routers.admin.SettingsRepository") as settings_cls:
        game_repo = MagicMock()
        game_repo.count_active_by_owner = AsyncMock(side_effect=[0, 5])
        game_repo.create_game = AsyncMock(return_value={"_id": created_id})
        game_cls.return_value = game_repo

        user_repo = MagicMock()
        user_repo.get_default_location = AsyncMock(return_value=personal_loc)
        user_cls.return_value = user_repo

        settings_repo = MagicMock()
        settings_repo.get_default_location = AsyncMock(return_value=None)
        settings_cls.return_value = settings_repo

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res_ok = await client.post(
                "/api/admin/games",
                json={"title": "Закрытая игра", "start_at": future_iso, "is_public": False},
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert res_ok.status_code == 200
            assert res_ok.json() == {"id": str(created_id), "status": "created"}
            game_repo.create_game.assert_awaited_once()
            call_kwargs = game_repo.create_game.call_args.kwargs
            assert call_kwargs["created_by"] == 100
            assert call_kwargs["is_public"] is False
            assert call_kwargs["location"] == personal_loc

            res_limit = await client.post(
                "/api/admin/games",
                json={"title": "Лишняя игра", "start_at": future_iso, "is_public": False},
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert res_limit.status_code == 400


@pytest.mark.asyncio
async def test_non_manager_gets_403_on_manage_endpoints(app, player_token):
    gid = "6724123456789abcdef01234"
    game_doc = {
        "_id": ObjectId(gid),
        "title": "Матч",
        "status": "finished",
        "created_by": 100,
        "co_organizers": [200],
        "is_public": False,
    }
    db = MagicMock()
    with patch("app.api.routers.admin.get_db", return_value=db), \
         patch("app.api.routers.admin.GameRepository") as game_cls:
        game_cls.return_value.get = AsyncMock(return_value=game_doc)
        headers = {"Authorization": f"Bearer {player_token}"}

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r_patch = await client.patch(
                f"/api/admin/games/{gid}",
                json={"title": "Взлом"},
                headers=headers,
            )
            r_cancel = await client.post(
                f"/api/admin/games/{gid}/cancel",
                json={"reason": "test"},
                headers=headers,
            )
            r_finish = await client.post(
                f"/api/admin/games/{gid}/finish",
                json={"finish_note": "done"},
                headers=headers,
            )
            r_pay = await client.post(
                f"/api/admin/games/{gid}/payment/start",
                json={"duration_minutes": 90},
                headers=headers,
            )
            assert r_patch.status_code == 403
            assert r_cancel.status_code == 403
            assert r_finish.status_code == 403
            assert r_pay.status_code == 403


@pytest.mark.asyncio
async def test_owner_and_co_organizer_permissions_split(app, owner_token, co_org_token):
    gid = "6724123456789abcdef01234"
    pid = "6724123456789abcdef09999"
    game_state = {
        "_id": ObjectId(gid),
        "title": "Матч",
        "status": "payment_collection",
        "created_by": 100,
        "co_organizers": [200],
        "is_public": False,
        "max_players": 15,
    }

    db = MagicMock()
    db.games.update_one = AsyncMock(return_value=MagicMock(matched_count=1))

    with patch("app.api.routers.admin.get_db", return_value=db), \
         patch("app.api.routers.games.get_db", return_value=db), \
         patch("app.api.routers.admin.GameRepository") as admin_game_cls, \
         patch("app.api.routers.games.GameRepository") as games_game_cls, \
         patch("app.api.routers.games.PaymentRepository") as pay_cls, \
         patch("app.api.routers.admin.trigger_sync"), \
         patch("app.api.routers.games.trigger_sync"), \
         patch("app.api.routers.games.get_bot", return_value=None):
        game_repo = MagicMock()
        game_repo.get = AsyncMock(side_effect=lambda _: dict(game_state))
        game_repo.add_co_organizer = AsyncMock(return_value=True)
        game_repo.remove_co_organizer = AsyncMock(return_value=True)
        game_repo.transfer_ownership = AsyncMock(
            return_value={**game_state, "created_by": 200, "co_organizers": [100]}
        )
        admin_game_cls.return_value = game_repo
        games_game_cls.return_value = game_repo

        pay_repo = MagicMock()
        pay_repo.mark_by_participant_id = AsyncMock(return_value=True)
        pay_cls.return_value = pay_repo

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # Co-organizer can edit game and mark not_played
            r_patch = await client.patch(
                f"/api/admin/games/{gid}",
                json={"is_public": True},
                headers={"Authorization": f"Bearer {co_org_token}"},
            )
            assert r_patch.status_code == 200

            r_not_played = await client.post(
                f"/api/games/{gid}/payment/status",
                json={"participant_id": pid, "status": "not_played"},
                headers={"Authorization": f"Bearer {co_org_token}"},
            )
            assert r_not_played.status_code == 200
            assert pay_repo.mark_by_participant_id.call_args.kwargs["is_admin"] is True

            # Co-organizer cannot manage co-organizers or transfer ownership
            r_co_add_forbidden = await client.post(
                f"/api/admin/games/{gid}/co-organizers",
                json={"telegram_id": 205},
                headers={"Authorization": f"Bearer {co_org_token}"},
            )
            assert r_co_add_forbidden.status_code == 403

            r_co_del_forbidden = await client.delete(
                f"/api/admin/games/{gid}/co-organizers/205",
                headers={"Authorization": f"Bearer {co_org_token}"},
            )
            assert r_co_del_forbidden.status_code == 403

            r_transfer_forbidden = await client.post(
                f"/api/admin/games/{gid}/transfer-ownership",
                json={"new_owner_telegram_id": 200},
                headers={"Authorization": f"Bearer {co_org_token}"},
            )
            assert r_transfer_forbidden.status_code == 403

            # Owner adds co-organizer 205 -> 200
            r_add = await client.post(
                f"/api/admin/games/{gid}/co-organizers",
                json={"telegram_id": 205},
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_add.status_code == 200
            game_repo.add_co_organizer.assert_awaited_with(gid, 205, max_co_organizers=5)

            # Owner adding self -> 400
            r_add_self = await client.post(
                f"/api/admin/games/{gid}/co-organizers",
                json={"telegram_id": 100},
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_add_self.status_code == 400

            # Owner adding when 5 co-organizers already present -> 400
            game_state["co_organizers"] = [200, 201, 202, 203, 204]
            r_add_limit = await client.post(
                f"/api/admin/games/{gid}/co-organizers",
                json={"telegram_id": 205},
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_add_limit.status_code == 400

            # Owner removes co-organizer -> 200
            r_del = await client.delete(
                f"/api/admin/games/{gid}/co-organizers/204",
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_del.status_code == 200
            game_repo.remove_co_organizer.assert_awaited_with(gid, 204)

            # Owner transfers ownership to 200 -> 200
            r_transfer = await client.post(
                f"/api/admin/games/{gid}/transfer-ownership",
                json={"new_owner_telegram_id": 200},
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_transfer.status_code == 200
            assert r_transfer.json()["created_by"] == 200
            assert 100 in r_transfer.json()["co_organizers"]


@pytest.mark.asyncio
async def test_games_list_scopes_public_my_all(app, owner_token, player_token, admin_token):
    public_game = {
        "_id": ObjectId("6724123456789abcdef00001"),
        "title": "Публичная игра",
        "start_at": datetime.now(timezone.utc) + timedelta(days=1),
        "status": "registration_open",
        "max_players": 15,
        "created_by": 500,
        "co_organizers": [],
        "is_public": True,
    }
    private_my_game = {
        "_id": ObjectId("6724123456789abcdef00002"),
        "title": "Приватная игра 100",
        "start_at": datetime.now(timezone.utc) + timedelta(days=2),
        "status": "registration_open",
        "max_players": 15,
        "created_by": 100,
        "co_organizers": [],
        "is_public": False,
    }
    foreign_private_game = {
        "_id": ObjectId("6724123456789abcdef00003"),
        "title": "Чужая приватная",
        "start_at": datetime.now(timezone.utc) + timedelta(days=3),
        "status": "registration_open",
        "max_players": 15,
        "created_by": 777,
        "co_organizers": [],
        "is_public": False,
    }

    db = MagicMock()
    db.participants.distinct = AsyncMock(return_value=[public_game["_id"]])

    with patch("app.api.routers.games.get_db", return_value=db), \
         patch("app.api.routers.games.GameRepository") as game_cls, \
         patch("app.api.routers.games.ParticipantRepository") as part_cls:
        game_repo = MagicMock()
        game_repo.list_active_public = AsyncMock(return_value=[public_game])
        game_repo.list_active_by_user = AsyncMock(return_value=[private_my_game, public_game])
        game_repo.list_active_games = AsyncMock(
            return_value=[public_game, private_my_game, foreign_private_game]
        )
        game_cls.return_value = game_repo

        part_repo = MagicMock()
        part_repo.count_confirmed = AsyncMock(return_value=5)
        part_repo.list_by_game = AsyncMock(return_value=[])
        part_cls.return_value = part_repo

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r_pub = await client.get("/api/games?scope=public")
            assert r_pub.status_code == 200
            assert [g["id"] for g in r_pub.json()] == [str(public_game["_id"])]
            assert r_pub.json()[0]["is_public"] is True

            r_my_unauth = await client.get("/api/games?scope=my")
            assert r_my_unauth.status_code == 401

            r_my_auth = await client.get(
                "/api/games?scope=my",
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_my_auth.status_code == 200
            my_ids = [g["id"] for g in r_my_auth.json()]
            assert str(private_my_game["_id"]) in my_ids
            assert str(public_game["_id"]) in my_ids
            assert str(foreign_private_game["_id"]) not in my_ids

            r_all_player = await client.get(
                "/api/games?scope=all",
                headers={"Authorization": f"Bearer {player_token}"},
            )
            assert r_all_player.status_code == 403

            r_all_admin = await client.get(
                "/api/games?scope=all",
                headers={"Authorization": f"Bearer {admin_token}"},
            )
            assert r_all_admin.status_code == 200
            assert len(r_all_admin.json()) == 3


@pytest.mark.asyncio
async def test_game_detail_flags_and_private_card_isolation(
    app, owner_token, co_org_token, player_token
):
    gid = "6724123456789abcdef01234"
    finished_game = {
        "_id": ObjectId(gid),
        "title": "Приватный матч",
        "status": "finished",
        "hourly_rate": 600,
        "max_players": 15,
        "created_by": 100,
        "co_organizers": [200],
        "is_public": False,
        "messages": [],
    }
    personal_cards = {
        100: {"card_number": "4111 1111 1111 0100", "recipient": "Владелец 100"},
        200: {"card_number": "4111 1111 1111 0200", "recipient": "Соорг 200"},
    }

    db = MagicMock()
    db.games.update_one = AsyncMock(return_value=MagicMock(matched_count=1))

    with patch("app.api.routers.games.get_db", return_value=db), \
         patch("app.api.routers.admin.get_db", return_value=db), \
         patch("app.api.routers.games.GameRepository") as games_repo_cls, \
         patch("app.api.routers.admin.GameRepository") as admin_repo_cls, \
         patch("app.api.routers.games.ParticipantRepository") as games_part_cls, \
         patch("app.api.routers.admin.ParticipantRepository") as admin_part_cls, \
         patch("app.api.routers.games.PaymentRepository") as games_pay_cls, \
         patch("app.api.routers.admin.PaymentRepository") as admin_pay_cls, \
         patch("app.api.routers.games.UserRepository") as games_user_cls, \
         patch("app.api.routers.admin.UserRepository") as admin_user_cls, \
         patch("app.api.routers.games.SettingsRepository") as games_set_cls, \
         patch("app.api.routers.admin.SettingsRepository") as admin_set_cls, \
         patch("app.api.routers.admin.trigger_sync"), \
         patch("app.api.routers.admin.get_bot", return_value=None):
        game_repo = MagicMock()
        game_repo.get_by_id = AsyncMock(return_value=finished_game)
        game_repo.get = AsyncMock(return_value=finished_game)
        games_repo_cls.return_value = game_repo
        admin_repo_cls.return_value = game_repo

        part_repo = MagicMock()
        part_repo.list_by_game = AsyncMock(return_value=[{"_id": ObjectId(), "telegram_id": 300, "status": "confirmed"}])
        games_part_cls.return_value = part_repo
        admin_part_cls.return_value = part_repo

        pay_repo = MagicMock()
        pay_repo.list_by_game = AsyncMock(return_value=[])
        pay_repo.ensure_for_game = AsyncMock()
        games_pay_cls.return_value = pay_repo
        admin_pay_cls.return_value = pay_repo

        user_repo = MagicMock()
        user_repo.get_default_payment_details = AsyncMock(
            side_effect=lambda uid: personal_cards.get(uid, {"card_number": "", "recipient": ""})
        )
        user_repo.set_default_payment_details = AsyncMock()
        games_user_cls.return_value = user_repo
        admin_user_cls.return_value = user_repo

        settings_repo = MagicMock()
        settings_repo.get_default_payment_details = AsyncMock(
            return_value={"card_number": "9999 8888 7777 6666", "recipient": "Супер Админ"}
        )
        settings_repo.set_default_payment_details = AsyncMock()
        games_set_cls.return_value = settings_repo
        admin_set_cls.return_value = settings_repo

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # 1. Regular player sees can_manage=False, is_owner=False, empty card
            r_player = await client.get(
                f"/api/games/{gid}",
                headers={"Authorization": f"Bearer {player_token}"},
            )
            assert r_player.status_code == 200
            d_player = r_player.json()
            assert d_player["can_manage"] is False
            assert d_player["is_owner"] is False
            assert d_player["payment_details"] == {"card_number": "", "recipient": ""}

            # 2. Regular owner sees can_manage=True, is_owner=True and THEIR OWN personal card
            r_owner = await client.get(
                f"/api/games/{gid}",
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_owner.status_code == 200
            d_owner = r_owner.json()
            assert d_owner["can_manage"] is True
            assert d_owner["is_owner"] is True
            assert d_owner["payment_details"] == personal_cards[100]

            # 3. Co-organizer sees can_manage=True, is_owner=False and their own card
            r_co = await client.get(
                f"/api/games/{gid}",
                headers={"Authorization": f"Bearer {co_org_token}"},
            )
            assert r_co.status_code == 200
            d_co = r_co.json()
            assert d_co["can_manage"] is True
            assert d_co["is_owner"] is False
            assert d_co["payment_details"] == personal_cards[200]

            # Global settings card was never touched for regular users
            settings_repo.get_default_payment_details.assert_not_awaited()

            # 4. Regular owner starts payment with a new card -> saves to UserRepository ONLY
            r_start_pay = await client.post(
                f"/api/admin/games/{gid}/payment/start",
                json={
                    "duration_minutes": 90,
                    "card_number": "5555 4444 3333 2222",
                    "card_recipient": "Новая Карта 100",
                },
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_start_pay.status_code == 200
            user_repo.set_default_payment_details.assert_awaited_once_with(
                100, "5555 4444 3333 2222", "Новая Карта 100"
            )
            settings_repo.set_default_payment_details.assert_not_awaited()


@pytest.mark.asyncio
async def test_publish_rejects_foreign_chat_with_403(app, owner_token):
    gid = "6724123456789abcdef01234"
    game_doc = {
        "_id": ObjectId(gid),
        "title": "Матч",
        "status": "registration_open",
        "created_by": 100,
        "co_organizers": [],
        "messages": [],
    }
    db = MagicMock()
    bot = MagicMock()

    with patch("app.api.routers.admin.get_db", return_value=db), \
         patch("app.api.routers.admin.get_bot", return_value=bot), \
         patch("app.api.routers.admin.GameRepository") as game_cls, \
         patch("app.api.routers.admin.list_accessible_chats", new_callable=AsyncMock) as mock_list_chats, \
         patch("app.api.routers.admin.verify_user_can_publish_to_chat", new_callable=AsyncMock) as mock_verify, \
         patch("app.services.rich_message.send_game_message", new_callable=AsyncMock) as mock_send:
        game_cls.return_value.get = AsyncMock(return_value=game_doc)
        mock_list_chats.return_value = [{"chat_id": -1001, "title": "Своя группа", "type": "supergroup"}]
        mock_verify.return_value = False

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r_chats = await client.get(
                "/api/admin/chats",
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_chats.status_code == 200
            assert r_chats.json() == [{"chat_id": -1001, "title": "Своя группа", "type": "supergroup"}]
            mock_list_chats.assert_awaited_once_with(bot, db, 100, user_role="player")

            r_pub = await client.post(
                f"/api/admin/games/{gid}/publish",
                json={"chat_ids": [-9999]},
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_pub.status_code == 403
            mock_verify.assert_awaited_once_with(bot, db, 100, -9999, user_role="player")
            mock_send.assert_not_called()


@pytest.mark.asyncio
async def test_require_game_manager_and_owner_validation_errors():
    from fastapi import HTTPException
    from app.api.dependencies import require_game_manager, require_game_owner

    user = {"telegram_id": 100, "role": "player"}

    with pytest.raises(HTTPException) as exc_bad:
        await require_game_manager("not-an-object-id", user)
    assert exc_bad.value.status_code == 400

    with pytest.raises(HTTPException) as exc_bad_owner:
        await require_game_owner("not-an-object-id", user)
    assert exc_bad_owner.value.status_code == 400

    gid = "6724123456789abcdef01234"
    with patch("app.api.dependencies.get_db", return_value=MagicMock()), \
         patch("app.api.dependencies.GameRepository") as game_cls:
        game_cls.return_value.get = AsyncMock(return_value=None)

        with pytest.raises(HTTPException) as exc_404:
            await require_game_manager(gid, user)
        assert exc_404.value.status_code == 404

        with pytest.raises(HTTPException) as exc_404_owner:
            await require_game_owner(gid, user)
        assert exc_404_owner.value.status_code == 404

        game_cls.return_value.get = AsyncMock(
            return_value={"_id": ObjectId(gid), "created_by": 999, "co_organizers": [100]}
        )
        u, g = await require_game_manager(gid, user)
        assert u == user
        assert g["created_by"] == 999

        with pytest.raises(HTTPException) as exc_403_owner:
            await require_game_owner(gid, user)
        assert exc_403_owner.value.status_code == 403


@pytest.mark.asyncio
async def test_games_list_default_scope_and_super_admin_card_fallback(
    app, owner_token, admin_token
):
    gid = "6724123456789abcdef01234"
    public_game = {
        "_id": ObjectId("6724123456789abcdef00001"),
        "title": "Публичная игра",
        "start_at": datetime.now(timezone.utc) + timedelta(days=1),
        "status": "registration_open",
        "max_players": 15,
        "created_by": 500,
        "co_organizers": [],
        "is_public": True,
    }
    my_private_game = {
        "_id": ObjectId(gid),
        "title": "Личная игра",
        "start_at": datetime.now(timezone.utc) + timedelta(days=2),
        "status": "finished",
        "max_players": 15,
        "hourly_rate": 600,
        "created_by": 100,
        "co_organizers": [],
        "is_public": False,
        "messages": [],
    }
    other_private_game = {
        "_id": ObjectId("6724123456789abcdef00009"),
        "title": "Другая приватная",
        "start_at": datetime.now(timezone.utc) + timedelta(days=3),
        "status": "registration_open",
        "max_players": 15,
        "created_by": 888,
        "co_organizers": [],
        "is_public": False,
    }

    db = MagicMock()
    db.participants.distinct = AsyncMock(return_value=[])

    with patch("app.api.routers.games.get_db", return_value=db), \
         patch("app.api.routers.games.GameRepository") as game_cls, \
         patch("app.api.routers.games.ParticipantRepository") as part_cls, \
         patch("app.api.routers.games.PaymentRepository") as pay_cls, \
         patch("app.api.routers.games.UserRepository") as user_cls, \
         patch("app.api.routers.games.SettingsRepository") as set_cls:
        game_repo = MagicMock()
        game_repo.list_active_public = AsyncMock(return_value=[public_game])
        game_repo.list_active_by_user = AsyncMock(return_value=[my_private_game])
        game_repo.list_active_games = AsyncMock(
            return_value=[public_game, my_private_game, other_private_game]
        )
        game_repo.get_by_id = AsyncMock(return_value=my_private_game)
        game_cls.return_value = game_repo

        part_repo = MagicMock()
        part_repo.count_confirmed = AsyncMock(return_value=2)
        part_repo.list_by_game = AsyncMock(return_value=[])
        part_cls.return_value = part_repo

        pay_cls.return_value.list_by_game = AsyncMock(return_value=[])
        user_cls.return_value.get_default_payment_details = AsyncMock(
            return_value={"card_number": "", "recipient": ""}
        )
        set_cls.return_value.get_default_payment_details = AsyncMock(
            return_value={"card_number": "9999 8888 7777 6666", "recipient": "Глобал"}
        )

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            # scope=None anonymous -> public only
            r_anon = await client.get("/api/games")
            assert r_anon.status_code == 200
            assert [g["id"] for g in r_anon.json()] == [str(public_game["_id"])]

            # scope=None regular user -> public + own merged without duplicates
            r_user = await client.get(
                "/api/games",
                headers={"Authorization": f"Bearer {owner_token}"},
            )
            assert r_user.status_code == 200
            assert {g["id"] for g in r_user.json()} == {
                str(public_game["_id"]),
                str(my_private_game["_id"]),
            }

            # scope=None super-admin -> all active games
            r_admin = await client.get(
                "/api/games",
                headers={"Authorization": f"Bearer {admin_token}"},
            )
            assert r_admin.status_code == 200
            assert len(r_admin.json()) == 3

            # Super-admin gets fallback to SettingsRepository in GET /api/games/{id}
            r_detail_admin = await client.get(
                f"/api/games/{gid}",
                headers={"Authorization": f"Bearer {admin_token}"},
            )
            assert r_detail_admin.status_code == 200
            assert r_detail_admin.json()["payment_details"] == {
                "card_number": "9999 8888 7777 6666",
                "recipient": "Глобал",
            }
