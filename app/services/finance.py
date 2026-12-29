"""Footbolink financial views. Existing charges remain owned by their source."""

from collections import defaultdict

from app.repositories.games import EDITABLE_REGISTRATION_STATUSES

from app.repositories.club_memberships import ClubMembershipRepository
from app.footbolink import CALENDAR, PRODUCT
from app.services.game_money import balance, belongs, estimated_share, has_collection, money_state
from app.services.permissions import can_manage_game
from app.services.privacy import serialize_roster_for_viewer
from app.services.training import order_state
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


def taking_advances(game):
    return game.get("payment_timing") == "before" and game["status"] in (
        *EDITABLE_REGISTRATION_STATUSES, "game_started", "finished"
    )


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


def payment_history(payment):
    return [{k: row[k] for k in ("at", "action", "delta", "method", "note")}
            for row in money_state(payment)["history"]]


def payment_line(ctx, pay, person, manager, cancelled, provisional=False):
    mine = belongs(ctx.uid, person)
    if not manager and not mine:
        return None
    included = not cancelled and active(person) and pay["status"] != "not_played"
    if provisional:
        included = included and person.get("status") == "confirmed"
    bill = balance(pay, included)
    if provisional and included:
        # A deposit is held until the final split. It is not an outstanding debt or a refund.
        bill.update(amount=bill["net"], debt=0, refund_due=0)
    if not included and not bill["net"] and not bill["returned"]:
        return None
    return {**bill, "id": str(pay["participant_id"]), "mine": mine,
            "included": included, "method": pay.get("payment_method")}


async def history_for(ctx, gid, pid, version):
    missing = "Запись оплаты не найдена"
    game = await ctx.db.games.find_one(
        {"_id": gid},
        {"live": 0, "payment_details": 0},
    )
    check(game, missing, 404)
    person = await ctx.db.participants.find_one({"_id": pid, "game_id": gid}) or {}
    manager = collects(ctx, game)
    check(manager or belongs(ctx.uid, person), missing, 404)
    pay = await ctx.db.payments.find_one({"game_id": gid, "participant_id": pid}, {"settlement.receipts": 0})
    cancelled = game["status"] == "cancelled"
    check(pay and (cancelled or taking_advances(game) or has_collection(game, [pay])), missing, 404)
    line = payment_line(ctx, pay, person, manager, cancelled, taking_advances(game))
    check(line, missing, 404)
    check(line["version"] == version, "Запись изменилась. Обновите расчёт.", 409)
    return payment_history(pay)


def collection(ctx, game, payments, participants, names, *, summary):
    manager = collects(ctx, game)
    gid = game["_id"]
    cancelled = game["status"] == "cancelled"
    provisional = taking_advances(game)
    if (cancelled and not payments) or (not cancelled and not provisional and not has_collection(game, payments)):
        return None
    people = {p["_id"]: p for p in participants}
    payers = {p["participant_id"] for p in payments}
    lines = []
    for pay in payments:
        person = people.get(pay["participant_id"], {})
        line = payment_line(ctx, pay, person, manager, cancelled, taking_advances(game))
        if not line:
            continue
        line["name"] = names.get(line["id"]) or "Участник"
        if not summary:
            line["history"] = payment_history(pay)
        lines.append(line)
    if provisional and manager:
        for pid, person in people.items():
            if pid not in payers and person["status"] == "confirmed":
                line = payment_line(ctx, {"participant_id": pid, "status": "pending"}, person, manager, False, True)
                lines.append({**line, "history": [], "name": names.get(str(pid)) or "Участник"})
    if not lines and (cancelled or not manager):
        return None
    result = {"id": str(gid), "manager": manager, "title": game.get("title") or "Футбол",
              "at": millis(game.get("start_at")), "state": game["status"], "lines": lines}
    if provisional:
        result.update(provisional=True, suggested=estimated_share(game) * 100)
    if manager:
        info = game.get("collection") or {}
        total = int(game.get("total_cost") or 0) * 100
        charged = sum(x["amount"] for x in lines)
        net = sum(x["net"] for x in lines)
        missing = not provisional and not cancelled and any(active(p) and p["_id"] not in payers for p in participants)
        final = (not missing and charged == net and all(not (x["debt"] or x["refund_due"]) for x in lines))
        rounding = int(info.get("rounding", 0))
        unchanged = (info.get("product") == PRODUCT and charged == total + rounding
                     and sum(x["included"] for x in lines) == info.get("playing"))
        result.update(total=total, charged=charged, net=net, rounding=rounding, missing=missing,
                      eligible=bool(unchanged and final and rounding > 0 and game["status"] == "closed"),
                      club=str(game["club_id"]) if game.get("club_id") else None)
    return result


async def collections_for(ctx, games, *, summary):
    if not games:
        return []
    query = {"game_id": {"$in": [g["_id"] for g in games]}}
    projection = {"settlement.receipts": 0}
    if summary:
        projection["settlement.history"] = 0
    payments, participants = defaultdict(list), defaultdict(list)
    async for pay in ctx.db.payments.find(query, projection):
        payments[pay["game_id"]].append(pay)
    async for person in ctx.db.participants.find(query).sort("position", 1):
        participants[person["game_id"]].append(person)
    managed = {g["_id"] for g in games if collects(ctx, g)}
    visible = [p for gid, people in participants.items() for p in people
               if gid in managed or belongs(ctx.uid, p)]
    names = {p["id"]: p["display_name"] for p in await serialize_roster_for_viewer(
        ctx.db, visible, ctx.account, games=games
    )}
    result = []
    for game in games:
        gid = game["_id"]
        row = collection(ctx, game, payments[gid], participants[gid], names, summary=summary)
        if row:
            result.append(row)
    return result


