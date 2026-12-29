"""Role-specific read models. Never publish account names, raw evidence, or attendance lists."""

from app.footbolink import CALENDAR
from app.services import training as rules
from app.services.community import adult
from app.shared.availability import MIN
from app.shared.contracts import oid


def select(row, *keys):
    return {key: row[key] for key in keys if key in row}


def alias(ctx, actor):
    other = ctx.users.get(oid(actor))
    if other and (other == ctx.me or ctx.listed(ctx.me, other)):
        return (other.get("community") or {}).get("alias", "Игрок")
    return "Участник"


def rating(items):
    reviews = [r for item in items for r in item["reviews"].values()]
    return {"reviews": reviews, "rating": round(sum(x["stars"] for x in reviews) / len(reviews), 1)
            if reviews else None}


def offer_view(doc, offer, now, mine=False):
    category = offer["category"]
    valid = rules.approved(doc, category, now)
    starts = [t for t in offer["starts"] if rules.free(doc, t, t + offer["duration"] * MIN, now)]
    return {
        **offer, "owner": doc["_id"], "provider": doc["profile"], "slots": starts,
        "starts": offer["starts"] if mine else starts, "mine": mine, "valid": valid,
        "verified": valid and category in rules.QUALIFIED,
        **rating(o for o in doc["orders"].values() if o["offer"] == offer["id"]
                 and o["terms"]["category"] == category and o["terms"]["club"] == offer["club"]
                 and o["state"] == "completed"),
    }


async def rentals(ctx, now):
    actor = str(ctx.uid)
    result = []
    async for raw in ctx.db.venues.find({}):
        view = CALENDAR.project(raw)
        if not view:
            continue
        for key, b in view["bookings"].items():
            if (b["owner"] == actor and b["state"] == "confirmed" and b["start"] > now
                    and not b.get("game") and not b.get("cancel_requested") and b["space"] in view["spaces"]):
                result.append({"venue": str(raw["_id"]), "booking": key, "start": b["start"], "end": b["end"],
                               "name": view["venue"]["name"] + " · " + view["spaces"][b["space"]]["name"]})
    return result


async def lesson_view(ctx, doc, item, now, accepted, *, summary=False):
    owner, viewer = doc["_id"], str(ctx.uid)
    mine = owner == viewer
    player = item["players"].get(viewer)
    access = rules.lesson_access(ctx, doc, item, viewer)
    invited = False
    if not mine and access and item["state"] == "open":
        invited = rules.permit_invite(ctx, owner, viewer, item["club"]) and (
            viewer in item["invited"] or bool(item["call"] and await accepted(ctx, item, owner)))
    valid = rules.approved(doc, item["coach"], now)
    can_join = bool(access and valid and item["state"] == "open" and item["start"] > now
                    and not mine and (not item["private"] or invited))
    if player and player["state"] == "left" and not (can_join or invited or player["bill"]["paid"]):
        return None
    if not (mine or player or can_join or invited):
        return None
    data = select(item, "title", "city", "id", "club", "format", "coach", "price", "start", "end", "duration",
                  "zone", "series", "state", "capacity", "private", "revision", "exercises")
    data.update(owner=owner, mine=mine, valid=valid, invited=invited,
                count=rules.main_count(item), reserve=len(item["queue"]) - rules.main_count(item),
                can_join=can_join, place=item["place"], reviewed=viewer in item["reviews"],
                host=(doc.get("profile") or {}).get("name", "Организатор") if access or mine else "Организатор")
    visible = access and (mine or can_join or invited or player and player["state"] != "left")
    if not visible and not mine:
        data.update(place="Место скрыто", exercises=[], count=0, reserve=0)
    if summary:
        result = select(data, "id", "title", "city", "place", "host", "club", "state", "start", "duration",
                        "mine", "invited", "can_join", "count", "capacity")
        if player:
            result["my"] = select(player, "state")
        return result
    if visible:
        data.update(rating([item]))
    if mine:
        data["rental"] = item.get("rental")
        data["invites"] = [{"id": key, "name": alias(ctx, key)} for key in item["invited"]]
        data["players"] = []
        ordered = item["queue"] + [k for k, p in item["players"].items() if p["state"] == "left"]
        for index, key in enumerate(ordered, 1):
            member = item["players"][key]
            data["players"].append({
                **select(member, "entry", "state", "manual", "present", "bill"),
                "name": alias(ctx, key) + f" · №{index}",
                "advice": member["advice"] if rules.lesson_access(ctx, doc, item, key) else "",
            })
    elif player:
        data["my"] = {**select(player, "entry", "state", "manual", "present", "bill"),
                      "advice": player["advice"] if access else ""}
        if viewer in item["queue"] and player["state"] == "reserve":
            data["position"] = [k for k in item["queue"] if item["players"][k]["state"] == "reserve"].index(viewer) + 1
    return data


