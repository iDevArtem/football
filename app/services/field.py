"""The city field projects open games and player availability, with no separate roster."""

from app.services.game_money import estimated_share
from app.services.community import OPEN, now, matches
from app.services.permissions import can_manage_game
from app.shared.contracts import oid


async def public_suggestions(ctx, row):
    candidates = {uid: item["suggestion"] for uid, item in row["responses"].items()
                  if item.get("suggestion") and item["state"] == "pending"}
    if not candidates:
        return {}
    query = {"_id": {"$in": list(candidates.values())}, "is_public": True,
             "status": {"$in": OPEN}, "start_at": {"$gt": now()}}
    fields = {"title": 1, "created_by": 1, "co_organizers": 1, "club_id": 1}
    games = {g["_id"]: g async for g in ctx.db.games.find(query, fields)}
    results = {}
    for uid, gid in candidates.items():
        game = games.get(gid)
        actor = oid(uid)
        if game and can_manage_game(ctx.users.get(actor), game, ctx.members.get(actor, {}).get(game.get("club_id"))):
            results[uid] = {"game": str(gid), "title": game["title"]}
    return results


def schedule(game):
    start = int(game["start_at"].timestamp() * 1000)
    minutes = game["duration_minutes"]
    places = game["max_players"]
    return dict(start=start, end=start + minutes * 60000, places=places,
                price=game.get("price") or estimated_share(game))


def player_entry(user):
    status = user["looking_for_game"]
    return {**status, "_id": status["key"], "owner": user["_id"], "searching": True,
            "responses": status.get("suggestions", {}), "direction": "seek"}


def game_entry(game):
    recruitment = game["recruitment"]
    terms = schedule(game)
    return {**recruitment, **terms, "_id": game["_id"], "game": game["_id"], "direct": True,
            "responses": {}, "city": game["city"], "expires": terms["start"], "direction": "seek",
            "intent": "keeper" if recruitment.get("position") == "GK" else "players",
            "payer": "player", "kind": game.get("kind", "match"), "game_status": game["status"],
            "rate": game["hourly_rate"], "flexible_capacity": bool(game.get("flexible_capacity")),
            "target_players": game.get("target_players"), "payment_timing": game.get("payment_timing", "after")}


def active_search():
    return {"looking_for_game.expires": {"$gt": int(now().timestamp() * 1000)},
            "looking_for_game.hidden": {"$ne": True}}


async def entries(ctx, viewer, *, city="", keys=None, mine=False, following=None, club=None, since=None):
    """Merge two narrow projections before paging. Check visibility before counting a result."""
    games = {"status": {"$in": OPEN}, "start_at": {"$gt": now()}, "recruitment.at": {"$exists": True},
             "recruitment.hidden": {"$ne": True}}
    players = active_search()
    if keys is not None:
        games["_id"] = players["looking_for_game.key"] = {"$in": keys}
    if mine:
        games["recruitment.owner"] = viewer
        players["$or"] = [{"_id": viewer}, {f"looking_for_game.suggestions.{viewer}": {"$exists": True}}]
    if following is not None:
        players["_id"] = {"$in": following}
        if not mine:
            games["recruitment.owner"] = {"$in": following}
        elif viewer not in following:
            games["recruitment.owner"] = {"$in": []}
    for key, value in (("city_key", city.strip().casefold()), ("club", club), ("at", {"$gt": since} if since else None)):
        if value:
            games["recruitment." + key] = players["looking_for_game." + key] = value
    fields = {k: 1 for k in ("kind", "status", "city", "club_id", "created_by", "co_organizers", "start_at",
                             "duration_minutes", "max_players", "hourly_rate", "price", "is_public",
                             "flexible_capacity", "target_players", "payment_timing", "recruitment")}
    cursor = await ctx.db.games.aggregate([
        {"$match": games}, {"$project": {**fields, "at": "$recruitment.at"}},
        {"$unionWith": {"coll": "users", "pipeline": [
            {"$match": players}, {"$project": {"looking_for_game": 1, "at": "$looking_for_game.at"}},
        ]}},
        {"$sort": {"at": -1, "_id": -1}},
    ], batchSize=32)
    async with cursor:
        while batch := await cursor.to_list(32):
            await ctx.load([g["recruitment"]["owner"] if "recruitment" in g else g["_id"] for g in batch])
            ids = [g["_id"] for g in batch if "recruitment" in g]
            seats = {}
            if ids:
                async for seat in ctx.db.participants.find(
                    {"game_id": {"$in": ids}, "status": "confirmed"}, {"game_id": 1, "user_id": 1, "type": 1}
                ):
                    seats.setdefault(seat["game_id"], []).append(seat.get("user_id") if seat["type"] == "player" else None)
            for doc in batch:
                if "looking_for_game" in doc:
                    yield player_entry(doc)
                    continue
                info = doc["recruitment"]
                owner, cid = info["owner"], doc.get("club_id")
                if (not ctx.users[owner] or not can_manage_game(ctx.users[owner], doc, ctx.members[owner].get(cid))
                        or (info["club"] != cid if info["club"] else not doc.get("is_public"))
                        or not matches(doc, info["city_key"])):
                    continue
                roster = seats.get(doc["_id"], [])
                yield {**game_entry(doc), "confirmed": len(roster), "author_playing": owner in roster,
                       "playing": viewer in roster}
