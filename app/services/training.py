"""Football training rules. Each provider owns one schedule across offers and lessons."""

from datetime import timedelta
from zoneinfo import ZoneInfo

from app.services.booking import uid
from app.services.community import adult, paired, restricted
from app.shared.availability import MIN, instant, local
from app.shared.contracts import check, oid

HOLD = 30 * MIN
RESPONSE = 48 * 60 * MIN
QUALIFIED = {"coach", "keeper_coach", "referee"}


def approved(doc, category, now):
    return category not in QUALIFIED or doc["checks"].get(category, {}).get("until", 0) > now


def training_role(ctx, owner, club, coach, price):
    if not club:
        return True
    row = ctx.members[oid(owner)].get(oid(club))
    return bool(row and (
        ctx.manages(ctx.users[oid(owner)], oid(club))
        or (coach and "coach" in row["roles"]) or (not coach and not price)
    ))


def allowed(ctx, owner, actor, club=None, *, group=False):
    person, viewer = ctx.users.get(oid(owner)), ctx.users.get(oid(actor))
    if not person or not viewer or restricted(person) or restricted(viewer):
        return False
    if club and any(oid(club) not in ctx.members[u["_id"]] for u in (person, viewer)):
        return False
    if owner == actor:
        return True
    if not paired(person, viewer):
        return False
    return bool(ctx.shared(person, viewer)) or (adult(person) and (group or adult(viewer)))


def invoice(price):
    return {"amount": price, "paid": 0, "refunded": 0, "payments": []}


def event(doc, item, who, action, now, recipients=(), note=""):
    item["revision"] += 1
    item["history"].append({"at": now, "action": action, "by": who, "note": note})
    for target in set(recipients) - {who}:
        doc["outbox"][target] = uid()


def review(item, actor, body, now):
    check(body.note and body.stars and actor not in item["reviews"], "Проверьте отзыв", 409)
    item["reviews"][actor] = {"at": now, "stars": body.stars, "text": body.note}


def elapsed(order, now):
    if order["state"] == "held" and now >= order["until"]:
        return "expired"
    if order["state"] == "requested" and now >= order["start"]:
        return "expired"
    if order["state"] == "performed" and now >= order["deadline"]:
        return "completed"
    return order["state"]


def order_state(doc, order, now):
    state = elapsed(order, now)
    if order["state"] in ("confirmed", "held", "performed") and not approved(
        doc, order["terms"]["category"], min(now, order.get("deadline", now))
    ):
        return "disputed" if state not in ("held", "expired") else "expired"
    return state


def advance(doc, now, *, notify=True):
    for order in doc["orders"].values():
        state = order_state(doc, order, now)
        if state != order["state"]:
            order["state"] = state
            recipients = [doc["_id"], order["client"]] if notify else ()
            event(doc, order, "system", state, now, recipients)


def schedule(doc, now):
    for item in doc["lessons"].values():
        if item["state"] in ("open", "running"):
            yield item
    for item in doc["orders"].values():
        if elapsed(item, now) in ("held", "confirmed", "performed", "disputed"):
            yield item


def free(doc, start, end, now, skip=None):
    return start > now and not any(
        x["id"] != skip and x["start"] < end and x["end"] > start for x in schedule(doc, now)
    )


def validate_time(doc, item, now):
    day = local(item["start"], ZoneInfo(item["zone"])).strftime("%d.%m.%Y %H:%M")
    check(free(doc, item["start"], item["end"], now, item["id"]),
          f"{day} — занято или уже прошло. Проверьте эту дату.", 409)


def create_lessons(doc, body, now):
    zone = ZoneInfo(body.zone)
    first = local(body.start, zone)
    series = uid()
    result = []
    for i in range(body.count):
        d = first.date() + timedelta(weeks=i * body.weeks)
        start = instant(d, first.strftime("%H:%M"), zone, first.fold)
        check(now < start, "Выберите будущее время", 422)
        key = body.call or uid()
        item = body.model_dump(exclude={"key", "count", "weeks"})
        item.update(id=key, series=series, state="draft", start=start, end=start + body.duration * MIN,
                    invited=[], players={}, queue=[], reviews={}, revision=1, history=[], rental=None)
        doc["lessons"][key] = item
        result.append(key)
    return {"id": result[0], "ids": result}


