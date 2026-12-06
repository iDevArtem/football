import pytest
from unittest.mock import AsyncMock, MagicMock, patch
from bson import ObjectId
from httpx import AsyncClient, ASGITransport
from fastapi import FastAPI

from app.api.auth import create_access_token
from app.config.settings import get_settings


@pytest.fixture
def app():
    from app.api.routers.games import router as games_router
    from app.api.routers.admin import router as admin_router
    application = FastAPI()
    application.include_router(games_router, prefix="/api/games")
    application.include_router(admin_router, prefix="/api/admin")
    return application


@pytest.fixture
def player_token():
    return create_access_token(
        {"sub": "111", "telegram_id": 111, "first_name": "Ivan", "role": "player"},
        secret=get_settings().jwt_secret,
    )


@pytest.fixture
def admin_token():
    return create_access_token(
        {"sub": "999", "telegram_id": 999, "first_name": "Admin", "role": "admin"},
        secret=get_settings().jwt_secret,
    )


@pytest.mark.asyncio
async def test_payment_status_toggle_card_cancel_switch_and_reset_notified(app, player_token):
    gid = "6724123456789abcdef01234"
    pid = str(ObjectId())
    with patch("app.api.routers.games.get_db", return_value=MagicMock()), \
         patch("app.api.routers.games.PaymentRepository") as pay_cls, \
         patch("app.api.routers.games.GameRepository") as game_cls, \
         patch("app.api.routers.games.trigger_sync"), \
         patch("app.api.routers.games.get_bot", return_value=None):
        pay_repo = MagicMock()
        pay_repo.toggle_payment_by_user = AsyncMock(side_effect=[
            {"ok": True, "action": "paid", "status": "paid", "payment_method": "card"},
            {"ok": True, "action": "cancelled", "status": "pending", "payment_method": None},
        ])
        pay_repo.toggle_payment_method = AsyncMock(return_value={
            "ok": True, "action": "switched", "status": "paid", "payment_method": "cash",
        })
        pay_cls.return_value = pay_repo
        game_repo = MagicMock()
        game_repo.get = AsyncMock(return_value={"_id": ObjectId(gid), "status": "payment_collection"})
        game_repo.reset_all_paid_notified = AsyncMock()
        game_cls.return_value = game_repo

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            r1 = await client.post(
                f"/api/games/{gid}/payment/status",
                json={"payment_method": "card"},
                headers={"Authorization": f"Bearer {player_token}"},
            )
            assert r1.status_code == 200
            assert r1.json() == {"status": "paid", "payment_method": "card", "action": "paid"}

            r2 = await client.post(
                f"/api/games/{gid}/payment/status",
                json={"payment_method": "card"},
                headers={"Authorization": f"Bearer {player_token}"},
            )
            assert r2.status_code == 200
            assert r2.json() == {"status": "pending", "payment_method": None, "action": "cancelled"}
            game_repo.reset_all_paid_notified.assert_awaited_once_with(gid)

            r3 = await client.post(
                f"/api/games/{gid}/payment/status",
                json={"participant_id": pid, "payment_method": "cash"},
                headers={"Authorization": f"Bearer {player_token}"},
            )
            assert r3.status_code == 200
            assert r3.json() == {"status": "paid", "payment_method": "cash", "action": "switched"}


@pytest.mark.asyncio
async def test_get_game_detail_exposes_payment_method_for_closed_game(app):
    gid = "6724123456789abcdef01234"
    p1 = ObjectId()
    game_doc = {"_id": ObjectId(gid), "title": "Футбол", "status": "closed", "price": 60, "is_public": True}
    parts = [{"_id": p1, "display_name": "Иван", "status": "confirmed", "type": "player", "position": 1}]
    pays = [{"participant_id": p1, "status": "paid", "payment_method": "cash", "amount": 60}]

    with patch("app.api.routers.games.get_db", return_value=MagicMock()), \
         patch("app.api.routers.games.GameRepository") as game_cls, \
         patch("app.api.routers.games.ParticipantRepository") as part_cls, \
         patch("app.api.routers.games.PaymentRepository") as pay_cls, \
         patch("app.api.routers.games.SettingsRepository") as set_cls:
        game_cls.return_value.get_by_id = AsyncMock(return_value=game_doc)
        part_cls.return_value.list_by_game = AsyncMock(return_value=parts)
        pay_cls.return_value.list_by_game = AsyncMock(return_value=pays)
        set_cls.return_value.get_default_payment_details = AsyncMock(return_value={"card_number": "", "recipient": ""})

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.get(f"/api/games/{gid}")
            assert res.status_code == 200
            data = res.json()
            assert data["participants"][0]["payment_status"] == "paid"
            assert data["participants"][0]["payment_method"] == "cash"


