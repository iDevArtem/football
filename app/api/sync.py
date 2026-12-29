import asyncio
import logging
from dataclasses import dataclass, field
from weakref import WeakValueDictionary

from app.bot.bot_instance import get_bot
from app.db.mongo import get_db
from app.repositories.games import GameRepository
from app.services.game_registration import CONFIRMED_STATUSES, GATHERING

logger = logging.getLogger(__name__)

_background_tasks: set[asyncio.Task] = set()


@dataclass
class _GameSync:
    lock: asyncio.Lock = field(default_factory=asyncio.Lock)
    revision: int = 0


# Keep state only while a sync, publication or delayed retry is in flight.
_sync_states: WeakValueDictionary[str, _GameSync] = WeakValueDictionary()


def _sync_state(game_id: str) -> _GameSync:
    state = _sync_states.get(game_id)
    if state is None:
        state = _GameSync()
        _sync_states[game_id] = state
    return state


def watch_publication(game_id: str, bot, db):
    """Catch changes made between rendering and linking new Telegram messages."""
    state = _sync_state(game_id)
    revision = state.revision

    def sync_if_changed() -> None:
        if state.revision != revision:
            _spawn_tracked_task(sync_game_message(game_id, bot=bot, db=db))

    return sync_if_changed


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


async def sync_game_message(game_id: str, *, bot=None, db=None, retry=True) -> None:
    bot = bot or get_bot()
    if not bot:
        return
    state = _sync_state(game_id)
    state.revision += 1
    if state.lock.locked():
        return
    async with state.lock:
        while True:
            revision = state.revision
            delay = None
            try:
                from app.bot.cards import deliver_game_message
                if db is None:
                    db = get_db()
                game = await GameRepository(db).get(game_id)
                if game:
                    delay = await deliver_game_message(bot, db, game)
            except Exception as e:
                logger.exception("Failed to sync game message for %s: %s", game_id, e)
            if revision == state.revision:
                break
    if retry and delay is not None:
        async def retry_if_current():
            await asyncio.sleep(delay)
            if revision == state.revision:
                await sync_game_message(game_id, bot=bot, db=db, retry=False)

        _spawn_tracked_task(retry_if_current())


def trigger_sync(game_id: str) -> None:
    _spawn_tracked_task(sync_game_message(game_id))


async def refresh_inline_rosters(db, uid) -> None:
    """Refresh already published rosters after the player changes public visibility."""
    games = await db.participants.distinct("game_id", {
        "user_id": uid, "type": "player", "status": {"$in": ["confirmed", "reserve"]},
    })
    if games:
        async for game in db.games.find({
            "_id": {"$in": games}, "inline_messages.0": {"$exists": True},
            "status": {"$in": [*GATHERING, *CONFIRMED_STATUSES]},
        }, {"_id": 1}):
            trigger_sync(str(game["_id"]))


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
        from app.bot.payments import check_and_notify_all_paid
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
            sync_if_changed = watch_publication(game_id, active_bot, db)
            result = await broadcast_club_game_cards(active_bot, db, game)
            if result["sent"]:
                sync_if_changed()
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
