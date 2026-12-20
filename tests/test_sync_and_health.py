import asyncio
from unittest.mock import AsyncMock, MagicMock, patch
import pytest
from httpx import AsyncClient, ASGITransport
from aiogram.exceptions import TelegramRetryAfter

from app.main import app
from app.api.sync import drain_background_tasks, sync_game_message, watch_publication
from app.bot.handlers import _update_single_message, update_game_message


@pytest.mark.asyncio
async def test_health_endpoint():
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as client:
        # Without initialized MongoDB -> 503 degraded
        res = await client.get("/health")
        assert res.status_code == 503
        data = res.json()
        assert data["status"] == "degraded"
        assert data["database"] == "disconnected"

        # With healthy MongoDB ping -> 200 ok
        mock_db = MagicMock()
        mock_db.command = AsyncMock(return_value={"ok": 1})
        with patch("app.db.mongo.get_db", return_value=mock_db):
            res_ok = await client.get("/health")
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
         patch("app.bot.handlers._deliver_game_message", side_effect=Exception("Telegram connection lost")), \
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


@pytest.mark.asyncio
async def test_http_and_bot_sync_never_deliver_older_card_last():
    first_started = asyncio.Event()
    release_first = asyncio.Event()
    delivered = []
    bot, db = MagicMock(), MagicMock()
    current = {"_id": "shared", "status": "finished"}

    async def deliver(client, database, game):
        assert client is bot and database is db
        if not first_started.is_set():
            first_started.set()
            await release_first.wait()
        delivered.append(game["status"])

    with (
        patch("app.api.sync.get_bot", return_value=bot),
        patch("app.api.sync.get_db", return_value=db),
        patch("app.bot.handlers.get_db", return_value=db),
        patch("app.api.sync.GameRepository.get", side_effect=lambda gid: current.copy()),
        patch("app.bot.handlers._deliver_game_message", side_effect=deliver),
    ):
        task = asyncio.create_task(sync_game_message("shared"))
        await asyncio.wait_for(first_started.wait(), timeout=1)
        stale = current.copy()
        current["status"] = "payment_collection"
        try:
            await update_game_message(bot, stale)
            await update_game_message(bot, stale)
            assert delivered == []
        finally:
            release_first.set()
            await task
        assert delivered == ["finished", "payment_collection"]

@pytest.mark.asyncio
async def test_publication_repairs_only_cards_that_missed_a_change():
    bot, db = MagicMock(), MagicMock()
    game = {"_id": "publishing", "messages": []}
    delivered = []

    async def deliver(client, database, snapshot):
        delivered.append(list(snapshot["messages"]))

    with (
        patch("app.api.sync.GameRepository.get", return_value=game),
        patch("app.bot.handlers._deliver_game_message", side_effect=deliver),
    ):
        unchanged = watch_publication("publishing", bot, db)
        unchanged()
        await drain_background_tasks()
        assert delivered == []
        finish = watch_publication("publishing", bot, db)
        await sync_game_message("publishing", bot=bot, db=db)
        game["messages"].append(42)
        finish()
        await drain_background_tasks()
        assert delivered == [[], [42]]


@pytest.mark.asyncio
async def test_flood_retry_reads_fresh_card_and_stops_after_second_limit():
    bot, db = MagicMock(), MagicMock()
    game = {"_id": "limited", "messages": [{"chat_id": -1001, "message_id": 12}]}
    bot.edit_message_text = AsyncMock(side_effect=TelegramRetryAfter(
        method=MagicMock(), message="Flood limit", retry_after=0,
    ))
    with (
        patch("app.api.sync.GameRepository.get", return_value=game) as get,
        patch("app.bot.handlers._render_game_card_payload", return_value=([], [], "", None, None)),
        patch("app.services.rich_message.format_game_message", return_value="Матч"),
    ):
        await sync_game_message("limited", bot=bot, db=db)
        await drain_background_tasks()
        await drain_background_tasks()
        assert get.await_count == bot.edit_message_text.await_count == 2
