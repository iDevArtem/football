"""Расчёт аренды для бота и HTTP. Вызывается под блокировкой состава игры."""

import math
from dataclasses import dataclass
from datetime import datetime, timezone

from bson import ObjectId

from app.db import mongo
from app.repositories.payments import PaymentRepository
from app.footbolink import PRODUCT, supported_live
from app.services.game_money import CollectionConflict


def roster_snapshot(participants: list[dict]) -> dict[str, str]:
    return {
        str(p["_id"]): p["status"]
        for p in participants if p.get("status") in {"confirmed", "reserve"}
    }


@dataclass(frozen=True)
class PaymentRoster:
    excluded: set[str]
    playing: int
    confirmed: int


async def not_played_ids(db, game_id: str, snapshot: dict[str, str]) -> set[str]:
    cursor = db.payments.find({"game_id": ObjectId(game_id), "status": "not_played"})
    return {str(p["participant_id"]) async for p in cursor if str(p["participant_id"]) in snapshot}


def default_exclusions(snapshot, skipped, live=None):
    if live and supported_live(live) and live.get("state") == "final" and live.get("played"):
        return skipped | (set(snapshot) - set(live["played"]))
    return skipped | {pid for pid, status in snapshot.items() if status == "reserve"}


async def payment_roster(
    db, game_id: str, participants: list[dict], excluded_ids: list[str] | set[str] | None,
    expected_roster: dict[str, str] | None, expected_not_played: list[str] | set[str] | None, live=None,
) -> PaymentRoster:
    snapshot = roster_snapshot(participants)
    if expected_roster is not None and expected_roster != snapshot:
        raise CollectionConflict("Состав изменился. Проверьте участников заново.")
    if excluded_ids is None or expected_not_played is not None:
        skipped = await not_played_ids(db, game_id, snapshot)
        if expected_not_played is not None and set(expected_not_played) != skipped:
            raise CollectionConflict("Отметки участия изменились. Проверьте участников заново.")
    if excluded_ids is None:
        excluded = default_exclusions(snapshot, skipped, live)
    else:
        excluded = {str(pid) for pid in excluded_ids}
        if not excluded.issubset(snapshot):
            raise CollectionConflict("Состав изменился. Проверьте участников заново.")
    count = len(snapshot) - len(excluded)
    if not count:
        raise ValueError("Должен остаться хотя бы один играющий участник")

    return PaymentRoster(excluded, count, sum(s == "confirmed" for s in snapshot.values()))


async def start_collection(
    db, game: dict, roster: PaymentRoster, payments: PaymentRepository, *,
    minutes: int, hourly_rate: int, card_number: str, recipient: str, actor_id,
) -> dict:
    if game.get("price_pending") and not hourly_rate:
        raise CollectionConflict("Уточните стоимость до сбора оплат")
    if game.get("fixed_fee") and hourly_rate:
        raise CollectionConflict("Для игры указан фиксированный взнос с игрока")
    total = game["price"] * roster.playing if game.get("fixed_fee") else round((minutes / 60) * hourly_rate)
    price = math.ceil(total / roster.playing)
    kwargs = {"updated_by_user_id": actor_id} if actor_id is not None else {}
    details = {"card_number": card_number, "recipient": recipient}

    async def persist(session):
        options = {"session": session} if session is not None else {}
        await payments.ensure_for_game(
            str(game["_id"]), price, excluded_participant_ids=roster.excluded, **kwargs, **options,
        )
        result = await db.games.update_one(
            {"_id": game["_id"], "status": "finished"},
            {"$set": {
                "status": "payment_collection",
                "friends_allowed": False,
                "duration_minutes": minutes,
                "hourly_rate": hourly_rate,
                "total_cost": total,
                "price_pending": False,
                "collection": {"product": PRODUCT, "organizer": game.get("created_by") or actor_id,
                               "started_by": actor_id, "playing": roster.playing,
                               "rounding": (price * roster.playing - total) * 100},
                "price": price,
                "all_paid_notified": False,
                "payment_details": details,
                "updated_at": datetime.now(timezone.utc),
            }},
            **options,
        )
        if getattr(result, "matched_count", 1) == 0:
            raise CollectionConflict("Сбор оплат уже запущен или статус игры изменился")

    if mongo.transactions:
        async with db.client.start_session() as session:
            await session.with_transaction(persist)
    else:
        await persist(None)
    return {
        "status": "payment_collection",
        "duration_minutes": minutes,
        "total_cost": total,
        "price_per_player": price,
        "rounding_minor": (price * roster.playing - total) * 100,
        "confirmed_count": roster.confirmed,
        "playing_count": roster.playing,
        "payment_details": details,
    }