def ticket_counts(doc, ticket_id):
    held = spent = 0
    for item in doc["lessons"].values():
        for player in item["players"].values():
            if player["ticket"] != ticket_id or player["state"] != "main":
                continue
            if item["state"] in ("open", "running"):
                held += 1
            elif item["state"] == "finished" and player["present"]:
                spent += 1
    return held, spent


def usable(doc, ticket_id, actor, item, now):
    ticket = doc["tickets"].get(ticket_id)
    return bool(ticket and ticket["player"] == actor and ticket["until"] >= item["start"]
                and ticket["until"] > now and ticket["series"] in (None, item["series"])
                and sum(ticket_counts(doc, ticket_id)) < ticket["count"])


def main_count(item):
    return sum(p["state"] == "main" for p in item["players"].values())


def fill(doc, item, now, eligible, target=None, joining=None):
    for actor in item["queue"]:
        if main_count(item) >= item["capacity"]:
            break
        player = item["players"][actor]
        if player["state"] != "reserve" or not eligible(actor):
            continue
        if target and target != actor or player["manual"] and not target:
            continue
        if player["ticket"] and not usable(doc, player["ticket"], actor, item, now):
            continue
        player.update(state="main", manual=False)
        if actor != joining:
            doc["outbox"][actor] = uid()


def apply_payment(doc, body, actor, now):
    check(actor == doc["_id"])
    items = {"lesson": doc["lessons"], "ticket": doc["tickets"], "order": doc["orders"]}
    item = items[body.kind].get(body.id)
    check(item and item["revision"] == body.revision, "Обновите расчёт", 409)
    bill = item["bill"] if body.kind != "lesson" else None
    if body.kind == "lesson":
        player = item["players"].get(body.player)
        check(player and (body.refund or player["state"] == "main" and item["state"] != "cancelled"))
        bill = player["bill"]
        recipient = body.player
    elif body.kind == "order":
        check(item["state"] in ("confirmed", "performed", "completed") or
              body.refund and item["state"] == "cancelled", "Расчёт сейчас недоступен", 409)
        recipient = item["client"]
    else:
        recipient = item["player"]
    net = bill["paid"] - bill["refunded"]
    check(0 < body.amount <= (net if body.refund else bill["amount"] - net), "Проверьте сумму", 409)
    field = "refunded" if body.refund else "paid"
    bill[field] += body.amount
    bill["payments"].append({"at": now, "amount": body.amount, "refund": body.refund})
    event(doc, item, actor, field, now, [recipient])
    return {"id": item["id"]}


def lesson_access(ctx, doc, item, actor):
    owner = doc["_id"]
    return (
        allowed(ctx, owner, actor, item["club"], group=item["format"] == "group" and not item["private"])
        and training_role(ctx, owner, item["club"], item["coach"], item["price"])
    )


def permit_invite(ctx, owner, target, club):
    person = ctx.users.get(oid(target))
    return bool(person and ctx.users.get(oid(owner)) and ctx.invite(ctx.users[oid(owner)], person, oid(club) if club else None)
                and (adult(person) or club))