@pytest.mark.asyncio
async def test_start_payment_validates_minutes_and_rounds_cost(app, admin_token):
    gid = "6724123456789abcdef01234"
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        bad0 = await client.post(
            f"/api/admin/games/{gid}/payment/start",
            json={"duration_minutes": 0},
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert bad0.status_code == 422

        bad601 = await client.post(
            f"/api/admin/games/{gid}/payment/start",
            json={"duration_minutes": 601},
            headers={"Authorization": f"Bearer {admin_token}"},
        )
        assert bad601.status_code == 422

    db = MagicMock()
    db.games.update_one = AsyncMock()
    game_doc = {"_id": ObjectId(gid), "status": "finished", "hourly_rate": 600}
    with patch("app.api.routers.admin.get_db", return_value=db), \
         patch("app.api.routers.admin.GameRepository") as game_cls, \
         patch("app.api.routers.admin.ParticipantRepository") as part_cls, \
         patch("app.api.routers.admin.PaymentRepository") as pay_cls, \
         patch("app.api.routers.admin.SettingsRepository") as set_cls, \
         patch("app.api.routers.admin.trigger_sync"), \
         patch("app.api.routers.admin.get_bot", return_value=None):
        game_cls.return_value.get = AsyncMock(return_value=game_doc)
        part_cls.return_value.list_by_game = AsyncMock(
            return_value=[{"_id": ObjectId(), "status": "confirmed"} for _ in range(10)]
        )
        pay_cls.return_value.ensure_for_game = AsyncMock()
        set_cls.return_value.get_default_payment_details = AsyncMock(
            return_value={"card_number": "4441", "recipient": ""}
        )

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            ok = await client.post(
                f"/api/admin/games/{gid}/payment/start",
                json={"duration_minutes": 80},
                headers={"Authorization": f"Bearer {admin_token}"},
            )
            assert ok.status_code == 200
            assert ok.json()["total_cost"] == 800
            assert ok.json()["price_per_player"] == 80


@pytest.mark.asyncio
async def test_payment_status_rejects_closed_game(app, player_token):
    gid = "6724123456789abcdef01234"
    with patch("app.api.routers.games.get_db", return_value=MagicMock()), \
         patch("app.api.routers.games.GameRepository") as game_cls:
        game_cls.return_value.get = AsyncMock(return_value={"_id": ObjectId(gid), "status": "closed"})
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.post(
                f"/api/games/{gid}/payment/status",
                json={"payment_method": "card"},
                headers={"Authorization": f"Bearer {player_token}"},
            )
            assert res.status_code == 400


@pytest.mark.asyncio
async def test_publish_closed_game_loads_payments(app, admin_token):
    gid = "6724123456789abcdef01234"
    p1 = ObjectId()
    game_doc = {"_id": ObjectId(gid), "title": "Футбол", "status": "closed", "messages": []}
    pays = [{"participant_id": p1, "status": "paid", "payment_method": "cash", "amount": 60}]

    db = MagicMock()
    db.chats.find_one = AsyncMock(return_value={"chat_id": -1001, "title": "Чат"})

    with patch("app.api.routers.admin.get_db", return_value=db), \
         patch("app.api.routers.admin.get_bot", return_value=MagicMock()), \
         patch("app.api.routers.admin.GameRepository") as game_cls, \
         patch("app.repositories.participants.ParticipantRepository") as part_cls, \
         patch("app.repositories.payments.PaymentRepository") as pay_cls, \
         patch("app.services.rich_message.send_game_message", new_callable=AsyncMock) as mock_send:
        game_cls.return_value.get_by_id = AsyncMock(return_value=game_doc)
        game_cls.return_value.remove_linked_message = AsyncMock()
        game_cls.return_value.add_linked_message = AsyncMock()
        part_cls.return_value.list_by_game = AsyncMock(return_value=[{"_id": p1, "status": "confirmed"}])
        pay_cls.return_value.list_by_game = AsyncMock(return_value=pays)
        mock_send.return_value = MagicMock(message_id=101)

        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
            res = await client.post(
                f"/api/admin/games/{gid}/publish",
                json={"chat_ids": [-1001]},
                headers={"Authorization": f"Bearer {admin_token}"},
            )
            assert res.status_code == 200
            pay_cls.return_value.list_by_game.assert_awaited_once_with(gid)
            assert mock_send.call_args.kwargs["payments"] == pays
