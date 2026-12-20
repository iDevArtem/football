"""Расчёт аренды для бота и HTTP. Вызывается под блокировкой состава игры."""

import math
from dataclasses import dataclass
from datetime import datetime, timezone

from bson import ObjectId

from app.repositories.payments import PaymentRepository


class CollectionConflict(Exception):
    """С момента проверки изменился состав или статус игры."""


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


async def payment_roster(
    db, game_id: str, participants: list[dict], excluded_ids: list[str] | set[str] | None,
    expected_roster: dict[str, str] | None, expected_not_played: list[str] | set[str] | None,
) -> PaymentRoster:
    snapshot = roster_snapshot(participants)
    if expected_roster is not None and expected_roster != snapshot:
        raise CollectionConflict("Состав изменился. Проверьте участников заново.")
    if excluded_ids is None or expected_not_played is not None:
        skipped = await not_played_ids(db, game_id, snapshot)
        if expected_not_played is not None and set(expected_not_played) != skipped:
            raise CollectionConflict("Отметки участия изменились. Проверьте участников заново.")
    if excluded_ids is None:
        excluded = skipped | {pid for pid, status in snapshot.items() if status == "reserve"}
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
    total = round((minutes / 60) * hourly_rate)
    price = math.ceil(total / roster.playing)
    kwargs = {"updated_by_user_id": actor_id} if actor_id is not None else {}
    await payments.ensure_for_game(
        str(game["_id"]), price, excluded_participant_ids=roster.excluded, **kwargs,
    )
    details = {"card_number": card_number, "recipient": recipient}
    result = await db.games.update_one(
        {"_id": game["_id"], "status": "finished"},
        {"$set": {
            "status": "payment_collection",
            "friends_allowed": False,
            "duration_minutes": minutes,
            "hourly_rate": hourly_rate,
            "total_cost": total,
            "price": price,
            "all_paid_notified": False,
            "payment_details": details,
            "updated_at": datetime.now(timezone.utc),
        }},
    )
    if getattr(result, "matched_count", 1) == 0:
        raise CollectionConflict("Сбор оплат уже запущен или статус игры изменился")
    return {
        "status": "payment_collection",
        "duration_minutes": minutes,
        "total_cost": total,
        "price_per_player": price,
        "confirmed_count": roster.confirmed,
        "playing_count": roster.playing,
        "payment_details": details,
    }
