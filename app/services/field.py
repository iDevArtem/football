"""The city field projects open games and player availability, with no separate roster."""

import re

from app.footbolink import supported_live
from app.repositories.games import current_game_conditions
from app.services.game_money import estimated_share
from app.services.community import OPEN, Audience, adult, matches, now, paired, restricted
from app.services.live import ACTIVE, remaining
from app.services.permissions import can_manage_game
from app.shared.contracts import oid


async def public_suggestions(ctx, row):
    candidates = {uid: item["suggestion"] for uid, item in row["responses"].items()
                  if item.get("suggestion") and item["state"] == "pending"}
    if not candidates:
        return {}
    query = {"_id": {"$in": list(candidates.values())}, "is_public": True,
             "status": {"$in": OPEN}, "start_at": {"$gt": now()}}
    fields = {"title": 1, "start_at": 1, "created_by": 1, "co_organizers": 1, "club_id": 1}
    games = {g["_id"]: g async for g in ctx.db.games.find(query, fields)}
    results = {}
    for uid, gid in candidates.items():
        game = games.get(gid)
        actor = oid(uid)
        if game and can_manage_game(ctx.users.get(actor), game, ctx.members.get(actor, {}).get(game.get("club_id"))):
            results[uid] = {"game": str(gid), "title": game["title"],
                            "start": int(game["start_at"].timestamp() * 1000)}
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


def recruitment_for(ctx, game, stamp):
    """Only a current, authorised call can contribute community details to a game."""
    info = game.get("recruitment")
    if (not info or info.get("hidden") or game["status"] not in OPEN or game["start_at"] <= stamp
            or not matches(game, info["city_key"])):
        return None
    owner, cid = info["owner"], game.get("club_id")
    if info["club"]:
        if info["club"] != cid:
            return None
    elif not game.get("is_public"):
        return None
    if not can_manage_game(ctx.users.get(owner), game, ctx.members[owner].get(cid)):
        return None
    return info


def has_open_places(status, count, capacity):
    return status in OPEN and status != "full" and count < capacity


async def public_calls(db, games, user):
    """Public summaries expose a badge only. Never copy the call or its author."""
    candidates = [game for game in games if game.get("is_public") and game.get("recruitment")
                  and not game["recruitment"].get("club")]
    if not candidates:
        return set()
    ctx = Audience(db)
    await ctx.load([g["recruitment"]["owner"] for g in candidates] + ([user["_id"]] if user else []))
    viewer = ctx.users.get(user["_id"]) if user else None
    stamp = now()
    result = set()
    for game in candidates:
        info = recruitment_for(ctx, game, stamp)
        if not info:
            continue
        author = ctx.users[info["owner"]]
        if not adult(author) or restricted(author):
            continue
        if not user or (viewer and ctx.visible(viewer, info)):
            result.add(game["_id"])
    return result


def visible_entry(ctx, row):
    if row.get("direct") and not row["has_call"]:
        # Publishing a game does not publish the organiser's community profile.
        return row["owner"] is None or row["owner"] == ctx.uid or paired(ctx.me, ctx.users.get(row["owner"]))
    return ctx.visible(ctx.me, row)


def live_badge(game, playing, stamp):
    live = game.get("live") or {}
    active = (game["status"] == "game_started" and game.get("kind") not in ("practice", "training")
              and live.get("state") in ACTIVE)
    badge: dict = {"live_active": active}
    # Only a confirmed player gets a snapshot of their own match. No lineups or events.
    match = live.get("current_match")
    if not active or not playing or not supported_live(live) or not match:
        return badge
    score = match.get("score")
    if not isinstance(score, list) or len(score) != 2 or not all(isinstance(n, int) for n in score):
        return badge
    badge["live_score"] = score
    timer = (live.get("clocks") or {}).get("period")
    if timer and live["state"] == "running":
        duration = live["rules"]["period_seconds"] * 1000
        left = remaining(timer, int(stamp.timestamp() * 1000))
        if 0 < left <= duration:
            badge["live_minute"] = (duration * match["period"] - left) // 60000 + 1
    return badge


def game_entry(game, info):
    recruitment = info or {"owner": game.get("created_by"), "club": None,
                           "description": "", "area": "", "level": None, "position": None}
    terms = schedule(game)
    return {**recruitment, **terms, "_id": game["_id"], "game": game["_id"], "direct": True, "has_call": bool(info),
            "responses": {}, "title": game.get("title", ""), "city": game.get("city") or "",
            "expires": terms["start"], "direction": "seek",
            "intent": "keeper" if recruitment.get("position") == "GK" else "players",
            "payer": "player", "kind": game.get("kind", "match"), "game_status": game["status"],
            "venue": (game.get("location") or {}).get("title"),
            "public": bool(game.get("is_public")), "rate": game["hourly_rate"], "price_pending": bool(game.get("price_pending")), "flexible_capacity": bool(game.get("flexible_capacity")),
            "target_players": game.get("target_players"), "payment_timing": game.get("payment_timing", "after")}