def order_view(ctx, doc, order, now):
    owner, actor, client = doc["_id"], str(ctx.uid), order["client"]
    admin = bool(ctx.account.get("is_super_admin") and actor not in (owner, client))
    state = rules.elapsed(order, now)
    valid = rules.approved(doc, order["terms"]["category"], now)
    if actor not in (owner, client) and not (admin and state == "disputed"):
        return None
    result = select(order, "id", "terms", "provider", "bill", "start", "end", "revision", "until", "deadline")
    result.update(state=state, owner=owner, mine=owner == actor, admin=admin,
                  valid=valid, reviewed=bool(order["reviews"]), customer=alias(ctx, client),
                  history=[select(h, "at", "action", "note") for h in order["history"]],
                  field_booked=bool(order["rental"]))
    if actor == client:
        result["rental"] = order["rental"]
    return result


async def workspace(ctx, now, accepted, *, player=False, work=False):
    actor = str(ctx.uid)
    admin = not player and bool(ctx.account.get("is_super_admin"))
    clubs = [{"id": str(cid), "name": ctx.clubs[cid]["name"], "manage": ctx.manages(ctx.me, cid),
              "coach": "coach" in row["roles"]} for cid, row in ctx.members[ctx.uid].items()]
    me = await ctx.db.users.find_one({"_id": ctx.uid}, {"training_alerts": 1})
    result = {
        "id": actor, "admin": admin, "wide": adult(ctx.me), "alerts": bool(me.get("training_alerts")),
        "clubs": clubs, "lessons": [], "orders": [], "offers": [],
        "checks": {}, "requests": [], "profile": None, "rentals": await rentals(ctx, now),
    }
    query = {}
    if player:
        query["_id"] = {"$ne": actor}
    elif work and not admin:
        query["_id"] = actor
    docs = await ctx.db.football_training.find(query, {"receipts": 0, "outbox": 0, "tickets": 0}).to_list()
    people = set()
    for doc in docs:
        people.add(oid(doc["_id"]))
        if admin:
            people.update(oid(x["client"]) for x in doc["orders"].values() if x["state"] == "disputed")
        if doc["_id"] == actor:
            for lesson in doc["lessons"].values():
                people.update(oid(x) for x in [*lesson["players"], *lesson["invited"]])
            people.update(oid(x["client"]) for x in doc["orders"].values())
    await ctx.load(people)
    for doc in docs:
        owner = doc["_id"]
        mine = owner == actor
        rules.advance(doc, now, notify=False)
        if mine:
            result["profile"] = doc["profile"]
            result["checks"] = {k: select(v, "pending", "until", "note") for k, v in doc["checks"].items()}
        elif admin:
            for category, record in doc["checks"].items():
                if record.get("pending"):
                    result["requests"].append({**record["pending"], "category": category, "owner": owner,
                                               "profile": doc["profile"]})
        if work and not mine:
            # Moderation is independent of the administrator's personal bookings.
            for order in doc["orders"].values():
                if admin and order["state"] == "disputed" and order["client"] != actor:
                    outcome = order_view(ctx, doc, order, now)
                    if outcome:
                        result["orders"].append(outcome)
            continue
        for item in doc["lessons"].values():
            row = await lesson_view(ctx, doc, item, now, accepted)
            if row:
                result["lessons"].append(row)
        for offer in doc["offers"].values():
            if mine or (offer["active"] and rules.allowed(ctx, owner, actor, offer["club"])
                        and rules.approved(doc, offer["category"], now)):
                result["offers"].append(offer_view(doc, offer, now, mine))
        for order in doc["orders"].values():
            if player and order["client"] != actor:
                continue
            outcome = order_view(ctx, doc, order, now)
            if outcome:
                result["orders"].append(outcome)
    result["lessons"].sort(key=lambda x: x["start"])
    result["orders"].sort(key=lambda x: x["start"], reverse=True)
    return result
