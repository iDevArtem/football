import unittest
from unittest.mock import AsyncMock, MagicMock, patch
import pytest
from httpx import AsyncClient, ASGITransport
from aiogram.exceptions import TelegramRetryAfter

from app.main import app
from app.api.sync import sync_game_message
from app.bot.handlers import _update_single_message


@pytest.mark.asyncio
async def test_health_endpoint():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Without initialized MongoDB -> 503 degraded
        res = await client.get("/api/health")
        assert res.status_code == 503
        data = res.json()
        assert data["status"] == "degraded"
        assert data["database"] == "disconnected"

        # With healthy MongoDB ping -> 200 ok
        mock_db = MagicMock()
        mock_db.command = AsyncMock(return_value={"ok": 1})
        with patch("app.db.mongo.get_db", return_value=mock_db):
            res_ok = await client.get("/api/health")
            assert res_ok.status_code == 200
            data_ok = res_ok.json()
            assert data_ok["status"] == "ok"
            assert data_ok["app"] == "football_bot"
            assert data_ok["database"] == "connected"


@pytest.mark.asyncio
async def test_sync_game_message_logs_exception():
    with patch("app.api.sync.get_bot") as mock_get_bot, \
         patch("app.api.sync.get_db") as mock_get_db, \
         patch("app.api.sync.GameRepository") as mock_game_cls, \
         patch("app.bot.handlers.update_game_message", side_effect=Exception("Telegram connection lost")), \
         patch("app.api.sync.logger") as mock_logger:
        bot = MagicMock()
        mock_get_bot.return_value = bot
        mock_get_db.return_value = MagicMock()
        game_repo = MagicMock()
        game_repo.get = AsyncMock(return_value={"_id": "test_game"})
        mock_game_cls.return_value = game_repo

        await sync_game_message("test_game")
        mock_logger.exception.assert_called_once()


@pytest.mark.asyncio
async def test_update_single_message_handles_retry_after():
    bot = MagicMock()
    bot.edit_message_text = AsyncMock(side_effect=TelegramRetryAfter(method=MagicMock(), message="Flood limit", retry_after=5))
    game_repo = MagicMock()
    chat_repo = MagicMock()

    with patch("app.bot.handlers.logger") as mock_logger:
        # Should not raise exception
        await _update_single_message(
            bot=bot,
            game_repo=game_repo,
            chat_repo=chat_repo,
            game_id="game123",
            chat_id=-1001,
            message_id=42,
            text="text",
            reply_markup=None,
        )
        mock_logger.warning.assert_called()