def active_search():
    return {"looking_for_game.expires": {"$gt": int(now().timestamp() * 1000)},
            "looking_for_game.hidden": {"$ne": True}}


async def entries(ctx, viewer, *, city="", keys=None, mine=False, following=None, club=None, since=None,
                  include_public=False, chronological=False, searches_only=False):
    """The field includes ordinary public games. Chat, alerts and actions only use explicit posts."""
    stamp = now()
    posted = {"status": {"$in": OPEN}, "start_at": {"$gt": stamp}, "recruitment.at": {"$exists": True},
              "recruitment.hidden": {"$ne": True}}
    players = active_search()
    if mine:
        posted["recruitment.owner"] = viewer
        players["$or"] = [{"_id": viewer}, {f"looking_for_game.suggestions.{viewer}": {"$exists": True}}]
    if following is not None:
        players["_id"] = {"$in": following}
        if not mine:
            posted["recruitment.owner"] = {"$in": following}
        elif viewer not in following:
            posted["recruitment.owner"] = {"$in": []}
    for key, value in (("city_key", city.strip().casefold()), ("club", club), ("at", {"$gt": since} if since else None)):
        if value:
            posted["recruitment." + key] = players["looking_for_game." + key] = value
    # Following a player must never disclose games via a hidden profile.
    public = include_public and following is None and not since
    games = posted
    if public:
        upcoming = {"is_public": True, "$or": current_game_conditions(stamp)}
        if mine:
            upcoming["created_by"] = viewer
        if club:
            upcoming["club_id"] = club
        games = {"$or": [posted, upcoming]}
    if keys is not None:
        games["_id"] = players["looking_for_game.key"] = {"$in": keys}
    fields = {k: 1 for k in ("kind", "title", "status", "city", "club_id", "created_by", "co_organizers", "start_at",
                             "duration_minutes", "max_players", "hourly_rate", "price", "price_pending", "is_public", "location.title",
                             "flexible_capacity", "target_players", "payment_timing", "recruitment",
                             "live.state", "live.schema_version", "live.sport_code", "live.current_match.score",
                             "live.current_match.period", "live.clocks.period", "live.rules.period_seconds")}
    pipeline = [{"$match": games}, {"$project": {**fields, "at": {"$ifNull": ["$recruitment.at", "$created_at"]}}}]
    if public:
        # Use the same city as the public schedule, including older club games without a saved city.
        if city.strip():
            city_filter = re.compile("^" + re.escape(city.strip()) + "$", re.I)
            pipeline.append({"$match": {"$or": [{"city": city_filter}, {"club_id": {"$ne": None}}]}})
        pipeline.extend([
            {"$lookup": {"from": "clubs", "localField": "club_id", "foreignField": "_id",
                         "pipeline": [{"$project": {"city": 1}}], "as": "club_info"}},
            {"$set": {"city": {"$ifNull": [{"$first": "$club_info.city"}, "$city"]}}},
        ])
        if city.strip():
            pipeline.append({"$match": {"city": city_filter}})
    searches = [
        {"$match": players},
        {"$project": {"looking_for_game": 1, "at": "$looking_for_game.at",
                      "start_at": {"$toDate": "$looking_for_game.start"}}},
    ]
    if searches_only:
        pipeline = searches
    else:
        pipeline.append({"$unionWith": {"coll": "users", "pipeline": searches}})
    order = {"start_at": 1, "_id": 1} if chronological else {"at": -1, "_id": -1}
    if public and not chronological:
        pipeline.append({"$set": {"started": {"$eq": ["$status", "game_started"]}}})
        order = {"started": -1, **order}
    pipeline.append({"$sort": order})
    source = ctx.db.users if searches_only else ctx.db.games
    cursor = await source.aggregate(pipeline, batchSize=32)
    async with cursor:
        while batch := await cursor.to_list(32):
            await ctx.load([doc["_id"] if "looking_for_game" in doc else doc["created_by"]
                            for doc in batch if "looking_for_game" in doc or doc.get("created_by")]
                           + [doc["recruitment"]["owner"] for doc in batch if doc.get("recruitment")])
            ids = [g["_id"] for g in batch if "looking_for_game" not in g]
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
                info = recruitment_for(ctx, doc, stamp)
                # A public game can outlive its call or have a narrower club-only audience for the call.
                if info and public and doc.get("is_public") and not ctx.visible(ctx.users[viewer], info):
                    info = None
                if not info and not (public and doc.get("is_public")):
                    continue
                # Match serialize_game for older public matches with omitted terms.
                doc.setdefault("max_players", 15)
                doc.setdefault("duration_minutes", 90)
                doc.setdefault("hourly_rate", 600)
                row = game_entry(doc, info)
                owner = row["owner"]
                if mine and owner != viewer:
                    continue
                roster = seats.get(doc["_id"], [])
                free = has_open_places(doc["status"], len(roster), doc["max_players"])
                playing = viewer in roster
                yield {**row, "confirmed": len(roster), "author_playing": owner is not None and owner in roster,
                       "recruiting": bool(info) and free, "playing": playing, **live_badge(doc, playing, stamp)}
