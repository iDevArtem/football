"""Extra detail for existing game payments. The original whole-hryvnia API stays intact."""

from datetime import UTC, datetime

from app.footbolink import PRODUCT
from app.shared.contracts import check, digest


class CollectionConflict(Exception):
    """The game, roster or a payment changed during review."""


def estimated_share(game):
    """Use the recruitment goal before attendance is known, never the technical cap."""
    if game.get("fixed_fee"):
        return game["price"]
    total = round(game["duration_minutes"] / 60 * game["hourly_rate"])
    seats = game.get("target_players") or game["max_players"]
    return (total + seats - 1) // seats


def free_game(game):
    return not game.get("price_pending") and game.get("hourly_rate") == 0 and not game.get("price") and game.get("payment_timing") != "before"


def money_state(payment):
    state = payment.get("settlement")
    if state:
        check(state["product"] == PRODUCT and state["currency"] == "UAH", "Другая область расчёта", 409)
        return state
    initial = int(payment.get("amount") or 0) * 100 if payment.get("status") == "paid" else 0
    return {"product": PRODUCT, "currency": "UAH", "version": 0,
            "received": initial, "returned": 0, "history": [], "receipts": {}}


def balance(payment, active=True):
    state = money_state(payment)
    charge = 0 if not active or payment.get("status") == "not_played" else int(payment.get("amount") or 0) * 100
    net = state["received"] - state["returned"]
    return {
        "version": state["version"], "amount": charge, "net": net, "returned": state["returned"],
        "debt": max(0, charge - net), "refund_due": max(0, net - charge),
    }


def parts(payment, fallback=0):
    state = payment.get("settlement") or {}
    if "parts" in state:
        return state["parts"]
    method = payment.get("payment_method")
    if method not in ("cash", "card"):
        method = "other"
    amount = payment.get("amount")
    paid = int((fallback or 0) if amount is None else amount) * 100 if payment.get("status") == "paid" else 0
    return {k: paid if method == k else 0 for k in ("card", "cash", "other")}


def belongs(user, person):
    return (person.get("type") == "player" and person.get("user_id") == user
            or person.get("type") == "friend" and person.get("added_by_user_id") == user)


def personal_balance(user_id, participants, by_participant):
    """Separate debts and refunds for the viewer and their friends, in minor units."""
    result = None
    for person in participants:
        if not belongs(user_id, person):
            continue
        payment = by_participant.get(str(person["_id"]))
        if not payment:
            continue
        bill = balance(payment)
        if not (bill["amount"] or bill["net"]):
            continue
        if result is None:
            result = {"debt": 0, "refund_due": 0, "friends": 0}
        result["debt"] += bill["debt"]
        result["refund_due"] += bill["refund_due"]
        result["friends"] += int(person["type"] == "friend")
    return result


def has_collection(game, payments):
    # A closed game may contain only attendance marks.
    return (game.get("status") == "payment_collection" or game.get("status") == "closed" and (
        bool(game.get("collection")) or game.get("total_cost") is not None or
        any(p.get("status") != "not_played" or p.get("settlement", {}).get("received") for p in payments)
    ))


def payment_summary(game, active_roster, by_participant):
    """Totals for the whole game, independent of the viewer's visible payment rows."""
    price = game.get("price") or 0
    playing = paid = charged = collected = 0
    for person in active_roster:
        payment = by_participant.get(str(person["_id"])) or {}
        status = payment.get("status")
        if status == "not_played" or (person["status"] == "reserve" and status not in ("paid", "pending")):
            continue
        playing += 1
        paid += int(status == "paid")
        charged += (payment["amount"] if payment.get("amount") is not None else price) * 100
        collected += sum(parts(payment, price).values())
    return {"playing": playing, "paid": paid, "charged_minor": charged, "collected_minor": collected}


def allocate(split, method, delta):
    split = dict(split)
    if delta >= 0:
        split[method or "other"] += delta
    else:
        for k in dict.fromkeys([method or "other", *split]):
            part = min(-delta, split[k])
            split[k] -= part
            delta += part
    return split