async def lesson_action(ctx, doc, item, body, now, bind, *, from_call=False):
    owner, actor = doc["_id"], str(ctx.uid)
    action, state, target = body.action, item["state"], body.player
    mine = owner == actor
    check(mine or action in ("join", "leave", "review"))
    check(not body.future or action in ("publish", "program", "cancel"))
    check(not body.rental or action in ("publish", "move") and not body.future)
    check(item["revision"] == body.revision or action in ("leave", "review")
          or action == "join" and item.get("terms_revision", 1) <= body.revision < item["revision"],
          "Условия занятия изменились. Обновите запись.", 409)
    rows = [item] if not body.future else [
        x for x in doc["lessons"].values() if x["series"] == item["series"]
        and x["start"] >= item["start"] and x["state"] in ("draft", "open")
        and (action != "publish" or x["state"] == "draft")
    ]
    check(item in rows, "Занятие недоступно", 409)
    await ctx.load([oid(x) for x in item["players"]] + ([oid(target)] if target else []))
    if action not in ("leave", "cancel", "attendance", "finish", "withdraw_invite"):
        check(lesson_access(ctx, doc, item, actor))
    if action in ("join", "start", "invite", "publish", "move", "recommend", "promote"):
        check(approved(doc, item["coach"], now), "Проверка тренера недействительна", 409)
    for row in rows:
        state = row["state"]
        players = row["players"]
        recipients = {k for k, p in players.items() if p["state"] != "left"} | set(row["invited"])
        person = players.get(target)
        if action == "publish":
            check(state == "draft", "Уже опубликовано", 409)
            validate_time(doc, row, now)
            row.update(state="open", rental=body.rental.model_dump() if body.rental else None)
            await bind(row["rental"], row["start"], row["end"])
        elif action == "cancel":
            check(state in ("open", "running", "draft"), "Отмена недоступна", 409)
            row["state"] = "cancelled"
        elif action == "move":
            check(state in ("open", "draft") and body.start and row["start"] > now)
            row.update(start=body.start, end=body.start + row["duration"] * MIN,
                       place=body.place or row["place"], rental=body.rental.model_dump() if body.rental else None)
            check(state == "open" or not body.rental)
            validate_time(doc, row, now)
            for p in players.values():
                if p["ticket"] and p["state"] == "main":
                    check(doc["tickets"][p["ticket"]]["until"] >= row["start"],
                          "На новую дату истекает абонемент участника", 409)
            await bind(row["rental"], row["start"], row["end"])
            row["history"].append({"at": now, "action": "reschedule", "by": actor, "start": row["start"]})
        elif action == "program":
            check(state in ("open", "draft") and row["start"] > now)
            check(sum(x.minutes for x in body.exercises) <= row["duration"], "Программа длиннее занятия", 422)
            row["exercises"] = [x.model_dump() for x in body.exercises]
        elif action in ("invite", "withdraw_invite"):
            check(target and state == "open" and row["start"] > now)
            if action == "invite":
                check(lesson_access(ctx, doc, row, target) and permit_invite(ctx, owner, target, row["club"]),
                      "Приглашение недоступно")
                check(target not in row["invited"] and len(row["invited"]) < 120, "Проверьте приглашения", 409)
                row["invited"].append(target)
                row.setdefault("invited_at", {})[target] = now
            else:
                check(target in row["invited"])
                row["invited"].remove(target)
                row.get("invited_at", {}).pop(target, None)
            recipients = [target]
        elif action in ("join", "leave", "reserve", "promote"):
            check(state == "open" and row["start"] > now, "Запись закрыта", 409)
            if action == "join":
                check(not mine and (not row["private"] or (
                    (from_call or actor in row["invited"]) and permit_invite(ctx, owner, actor, row["club"])
                )))
                old = players.get(actor)
                check(not old or old["state"] == "left", "Вы уже записаны", 409)
                check(not old or old["bill"]["paid"] == old["bill"]["refunded"],
                      "Уточните возврат у организатора", 409)
                check(len(row["queue"]) < 180, "Резерв заполнен", 409)
                check(not body.ticket or usable(doc, body.ticket, actor, row, now),
                      "Абонемент недоступен", 409)
                bill = invoice(0 if body.ticket else row["price"])
                if old:
                    bill.update({k: old["bill"][k] for k in ("payments", "paid", "refunded")})
                players[actor] = {"entry": old["entry"] if old else uid(), "state": "reserve", "manual": False, "present": None,
                                  "ticket": body.ticket, "bill": bill, "advice": ""}
                row["queue"].append(actor)
            elif action == "leave":
                check(actor in row["queue"])
                players[actor]["state"] = "left"
                row["queue"].remove(actor)
            elif action == "reserve":
                check(person and person["state"] == "main")
                person.update(state="reserve", manual=True)
            else:
                check(person and person["state"] == "reserve")
            fill(doc, row, now, lambda a: lesson_access(ctx, doc, row, a),
                 target=target if action == "promote" else None, joining=actor if action == "join" else None)
            if action == "promote":
                check(person["state"] == "main", "Нет места или недоступен абонемент", 409)
            recipients = [target or owner]
        elif action == "start":
            check(state == "open" and row["start"] <= now, "Занятие ещё не началось", 409)
            row["state"] = "running"
        elif action == "attendance":
            check(state == "running" and person and person["state"] == "main" and body.present is not None)
            person["present"] = body.present
            recipients = []
        elif action == "finish":
            check(state == "running" and all(p["present"] is not None for p in players.values()
                                               if p["state"] == "main"), "Отметьте явку всей группы", 409)
            row["state"] = "finished"
        elif action == "recommend":
            check(state == "finished" and row["coach"] and person and person["present"] and body.note)
            check(lesson_access(ctx, doc, row, target))
            person["advice"] = body.note
            recipients = [target]
        else:
            check(state == "finished" and players.get(actor, {}).get("present"))
            review(row, actor, body, now)
            recipients = [owner]
        event(doc, row, actor, action, now, recipients)
        if action in ("move", "publish", "program"):
            row["terms_revision"] = row["revision"]
    return {"id": item["id"], "ids": [r["id"] for r in rows]}


