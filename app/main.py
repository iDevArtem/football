import asyncio
import logging
import os
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from fastapi.middleware.cors import CORSMiddleware
from aiogram import Bot, Dispatcher
from aiogram.client.default import DefaultBotProperties
from aiogram.enums import ParseMode
from aiogram.fsm.storage.memory import MemoryStorage

from app.config.settings import _extract_origin, get_settings
from app.db.mongo import init_mongo, close_mongo
from app.bot.handlers import router as bot_router
from app.bot.bot_instance import set_bot
from app.api.sync import drain_background_tasks
from app.services.scheduler import setup_scheduler
from app.ops.monitor import Traffic, status
from app.ops.pilot import pilot
from app.repositories.participants import RegistrationClosed, ReserveRequired
from app.repositories.payments import OrganizerPayment

from app.api.footbolink import router as footbolink_router

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger(__name__)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    reader = settings.footbo_role == "reader"
    app.state.role = "reader" if reader else "writer"
    has_real_bot = not reader and bool(settings.bot_token and not str(settings.bot_token).startswith("test"))

    if not settings.has_valid_jwt_secret:
        if not settings.allow_insecure_defaults:
            raise RuntimeError(
                "Insecure JWT_SECRET: configure a non-default JWT_SECRET with at least 32 characters."
            )
        logger.warning(
            "CRITICAL SECURITY WARNING: Insecure or default JWT_SECRET is used!"
        )

    logger.info("Initializing MongoDB...")
    await init_mongo()

    bot = None
    polling_task = None
    scheduler = None
    dp = None
    app.state.polling_task = None

    if has_real_bot:
        bot = Bot(
            token=settings.bot_token,
            default=DefaultBotProperties(parse_mode=ParseMode.HTML),
        )
        set_bot(bot)
        dp = Dispatcher(storage=MemoryStorage())
        dp.include_router(bot_router)

        # handle_signals=False allows Uvicorn to handle SIGINT/SIGTERM and trigger clean lifespan exit
        polling_task = asyncio.create_task(dp.start_polling(bot, handle_signals=False))

        def _on_polling_done(task: asyncio.Task) -> None:
            if task.cancelled():
                return
            exc = task.exception()
            if exc is not None:
                logger.error("Bot polling terminated with error: %s", exc)
            else:
                logger.warning("Bot polling stopped unexpectedly.")

        polling_task.add_done_callback(_on_polling_done)
        app.state.polling_task = polling_task
        logger.info("Bot polling started.")

    try:
        if not reader:
            scheduler = setup_scheduler(bot)
        yield
    except asyncio.CancelledError:
        logger.info("Lifespan received cancellation signal; initiating shutdown.")
    finally:
        logger.info("Shutting down...")
        if scheduler:
            try:
                scheduler.shutdown(wait=False)
            except Exception as e:
                logger.warning(f"Error shutting down scheduler: {e}")
        if dp:
            try:
                await dp.stop_polling()
            except Exception as e:
                logger.warning(f"Error stopping bot polling: {e}")
        if polling_task:
            polling_task.cancel()
            try:
                await polling_task
            except (asyncio.CancelledError, Exception):
                pass
        app.state.polling_task = None
        try:
            await drain_background_tasks(timeout=5.0)
        except Exception as e:
            logger.warning(f"Error draining background tasks: {e}")
        set_bot(None)
        if bot:
            try:
                await bot.session.close()
            except Exception as e:
                logger.warning(f"Error closing bot session: {e}")
        try:
            await close_mongo()
        except Exception as e:
            logger.warning(f"Error closing MongoDB: {e}")
        logger.info("Shutdown complete.")


app = FastAPI(
    title="Football Telegram Bot & Mini App API",
    description="REST API and Mini App backend for football matches management",
    lifespan=lifespan,
)


@app.exception_handler(OrganizerPayment)
@app.exception_handler(RegistrationClosed)
async def game_conflict(request, exc):
    payload = {"detail": str(exc)}
    if isinstance(exc, ReserveRequired):
        payload["code"] = "reserve_required"
    return JSONResponse(payload, status_code=409)


app.add_middleware(Traffic)
app.add_api_route("/ops/status", status, methods=["GET"])
app.add_api_route("/ops/pilot", pilot, methods=["GET"])


# CORS middleware for WebApp (and optional local frontend dev)
_settings = get_settings()
_cors_origins: list[str] = []
for _origin in [*_settings.parsed_cors_origins, _extract_origin(_settings.webapp_url)]:
    if _origin and _origin not in _cors_origins:
        _cors_origins.append(_origin)

if _settings.cors_allow_localhost or _settings.allow_insecure_defaults:
    for _origin in (
        "http://localhost:5173",
        "http://localhost:8000",
        "http://127.0.0.1:5173",
        "http://127.0.0.1:8000",
    ):
        if _origin not in _cors_origins:
            _cors_origins.append(_origin)

app.add_middleware(
    CORSMiddleware,
    allow_origins=_cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)


@app.get("/health")
async def health_check():
    db_connected = False
    try:
        from app.db.mongo import get_db
        db = get_db()
        cmd_res = db.command("ping")
        if hasattr(cmd_res, "__await__"):
            await cmd_res
        db_connected = True
    except Exception:
        db_connected = False

    polling_task = getattr(app.state, "polling_task", None)
    bot_polling_ok = polling_task is None or not polling_task.done()

    healthy = db_connected and bot_polling_ok
    payload = {
        "status": "ok" if healthy else "degraded",
        "app": "football_bot",
        "database": "connected" if db_connected else "disconnected",
        "role": getattr(app.state, "role", "writer"),
        "bot_polling": "off" if polling_task is None else "running" if bot_polling_ok else "stopped",
    }
    if not healthy:
        return JSONResponse(status_code=503, content=payload)
    return payload


app.include_router(footbolink_router)


def main() -> None:
    import uvicorn
    reload_enabled = os.getenv("UVICORN_RELOAD", "").lower() in ("1", "true", "yes")
    uvicorn.run("app.main:app", host="0.0.0.0", port=8000, reload=reload_enabled)


if __name__ == "__main__":
    main()
