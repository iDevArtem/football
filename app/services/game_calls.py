"""A recruitment post advertises one game. Only its actual roster owns seats."""

from app.services.game_money import estimated_share
from app.services.community import OPEN, now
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


async def refresh_recruitment(ctx, rows, viewer):
    posts = [r for r in rows if r.get("direct")]
    if not posts:
        return
    await ctx.load([r["owner"] for r in posts])
    query = {"_id": {"$in": [r["game"] for r in posts]}, "status": {"$in": OPEN},
             "start_at": {"$gt": now()}}
    fields = {k: 1 for k in ("kind", "city", "club_id", "created_by", "co_organizers", "start_at",
                             "duration_minutes", "max_players", "hourly_rate", "price", "is_public",
                             "flexible_capacity", "target_players", "payment_timing")}
    games = {g["_id"]: g async for g in ctx.db.games.find(query, fields)}
    seats = {}
    if games:
        async for seat in ctx.db.participants.find(
            {"game_id": {"$in": list(games)}, "status": "confirmed"},
            {"game_id": 1, "user_id": 1, "type": 1},
        ):
            seats.setdefault(seat["game_id"], []).append(seat.get("user_id") if seat["type"] == "player" else None)
    for row in posts:
        game = games.get(row["game"])
        owner = row["owner"]
        cid = game and game.get("club_id")
        if (not game or not can_manage_game(ctx.users[owner], game, ctx.members[owner].get(cid))
                or (row["club"] != cid if row["club"] else not game.get("is_public"))
                or (game.get("city") or "").casefold() != row["city_key"]):
            row["unavailable"] = True
            continue
        row.update(schedule(game))
        row["expires"] = min(row["expires"], row["start"])
        roster = seats.get(row["game"], [])
        row.update(kind=game.get("kind", "match"), confirmed=len(roster), rate=game["hourly_rate"],
                   flexible_capacity=bool(game.get("flexible_capacity")),
                   target_players=game.get("target_players"), payment_timing=game.get("payment_timing", "after"),
                   author_playing=owner in roster, playing=viewer in roster)
