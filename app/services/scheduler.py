import logging
from apscheduler.schedulers.asyncio import AsyncIOScheduler
from app.db.mongo import get_db
from app.repositories.games import GameRepository
from app.services.game_registration import CONFIRMED_STATUSES
from app.services.community_notifications import community_job
from app.services.venue_notifications import venue_job
from app.services.training_notifications import training_job
from app.repositories.participants import ParticipantRepository

logger = logging.getLogger(__name__)


async def open_friends_job(bot) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    participant_repo = ParticipantRepository(db)
    games = await game_repo.games_to_open_friends()
    for game in games:
        g_id = str(game["_id"])
        try:
            participants = await participant_repo.list_by_game(g_id)
            confirmed_count = len([p for p in participants if p["status"] == "confirmed"])
            if confirmed_count >= game["max_players"]:
                continue
            opened = await game_repo.open_friends(g_id, automatic=True)
            if not opened or bot is None:
                continue
            fresh_game = await game_repo.get(g_id)
            if fresh_game:
                from app.bot.cards import update_game_message
                await update_game_message(bot, fresh_game)
        except Exception as exc:
            logger.exception("open_friends_job failed for game %s: %s", g_id, exc)


async def check_and_start_due_games_job(bot) -> None:
    db = get_db()
    game_repo = GameRepository(db)
    games = await game_repo.games_to_auto_start()
    for game in games:
        g_id = str(game["_id"])
        try:
            changed = await game_repo.set_status(
                g_id,
                "game_started",
                allowed_from=CONFIRMED_STATUSES,
                due_start=game["start_at"],
            )
            if not changed or bot is None:
                continue
            updated_game = await game_repo.get(g_id)
            if updated_game:
                from app.bot.cards import update_game_message
                await update_game_message(bot, updated_game)
        except Exception as exc:
            logger.exception("check_and_start_due_games_job failed for game %s: %s", g_id, exc)


def setup_scheduler(bot) -> AsyncIOScheduler:
    scheduler = AsyncIOScheduler()
    scheduler.add_job(
        open_friends_job,
        "interval",
        minutes=5,
        args=[bot],
        max_instances=1,
        coalesce=True,
        misfire_grace_time=60,
    )
    scheduler.add_job(
        check_and_start_due_games_job,
        "interval",
        minutes=1,
        args=[bot],
        max_instances=1,
        coalesce=True,
        misfire_grace_time=30,
    )
    if bot is not None:
        scheduler.add_job(community_job, "interval", minutes=15, args=[bot], max_instances=1, coalesce=True)
        scheduler.add_job(venue_job, "interval", minutes=1, args=[bot], max_instances=1, coalesce=True)
        scheduler.add_job(training_job, "interval", minutes=1, args=[bot], max_instances=1, coalesce=True)
    scheduler.start()
    return scheduler
