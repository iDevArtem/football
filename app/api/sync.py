import asyncio
from collections import OrderedDict
import logging
from app.bot.bot_instance import get_bot
from app.db.mongo import get_db
from app.repositories.games import GameRepository

logger = logging.getLogger(__name__)

_background_tasks: set[asyncio.Task] = set()
_sync_locks: OrderedDict[str, asyncio.Lock] = OrderedDict()
_sync_pending: set[str] = set()
_MAX_SYNC_LOCKS = 512


def _get_sync_lock(game_id: str) -> asyncio.Lock:
    lock = _sync_locks.get(game_id)
    if lock is not None:
        _sync_locks.move_to_end(game_id)
        return lock
    lock = asyncio.Lock()
    _sync_locks[game_id] = lock
    if len(_sync_locks) > _MAX_SYNC_LOCKS:
        for key, existing in list(_sync_locks.items()):
            if not existing.locked():
                _sync_locks.pop(key, None)
                break
    return lock


def _spawn_tracked_task(coro) -> asyncio.Task | None:
    try:
        loop = asyncio.get_running_loop()
    except RuntimeError:
        coro.close()
        return None
    task = loop.create_task(coro)
    _background_tasks.add(task)

    def _on_done(t: asyncio.Task) -> None:
        _background_tasks.discard(t)
        if not t.cancelled():
            exc = t.exception()
            if exc is not None:
                logger.exception("Background task failed: %s", exc)

    task.add_done_callback(_on_done)
    return task


async def drain_background_tasks(timeout: float = 5.0) -> None:
    if not _background_tasks:
        return
    pending = list(_background_tasks)
    _, still_pending = await asyncio.wait(pending, timeout=timeout)
    for task in still_pending:
        task.cancel()


async def sync_game_message(game_id: str) -> None:
    bot = get_bot()
    if not bot:
        return
    lock = _get_sync_lock(game_id)
    if lock.locked():
        # Another sync is already running for this game; coalesce into one follow-up pass.
        _sync_pending.add(game_id)
        return
    async with lock:
        while True:
            _sync_pending.discard(game_id)
            try:
                from app.bot.handlers import update_game_message
                db = get_db()
                game = await GameRepository(db).get(game_id)
                if game:
                    await update_game_message(bot, game)
            except Exception as e:
                logger.exception("Failed to sync game message for %s: %s", game_id, e)
            if game_id not in _sync_pending:
                break


def trigger_sync(game_id: str) -> None:
    _spawn_tracked_task(sync_game_message(game_id))


async def sync_activity_notification(game_id: str, event: str, **kwargs) -> None:
    bot = get_bot()
    if not bot:
        return
    try:
        from app.services.activity_notifications import notify_roster_activity
        await notify_roster_activity(bot, game_id, event, **kwargs)
    except Exception as e:
        logger.exception("Failed to sync activity notification for %s: %s", game_id, e)


def trigger_activity_notification(game_id: str, event: str, **kwargs) -> None:
    if not get_bot():
        return
    _spawn_tracked_task(sync_activity_notification(game_id, event, **kwargs))


async def _run_all_paid_check(game_id: str) -> None:
    bot = get_bot()
    if not bot:
        return
    try:
        from app.bot.handlers import check_and_notify_all_paid
        await check_and_notify_all_paid(bot, game_id)
    except Exception as e:
        logger.exception("Failed to check all-paid notification for %s: %s", game_id, e)


def trigger_all_paid_check(game_id: str) -> None:
    if not get_bot():
        return
    _spawn_tracked_task(_run_all_paid_check(game_id))


async def sync_dm_broadcast(game_id: str, bot=None) -> None:
    active_bot = bot or get_bot()
    if not active_bot:
        return
    try:
        from app.services.dm_notifications import broadcast_club_game_cards
        db = get_db()
        game = await GameRepository(db).get(game_id)
        if game:
            await broadcast_club_game_cards(active_bot, db, game)
    except Exception as e:
        logger.exception("Failed to broadcast DM game cards for %s: %s", game_id, e)


def trigger_dm_broadcast(game_id: str, *, bot=None) -> None:
    if not (bot or get_bot()):
        return
    _spawn_tracked_task(sync_dm_broadcast(game_id, bot=bot))


async def sync_dm_notification(user_id, text: str, bot=None) -> None:
    active_bot = bot or get_bot()
    if not active_bot:
        return
    try:
        from app.services.dm_notifications import notify_user_dm
        db = get_db()
        await notify_user_dm(active_bot, db, user_id, text)
    except Exception as e:
        logger.exception("Failed to send DM notification to %s: %s", user_id, e)


def trigger_dm_notification(user_id, text: str, *, bot=None) -> None:
    if not (bot or get_bot()):
        return
    _spawn_tracked_task(sync_dm_notification(user_id, text, bot=bot))