async def game_rows(ctx, *, summary=False):
    own = await ctx.db.participants.distinct("game_id", {"$or": [
        {"type": "player", "user_id": ctx.uid}, {"type": "friend", "added_by_user_id": ctx.uid}
    ]})
    query = {"$and": [
        {"$or": [{"status": {"$in": ["payment_collection", "closed", "cancelled"]}}, {"payment_timing": "before"}]},
        {"$or": [{"created_by": ctx.uid}, {"co_organizers": ctx.uid},
                 {"collection.started_by": ctx.uid}, {"_id": {"$in": own}}]},
    ]}
    games = await ctx.db.games.find(query, {"live": 0, "payment_details": 0}).sort("start_at", -1).to_list()
    return await collections_for(ctx, games, summary=summary)


def obligation(item, bill, kind, title, manager, state, at, cancelled=False, **extra):
    charge = 0 if cancelled else bill["amount"]
    net = bill["paid"] - bill["refunded"]
    return {"kind": kind, "title": title, "id": item["id"], "manager": manager, "state": state,
            "at": at, "amount": charge, "net": net, "returned": bill["refunded"],
            "refund_due": max(0, net - charge),
            "debt": 0 if state == "disputed" else max(0, charge - net), **extra}


async def training_rows(db, actor, *, personal=False):
    manager = False if personal else {"$eq": ["$_id", actor]}

    def selected(name, own, fields):
        items = {"$filter": {"input": {"$objectToArray": "$" + name}, "as": "x",
                             "cond": {"$or": [manager, own]}}}
        return {"$map": {"input": items, "as": "x", "in": {"id": "$$x.v.id", **fields}}}

    def fields(*keys):
        return {k: "$$x.v." + k for k in keys}

    mine = "$$x.v.players." + actor
    projection = {
        "checks": 1,
        "orders": selected("orders", {"$eq": ["$$x.v.client", actor]},
                           fields("client", "state", "start", "until", "deadline", "terms", "bill")),
        "lessons": selected("lessons", {"$ne": [{"$type": mine}, "missing"]}, {
            **fields("title", "start", "state"),
            "players": {"$cond": [manager, "$$x.v.players", {actor: mine}]},
        }),
        "tickets": selected("tickets", {"$eq": ["$$x.v.player", actor]},
                            fields("player", "created", "bill")),
    }
    return await db.football_training.aggregate([
        {"$project": projection},
        {"$match": {"$or": [{name + ".0": {"$exists": True}} for name in ("orders", "lessons", "tickets")]}},
        {"$unset": ["orders.bill.payments", "tickets.bill.payments"]},
    ])


async def statements(ctx, now, *, personal=False, work=False):
    actor = str(ctx.uid)
    rows = []
    venues = await CALENDAR.booking_rows(
        ctx.db.venues, actor, admin=bool(ctx.account.get("is_super_admin")), personal=personal,
    )
    async for raw in venues:
        if work and not raw["manager"]:
            continue
        for b in raw["bookings"]:
            state = status(b, now)
            if state in ("requested", "rejected", "block"):
                continue
            rows.append(obligation(b, b, "booking", raw["name"], raw["manager"], state, b["start"],
                                   state in ("cancelled", "expired"), venue=str(raw["_id"]),
                                   mine=b["owner"] == actor))
    async for doc in await training_rows(ctx.db, actor, personal=personal):
        manager = doc["_id"] == actor
        if work and not manager:
            continue
        for item in doc["orders"]:
            mine = item["client"] == actor
            state = order_state(doc, item, now)
            if (manager or mine) and state in ("confirmed", "performed", "completed", "disputed", "cancelled"):
                rows.append(obligation(item, item["bill"], "order", item["terms"]["title"], manager,
                                       state, item["start"], state == "cancelled", mine=mine))
        for item in doc["lessons"]:
            for player, reg in item["players"].items():
                if player != actor and not manager:
                    continue
                cancelled = reg["state"] != "main" or item["state"] == "cancelled"
                if reg.get("ticket") or cancelled and not reg["bill"]["paid"]:
                    continue
                rows.append(obligation(item, reg["bill"], "lesson", item["title"], manager,
                                       "cancelled" if cancelled else item["state"], item["start"], cancelled,
                                       mine=player == actor, entry=reg["entry"][-6:]))
        # Only historical receipts are visible. Never charge a remaining balance or a covered lesson.
        for item in doc.get("tickets") or ():
            bill = item["bill"]
            if bill["paid"] and (manager or item["player"] == actor):
                rows.append(obligation(item, {**bill, "amount": bill["paid"] - bill["refunded"]},
                                       "archive", "Оплата тренировок", manager, "archived",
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
        row = next(iter(await collections_for(ctx, [game], summary=True)), None)
        check(row and row["eligible"] and row["rounding"] == cmd.amount,
              "Состав или расчёт изменился. Проверьте оплату и возвраты.", 409)
        check(cmd.target not in doc["sources"], "Разница уже внесена", 409)
        doc["sources"].append(cmd.target)
        finance.movement(doc, ident, now, actor, "rounding", row["rounding"], "Округление за игру", cmd.target)
    else:
        finance.apply_entry(doc, ident, actor, now, cmd, rights)
    doc["audit"].append({"at": now, "actor": actor, "id": ident, "action": cmd.action, "note": cmd.note,
                         "target": cmd.target, "member": cmd.member, "rights": cmd.rights, "until": cmd.until})