def request_order(ctx, doc, body, now):
    actor, owner = str(ctx.uid), doc["_id"]
    offer = doc["offers"].get(body.offer)
    check(offer and offer["active"] and offer["revision"] == body.revision, "Услуга изменилась", 409)
    check(actor != owner and allowed(ctx, owner, actor, offer["club"]))
    check(approved(doc, offer["category"], now))
    end = body.start + offer["duration"] * MIN
    check(body.start in offer["starts"] and free(doc, body.start, end, now), "Выберите свободное время", 409)
    check(not any(x["client"] == actor and x["start"] == body.start and x["state"] == "requested"
                  for x in doc["orders"].values()), "Заявка уже подана", 409)
    ident = uid()
    row = {"id": ident, "client": actor, "offer": body.offer, "terms": {
        k: v for k, v in offer.items() if k not in ("starts", "active", "history")
    }, "provider": doc["profile"], "bill": invoice(offer["price"]), "start": body.start, "end": end,
           "state": "requested", "history": [], "reviews": {}, "revision": 0, "rental": None}
    doc["orders"][ident] = row
    event(doc, row, actor, "request", now, [owner])
    return {"id": ident}


async def order_action(ctx, doc, row, body, now, bind):
    actor, owner, client = str(ctx.uid), doc["_id"], row["client"]
    admin = bool(ctx.account.get("is_super_admin") and actor not in (owner, client))
    action, state, terms = body.action, row["state"], row["terms"]
    check(actor in (owner, client) or admin and action.startswith("resolve_"))
    check(row["revision"] == body.revision, "Состояние заказа изменилось", 409)
    check(not body.rental or action == "confirm")
    await ctx.load([oid(client)])
    if action in ("accept", "confirm"):
        check(allowed(ctx, owner, client, terms["club"]) and approved(doc, terms["category"], now))
        check(free(doc, row["start"], row["end"], now, row["id"]), "Время уже занято", 409)
    if action == "accept":
        check(actor == owner and state == "requested")
        offer = doc["offers"][row["offer"]]
        check(offer["active"] and row["start"] in offer["starts"] and offer["revision"] == terms["revision"],
              "Условия изменились, нужна новая заявка", 409)
        row.update(state="held", until=min(now + HOLD, row["start"]))
    elif action == "confirm":
        check(actor == client and state == "held", "Срок подтверждения истёк", 409)
        check(not terms["field_required"] or body.rental, "Сначала подтвердите бронь поля", 409)
        row.update(state="confirmed", rental=body.rental.model_dump() if body.rental else None)
        await bind(row["rental"], row["start"], row["end"])
    elif action == "reject":
        check(actor == owner and state == "requested")
        row["state"] = "rejected"
    elif action == "cancel":
        check(state in ("requested", "held", "confirmed") and row["start"] > now)
        row["state"] = "cancelled"
    elif action == "performed":
        check(actor == owner and state == "confirmed" and now >= row["end"])
        check(approved(doc, terms["category"], now), "Требуется проверка администратора", 409)
        row.update(state="performed", deadline=now + RESPONSE)
    elif action == "complete":
        check(actor == client and state == "performed")
        row["state"] = "completed"
    elif action == "dispute":
        check(state in ("confirmed", "performed") and body.note)
        row["state"] = "disputed"
    elif action in ("resolve_completed", "resolve_cancelled"):
        check(admin and state == "disputed" and body.note)
        check(action == "resolve_cancelled" or now >= row["end"], "Услуга ещё не завершена", 409)
        row["state"] = action.removeprefix("resolve_")
    else:
        check(actor == client and state == "completed" and allowed(ctx, owner, client, terms["club"]))
        review(row, actor, body, now)
    event(doc, row, actor, action, now, [owner, client],
          body.note if action in ("review", "dispute", "resolve_completed", "resolve_cancelled") else "")
    return {"id": row["id"], "state": row["state"]}
