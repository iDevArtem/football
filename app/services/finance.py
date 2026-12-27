"""Footbolink financial views. Existing charges remain owned by their source."""

from app.repositories.club_memberships import ClubMembershipRepository
from app.footbolink import CALENDAR, PRODUCT
from app.services.booking import manages
from app.services.game_money import balance, belongs, has_collection, money_state
from app.services.permissions import can_manage_game
from app.services.privacy import serialize_roster_for_viewer
from app.services.training import advance
from app.shared import finance, plans
from app.shared.availability import status
from app.shared.contracts import check, oid


async def members(ctx, cid):
    rows = await ClubMembershipRepository(ctx.db).list_by_club(cid, status="active")
    return {str(row["user_id"]): row for row in rows}


def millis(value):
    return int(value.timestamp() * 1000) if value else 0


def collects(ctx, game):
    direct = ctx.uid == game.get("created_by") or ctx.uid in (game.get("co_organizers") or [])
    started = ctx.uid == (game.get("collection") or {}).get("started_by")
    membership = ctx.members[ctx.uid].get(game.get("club_id"))
    return (direct or started) and can_manage_game(ctx.account, game, membership)


def active(player):
    return player.get("status") in ("confirmed", "reserve")


def access(doc, member, actor, now):
    if not member or member["status"] != "active":
        return []
    if "owner" in member["roles"]:
        return list(finance.ALL)
    grant = doc["grants"].get(actor)
    if (grant and grant["until"] > now and grant["membership"] == str(member["_id"])
            and grant["at"] > millis(member.get("last_exit_at"))):
        return grant["rights"]
    return []


async def collection(ctx, game):
    manager = collects(ctx, game)
    gid = game["_id"]
    payments = await ctx.db.payments.find({"game_id": gid}).to_list()
    if not has_collection(game, payments):
        return None
    participants = await ctx.db.participants.find({"game_id": gid}).sort("position", 1).to_list()
    people = {p["_id"]: p for p in participants}
    payers = {p["participant_id"] for p in payments}
    relevant = [p for p in participants if manager or belongs(ctx.uid, p)]
    names = {p["id"]: p["display_name"] for p in await serialize_roster_for_viewer(
        ctx.db, relevant, ctx.account, games=[game]
    )}
    lines = []
    for pay in payments:
        person = people.get(pay["participant_id"], {})
        mine = belongs(ctx.uid, person)
        if not manager and not mine:
            continue
        included = active(person) and pay["status"] != "not_played"
        bill = balance(pay, active(person))
        if not included and not bill["net"] and not bill["returned"]:
            continue
        pid = str(pay["participant_id"])
        history = [{k: row[k] for k in ("at", "action", "delta", "method", "note")}
                   for row in money_state(pay)["history"]]
        lines.append({**bill, "id": pid, "name": names.get(pid) or "Участник", "mine": mine,
                      "included": included, "method": pay.get("payment_method"), "history": history})
    if not lines and not manager:
        return None
    result = {"id": str(gid), "manager": manager, "title": game.get("title") or "Футбол",
              "at": millis(game.get("start_at")), "state": game["status"], "lines": lines}
    if manager:
        info = game.get("collection") or {}
        total = int(game.get("total_cost") or 0) * 100
        charged = sum(x["amount"] for x in lines)
        net = sum(x["net"] for x in lines)
        missing = any(active(p) and p["_id"] not in payers for p in participants)
        final = (not missing and charged == net and all(not (x["debt"] or x["refund_due"]) for x in lines))
        rounding = int(info.get("rounding", 0))
        unchanged = (info.get("product") == PRODUCT and charged == total + rounding
                     and sum(x["included"] for x in lines) == info.get("playing"))
        result.update(total=total, charged=charged, net=net, rounding=rounding, missing=missing,
                      eligible=bool(unchanged and final and rounding > 0 and game["status"] == "closed"),
                      club=str(game["club_id"]) if game.get("club_id") else None)
    return result


async def game_rows(ctx):
    own = await ctx.db.participants.distinct("game_id", {"$or": [
        {"type": "player", "user_id": ctx.uid}, {"type": "friend", "added_by_user_id": ctx.uid}
    ]})
    query = {"status": {"$in": ["payment_collection", "closed"]},
             "$or": [{"created_by": ctx.uid}, {"co_organizers": ctx.uid},
                     {"collection.started_by": ctx.uid}, {"_id": {"$in": own}}]}
    result = []
    async for game in ctx.db.games.find(query, {"live": 0, "payment_details": 0}).sort("start_at", -1):
        row = await collection(ctx, game)
        if row:
            result.append(row)
    return result


def obligation(item, bill, kind, title, manager, state, at, cancelled=False, **extra):
    charge = 0 if cancelled else bill["amount"]
    net = bill["paid"] - bill["refunded"]
    return {"kind": kind, "title": title, "id": item["id"], "manager": manager, "state": state,
            "at": at, "amount": charge, "net": net, "returned": bill["refunded"],
            "refund_due": max(0, net - charge),
            "debt": 0 if state == "disputed" else max(0, charge - net), **extra}


