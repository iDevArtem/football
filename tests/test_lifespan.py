import asyncio
import pytest
from unittest.mock import AsyncMock, patch, MagicMock
from app.config.settings import Settings
from app.main import lifespan, app


@pytest.mark.asyncio
@pytest.mark.parametrize("role", ["reader", "writer"])
async def test_only_writer_runs_game_timers_even_without_telegram(role):
    settings = Settings(_env_file=None, bot_token="", footbo_role=role, jwt_secret="x" * 32)
    with patch("app.main.get_settings", return_value=settings), patch("app.main.init_mongo"), \
            patch("app.main.close_mongo"), patch("app.main.setup_scheduler") as setup:
        async with lifespan(app):
            if role == "writer":
                setup.assert_called_once_with(None)
            else:
                setup.assert_not_called()
        if role == "writer":
            setup.return_value.shutdown.assert_called_once_with(wait=False)


@pytest.mark.asyncio
async def test_lifespan_empty_bot_token_shutdown():
    """Verify that lifespan shuts down cleanly without UnboundLocalError when bot_token is empty."""
    with patch("app.main.get_settings") as mock_settings, \
         patch("app.main.init_mongo", new=AsyncMock()), \
         patch("app.main.close_mongo", new=AsyncMock()):
        settings_instance = MagicMock()
        settings_instance.bot_token = ""
        mock_settings.return_value = settings_instance

        # Entering and exiting lifespan should succeed with no UnboundLocalError for 'dp'
        async with lifespan(app):
            pass


@pytest.mark.asyncio
async def test_lifespan_cancellation_suppressed():
    """Verify that CancelledError during lifespan is gracefully caught and cleaned up."""
    with patch("app.main.get_settings") as mock_settings, \
         patch("app.main.init_mongo", new=AsyncMock()), \
         patch("app.main.close_mongo", new=AsyncMock()):
        settings_instance = MagicMock()
        settings_instance.bot_token = ""
        mock_settings.return_value = settings_instance

        # Simulate task cancellation inside lifespan context
        try:
            async with lifespan(app):
                raise asyncio.CancelledError()
        except asyncio.CancelledError:
            pytest.fail("lifespan should catch and suppress CancelledError during shutdown")


@pytest.mark.asyncio
async def test_lifespan_normal_shutdown_with_bot():
    """Verify that lifespan properly shuts down bot, dp, scheduler, and mongo."""
    polling_started = asyncio.Event()

    async def start_polling(bot, *, handle_signals):
        polling_started.set()
        await asyncio.Event().wait()

    mock_scheduler = MagicMock()
    mock_dp = MagicMock()
    mock_dp.start_polling = AsyncMock(side_effect=start_polling)
    mock_dp.stop_polling = AsyncMock()
    mock_bot = MagicMock()
    mock_bot.session.close = AsyncMock()

    with patch("app.main.get_settings") as mock_settings, \
         patch("app.main.init_mongo", new=AsyncMock()), \
         patch("app.main.close_mongo", new=AsyncMock()) as mock_close_mongo, \
         patch("app.main.Bot", return_value=mock_bot), \
         patch("app.main.Dispatcher", return_value=mock_dp), \
         patch("app.main.setup_scheduler", return_value=mock_scheduler):

        settings_instance = MagicMock()
        settings_instance.bot_token = "123456:valid_token"
        mock_settings.return_value = settings_instance

        async with lifespan(app):
            await asyncio.wait_for(polling_started.wait(), timeout=1)
            mock_dp.start_polling.assert_awaited_once_with(mock_bot, handle_signals=False)
            polling_task = app.state.polling_task
            assert not polling_task.done()

        assert polling_task.cancelled()
        assert app.state.polling_task is None
        mock_scheduler.shutdown.assert_called_once_with(wait=False)
        mock_dp.stop_polling.assert_awaited_once()
        mock_bot.session.close.assert_awaited_once()
        mock_close_mongo.assert_awaited_once()

@pytest.mark.asyncio
@pytest.mark.parametrize("role, token", [("writer", ""), ("writer", "test_bot_token"),
                                         ("writer", "123456:real"), ("reader", "")])
@pytest.mark.parametrize("secret", ["", "short", Settings.model_fields["jwt_secret"].default,
                                    " generate-a-strong-random-secret-key-at-least-32-chars! "])
async def test_invalid_secret_blocks_startup_before_database(role, token, secret):
    settings = Settings(_env_file=None, footbo_role=role, bot_token=token,
                        jwt_secret=secret, allow_insecure_defaults=False)
    with patch("app.main.get_settings", return_value=settings), patch("app.main.init_mongo") as init:
        with pytest.raises(RuntimeError, match="JWT_SECRET"):
            async with lifespan(app):
                pytest.fail("invalid secret accepted")
        init.assert_not_awaited()


@pytest.mark.asyncio
@pytest.mark.parametrize("dev", [False, True])
async def test_writer_without_bot_requires_secret_or_explicit_development_mode(dev):
    settings = Settings(_env_file=None, bot_token="", footbo_role="writer",
                        jwt_secret="" if dev else "x" * 32, allow_insecure_defaults=dev)
    with patch("app.main.get_settings", return_value=settings), patch("app.main.init_mongo") as init, \
            patch("app.main.close_mongo"):
        async with lifespan(app):
            init.assert_awaited_once()