def record(state, actor, at, action, delta, method=None, note=""):
    row = {"at": int(at.timestamp() * 1000), "actor": str(actor) if actor else None,
           "action": action, "delta": delta, "method": method, "note": note}
    updated = {**state, "version": state["version"] + 1, "history": [*state["history"], row]}
    if action == "refund":
        updated["returned"] -= delta
    else:
        updated["received"] += delta
    return updated


def track_mark(existing, query, fields, *, preserve=False):
    """Apply a legacy web/bot mark and its monetary effect in the same conditional write."""
    old = existing or {}
    state = money_state(old)
    net = state["received"] - state["returned"]
    status = fields["status"]
    amount = int(fields.get("amount", old.get("amount", 0)) or 0) * 100
    split = parts(old)
    delta = 0
    if status == "paid":
        delta = max(0, amount - net)
    elif status == "pending" and not preserve:
        # Undo the full-payment shortcut without losing a prior partial receipt.
        delta = -state.get("shortcut", net)
    if status == "paid" and old.get("status") == "paid" and old.get("payment_method") != fields["payment_method"]:
        switch = state.get("shortcut", net)
        split = allocate(allocate(split, old.get("payment_method"), -switch), fields["payment_method"], switch)
    if existing is not None:
        query["settlement.version"] = state["version"] or {"$exists": False}
    updated = record(state, fields["updated_by_user_id"], fields["updated_at"],
                     "exclude" if status == "not_played" else "mark" if status == "paid" else "reset",
                     delta, fields["payment_method"])
    updated["parts"] = allocate(split, fields["payment_method"] or old.get("payment_method"), delta)
    if status == "paid":
        updated["shortcut"] = delta if delta else state.get("shortcut", net)
    elif status == "pending":
        updated["shortcut"] = 0
    fields["settlement"] = updated


async def adjust_payment(db, payment, active, actor, command, *, provisional=False):
    """Manual receipts, corrections and explicit returns. A retry cannot apply twice."""
    state = money_state(payment)
    key = digest([PRODUCT, str(actor), command.key])
    signature = digest(command.model_dump())
    if key in state["receipts"]:
        check(state["receipts"][key] == signature, "Ключ уже использован", 409)
        return
    bill = balance(payment, active)
    check(command.version == bill["version"], "Расчёт изменился, обновите страницу", 409)
    action, amount = command.action, command.amount
    if action == "advance":
        check(provisional and active and not bill["net"], "Предоплата уже внесена или недоступна", 409)
        delta = amount
    elif action == "receive":
        check(amount <= bill["debt"], "Поступление больше долга", 409)
        delta = amount
    elif action == "refund":
        check(amount <= bill["net"], "Нельзя вернуть больше полученного", 409)
        delta = -amount
    else:
        check(command.note and amount <= bill["net"], "Проверьте сумму и причину исправления", 422)
        delta = -amount
    now = datetime.now(UTC)
    updated = record(state, actor, now, action, delta, command.method, command.note)
    updated["parts"] = allocate(parts(payment), command.method, delta)
    updated["shortcut"] = 0
    updated["receipts"] = {**state["receipts"], key: signature}
    paid = bill["net"] + delta >= bill["amount"]
    status = "not_played" if not active or payment["status"] == "not_played" else "paid" if paid else "pending"
    if provisional:
        # The actual charge is determined only after attendance is reviewed.
        status = payment["status"]
    result = await db.payments.update_one(
        {"_id": payment["_id"], "status": payment["status"],
         "settlement.version": state["version"] or {"$exists": False}},
        {"$set": {"settlement": updated, "status": status, "updated_by_user_id": actor, "updated_at": now,
                  "confirmed_by_admin": status == "paid", "confirmed_by_user": False,
                  "payment_method": command.method if status == "paid" or provisional else None}},
    )
    check(result.matched_count, "Расчёт изменился, обновите страницу", 409)

