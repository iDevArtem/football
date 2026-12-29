"""Public API of Footbolink. Shared services do not automatically publish routes."""

from fastapi import APIRouter

from app.api.routers.auth import router as auth_router
from app.api.routers.clubs import router as clubs_router
from app.api.routers.games import router as games_router
from app.api.routers import calls, club_calendar, community, field_chat, finance, inbox, moderation, schedule, training, venues
from app.api.routers.football import router as football_router
from app.api.routers.live import router as live_router
from app.api.routers.admin import router as admin_router
from app.api.routers.users import router as users_router
from app.api.routers.media import router as media_router

router = APIRouter()
router.include_router(auth_router, prefix="/auth")
router.include_router(users_router, prefix="/users")
router.include_router(clubs_router, prefix="/clubs")
router.include_router(games_router, prefix="/games")
router.include_router(live_router, prefix="/games")
router.include_router(football_router, prefix="/football")
for community_router in (community.router, calls.router, field_chat.router, club_calendar.router, moderation.router):
    router.include_router(community_router)
router.include_router(admin_router, prefix="/admin")
router.include_router(media_router, prefix="/media")
router.include_router(schedule.router)
router.include_router(venues.router)
router.include_router(training.router)
router.include_router(finance.router)
router.include_router(inbox.router)
