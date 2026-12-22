"""One conditional write per change, including timers and idempotency receipts."""

from copy import deepcopy
from datetime import UTC, datetime
from hashlib import sha256
from time import time_ns

from bson import BSON
from pymongo import ReturnDocument

from app.footbolink import supported_live
from app.services.live import LiveError, standings, stop


def publication_guard(entry):
    # Include the growing BSON array index and the field name on its first insert.
    ceiling = 8 * 1024**2 - 256 * 1024 - len(BSON.encode(entry)) - 64
    return {"$or": [{"live": {"$exists": False}}, {"$expr": {"$lte": [{"$bsonSize": "$$ROOT"}, ceiling]}}]}


def receipt_key(actor, command):
    return sha256(f"{actor}:{command}".encode()).hexdigest()


def public_card(live):
    return {
        "state": live["state"],
        "teams": {t["id"]: t["name"] for t in live["teams"]},
        "table": standings(live),
        "count": len(live["matches"]),
    }


async def commit(db, game, live, now, action, *, actor=None, command=None, fingerprint=None, extra=None):
    old = game.get("live")
    version = old["version"] + 1 if old else 1
    live["version"] = version
    event = {"version": version, "type": action, "at": now, "actor_id": actor}
    query = {"_id": game["_id"], "status": game["status"]}
    conditions = []
    if old:
        query.update({"live.version": old["version"], "live.session_id": old["session_id"]})
        period = old["clocks"].get("period")
        if period and period["deadline"] is not None and old["state"] == "running":
            op = "$gte" if action == "Timeout" else "$lt"
            if action != "Abort":
                conditions.append({op: [{"$toLong": "$$NOW"}, period["deadline"]]})
    else:
        query["live"] = {"$exists": False}
    if actor:
        for field in ("created_by", "co_organizers", "club_id", "is_public"):
            query[field] = game.get(field)
    if command:
        key = receipt_key(actor, command.command_id)
        query["live.receipts." + key] = {"$exists": False}
        live["receipts"][key] = {"version": version, "hash": fingerprint}
        event["payload"] = getattr(command, "payload", {})
        if action == "RecordGoal":
            event["goal_id"] = live["goals"][-1]["id"]
    live["events"].append(event)
    changes = {"live": live, "live_card": public_card(live), "updated_at": datetime.now(UTC)}
    if action in {"Create", "StartSession", "ReadySession", "StartNext", "ReconcileRoster"}:
        for field in ("teams_count", "players_per_team", "max_players", "duration_minutes"):
            query[field] = game.get(field)
    if action == "StartNext" and not old["current_match"] and old["clocks"]["overall"]["deadline"]:
        conditions.append({"$lt": [{"$toLong": "$$NOW"}, old["clocks"]["overall"]["deadline"]]})
    if action == "StartSession":
        changes.update(status="game_started", friends_allowed=False)
    elif action == "FinalizeSession":
        changes.update(status="finished", friends_allowed=False)
    if extra:
        changes.update(extra)
    reserve = 0 if action in {"EndSession", "FinalizeSession", "Abort", "Timeout"} else 256 * 1024
    if (
        len(BSON.encode(live)) > 2 * 1024**2 - reserve
        or len(BSON.encode({**game, **changes})) > 8 * 1024**2 - reserve
    ):
        raise LiveError("Лимит протокола. Завершите встречу.", "SESSION_CAPACITY")
    # Test the projected size against the actual document, including concurrent publications.
    conditions.append(
        {"$lte": [{"$bsonSize": {"$mergeObjects": ["$$ROOT", {"$literal": changes}]}}, 8 * 1024**2 - reserve]}
    )
    query["$expr"] = {"$and": conditions}
    return await db.games.find_one_and_update(query, {"$set": changes}, return_document=ReturnDocument.AFTER)


async def terminate_game(db, oid, status_filter, fields):
    """Legacy finish may discard a draft. Cancellation also stops a running session."""
    query = {"_id": oid, "status": status_filter, "live": {"$exists": False}}
    res = await db.games.update_one(query, {"$set": fields})
    if getattr(res, "matched_count", 1):
        return True
    for _ in range(3):
        game = await db.games.find_one({"_id": oid, "status": status_filter, "live": {"$exists": True}})
        if not game:
            return False
        live = deepcopy(game["live"])
        if live.get("state") == "aborted" and game["status"] == fields["status"]:
            return True
        if not supported_live(live):
            return False
        if fields["status"] == "finished" and live["state"] not in {"draft", "ready", "aborted"}:
            return False
        now = time_ns() // 1_000_000
        for key in live["clocks"]:
            stop(live, key, now)
        live["state"] = "aborted"
        if live["result"]:
            live["result"]["withdrawn"] = True
        if await commit(db, game, live, now, "Abort", extra=fields):
            return True
    return False