async def statements(ctx, now):
    actor = str(ctx.uid)
    rows = []
    async for raw in ctx.db.venues.find({}):
        view = CALENDAR.project(raw)
        if not view:
            continue
        manager = manages(view, ctx.account)
        for b in view["bookings"].values():
            if b["owner"] != actor and not manager:
                continue
            state = status(b, now)
            if state in ("requested", "rejected", "block"):
                continue
            rows.append(obligation(b, b, "booking", view["venue"]["name"], manager, state, b["start"],
                                   state in ("cancelled", "expired"), venue=str(raw["_id"]),
                                   mine=b["owner"] == actor))
    async for doc in ctx.db.football_training.find({}, {"tickets": 1, "lessons": 1, "orders": 1, "checks": 1}):
        advance(doc, now, notify=False)
        manager = doc["_id"] == actor
        for item in doc["orders"].values():
            mine = item["client"] == actor
            state = item["state"]
            if (manager or mine) and state in ("confirmed", "performed", "completed", "disputed", "cancelled"):
                rows.append(obligation(item, item["bill"], "order", item["terms"]["title"], manager,
                                       state, item["start"], state == "cancelled", mine=mine))
        for item in doc["lessons"].values():
            for player, reg in item["players"].items():
                if player != actor and not manager:
                    continue
                cancelled = reg["state"] != "main" or item["state"] == "cancelled"
                if reg["ticket"] or cancelled and not reg["bill"]["paid"]:
                    continue
                rows.append(obligation(item, reg["bill"], "lesson", item["title"], manager,
                                       "cancelled" if cancelled else item["state"], item["start"], cancelled,
                                       mine=player == actor, entry=reg["entry"][-6:]))
        for item in doc["tickets"].values():
            if manager or item["player"] == actor:
                rows.append(obligation(item, item["bill"], "ticket", "Абонемент", manager,
                                       "expired" if item["until"] <= now else "issued",
                                       item["created"], mine=item["player"] == actor))
    return sorted(rows, key=lambda x: x["at"], reverse=True)


async def club_view(ctx, club, now):
    actor = str(ctx.uid)
    membership = ctx.members[ctx.uid].get(oid(club))
    check(membership)
    doc = await finance.read(ctx.db, PRODUCT, "club", club)
    rights = access(doc, membership, actor, now)
    owner = "owner" in membership["roles"]
    full = "read" in rights
    data = {"version": doc["version"], "rights": rights, "owner": owner,
            "name": ctx.clubs[oid(club)]["name"], "currency": doc["currency"],
            "fees": [x for x in doc["fees"].values() if full or x["member"] == actor],
            "people": [], "grants": {}, "entries": [], "audit": []}
    if not full:
        return data
    roster = await members(ctx, oid(club))
    people = await ctx.db.users.find({"_id": {"$in": [oid(x) for x in roster]}, "is_active": {"$ne": False}},
                                     {"display_name": 1, "first_name": 1}).to_list()
    data["people"] = [{"id": str(u["_id"]), "name": u.get("display_name") or u.get("first_name") or "Игрок"}
                      for u in people]
    if owner:
        data["grants"] = {k: v for k, v in doc["grants"].items() if access(doc, roster.get(k), k, now)}
    data.update(entries=list(reversed(doc["entries"])), balance=finance.posted(doc),
                reconciliation=doc.get("reconciliation"), audit=list(reversed(doc["audit"])))
    return data


async def club_command(ctx, club, cmd, doc, ident, now):
    member = ctx.members[ctx.uid].get(oid(club))
    check(member)
    actor = str(ctx.uid)
    rights = access(doc, member, actor, now)
    if cmd.action in ("grant", "fee"):
        check(cmd.member, "Выберите участника", 422)
        roster = await members(ctx, oid(club))
        target = roster.get(cmd.member)
        check(target and await ctx.db.users.find_one({"_id": oid(cmd.member), "is_active": {"$ne": False}}),
              "Участник недоступен", 404)
    if cmd.action == "grant":
        check("owner" in member["roles"] and "owner" not in target["roles"] and cmd.member != actor)
        if cmd.rights:
            check(cmd.until and cmd.until > now, "Укажите будущую дату окончания доступа", 422)
            doc["grants"][cmd.member] = {"at": now, "membership": str(target["_id"]),
                                         "rights": sorted({"read", *cmd.rights}), "until": cmd.until}
        else:
            doc["grants"].pop(cmd.member, None)
    elif cmd.action == "export":
        check("reconcile" in rights)
        period = now // plans.DAY
        plans.reserve(doc, "exports", period, ident, plans.policy(doc, now, pilot=True))
    elif cmd.action == "rounding":
        check("confirm" in rights and cmd.target)
        game = await ctx.db.games.find_one({"_id": oid(cmd.target), "club_id": oid(club), "status": "closed"})
        check(game and collects(ctx, game), "Нужны права на завершённый сбор этой игры")
        row = await collection(ctx, game)
        check(row and row["eligible"] and row["rounding"] == cmd.amount,
              "Состав или расчёт изменился. Проверьте оплату и возвраты.", 409)
        check(cmd.target not in doc["sources"], "Разница уже внесена", 409)
        doc["sources"].append(cmd.target)
        finance.movement(doc, ident, now, actor, "rounding", row["rounding"], "Округление за игру", cmd.target)
    else:
        finance.apply_entry(doc, ident, actor, now, cmd, rights)
    doc["audit"].append({"at": now, "actor": actor, "id": ident, "action": cmd.action, "note": cmd.note,
                         "target": cmd.target, "member": cmd.member, "rights": cmd.rights, "until": cmd.until})

