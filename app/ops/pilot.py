"""On-demand Footbolink pilot totals. No user-level activity log or stored report."""

from collections import Counter
from datetime import UTC, datetime, timedelta
from typing import Annotated

from fastapi import Depends, HTTPException, Query, Response
from pydantic import BaseModel
from pymongo.errors import ExecutionTimeout

from app.api.dependencies import require_admin
from app.db import mongo
from app.footbolink import supported_live
from app.services.game_money import has_collection, payment_summary


class Games(BaseModel):
    scheduled: int = 0
    cancelled: int = 0
    finished: int = 0
    places: int = 0
    confirmed: int = 0
    reserve: int = 0


class Accounts(BaseModel):
    unique: int
    returning: int


class Collections(BaseModel):
    started: int = 0
    closed: int = 0
    payers: int = 0
    paid: int = 0


class Live(BaseModel):
    started: int = 0
    finalized: int = 0
    corrected_finals: int = 0
    aborted: int = 0


class PilotReport(BaseModel):
    start: datetime
    end: datetime
    games: Games
    players: Accounts
    organizers: Accounts
    collections: Collections
    live: Live


def _pipeline(start: datetime, end: datetime) -> list[dict]:
    # Match the indexed schedule first. Never load names, payment details or LIVE event payloads.
    events = {"$ifNull": ["$live.events.type", []]}
    return [
        {"$match": {"start_at": {"$gte": start, "$lt": end}}},
        {"$project": {
            "status": 1, "max_players": 1, "created_by": 1,
            "collection": {"$ne": [{"$ifNull": ["$collection", {}]}, {}]}, "total_cost": 1,
            "live": {
                "schema_version": "$live.schema_version", "sport_code": "$live.sport_code",
                "state": "$live.state", "started": {"$in": ["StartSession", events]},
                "corrected": {"$gt": [{"$size": {"$setIntersection": [
                    events, ["UndoEvent", "CorrectEvent", "ReviseGoal"],
                ]}}, 0]},
            },
        }},
        {"$lookup": {
            "from": "participants", "localField": "_id", "foreignField": "game_id", "as": "roster",
            "pipeline": [
                {"$match": {"status": {"$in": ["confirmed", "reserve"]}}},
                {"$project": {"status": 1, "type": 1, "user_id": 1}},
            ],
        }},
        {"$lookup": {
            "from": "payments", "localField": "_id", "foreignField": "game_id", "as": "payments",
            "pipeline": [{"$project": {"_id": 0, "participant_id": 1, "status": 1, "settlement.received": 1}}],
        }},
    ]


def _accounts(counts: Counter) -> Accounts:
    return Accounts(unique=len(counts), returning=sum(n >= 2 for n in counts.values()))


async def pilot_report(db, start: datetime, end: datetime) -> PilotReport:
    games, collections, live = Games(), Collections(), Live()
    players, organizers = Counter(), Counter()
    cursor = await db.games.aggregate(_pipeline(start, end), maxTimeMS=5000, batchSize=100)
    async for game in cursor:
        games.scheduled += 1
        session = game["live"]
        # An aborted draft and a session interrupted after kickoff are different outcomes.
        if session["started"] and supported_live(session):
            live.started += 1
            if session["state"] == "aborted":
                live.aborted += 1
            elif session["state"] == "final":
                live.finalized += 1
                live.corrected_finals += int(session["corrected"])

        if game["status"] == "cancelled":
            games.cancelled += 1
        if game["status"] not in {"finished", "payment_collection", "closed"}:
            continue

        games.finished += 1
        if owner := game.get("created_by"):
            organizers[owner] += 1
        roster = game["roster"]
        confirmed = [p for p in roster if p["status"] == "confirmed"]
        games.reserve += len(roster) - len(confirmed)
        capacity = game.get("max_players") or 0
        if capacity > 0:
            games.places += capacity
            games.confirmed += len(confirmed)
        players.update({p["user_id"] for p in confirmed if p.get("type") == "player" and p.get("user_id")})

        payments = game["payments"]
        if has_collection(game, payments):
            totals = payment_summary(game, roster, {str(p["participant_id"]): p for p in payments})
            collections.started += 1
            collections.closed += int(game["status"] == "closed")
            collections.payers += totals["playing"]
            collections.paid += totals["paid"]

    return PilotReport(
        start=start, end=end, games=games, players=_accounts(players), organizers=_accounts(organizers),
        collections=collections, live=live,
    )


async def pilot(
    response: Response,
    days: Annotated[int, Query(ge=1, le=30)] = 30,
    _admin=Depends(require_admin),
) -> PilotReport:
    response.headers["Cache-Control"] = "private, no-store"
    end = datetime.now(UTC)
    try:
        return await pilot_report(mongo.get_db(), end - timedelta(days=days), end)
    except ExecutionTimeout as exc:
        raise HTTPException(503, "Не удалось собрать сводку вовремя. Повторите запрос позже.") from exc
