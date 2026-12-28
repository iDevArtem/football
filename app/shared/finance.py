"""Product-scoped manual journals. Prices and movements are integer minor units."""

from typing import Annotated, Literal

from bson import ObjectId
from fastapi import HTTPException
from pydantic import Field, AfterValidator
from pymongo.errors import DuplicateKeyError

from app.shared.capacity import check_capacity
from app.shared.contracts import Id, Input, check, digest, safe_text

Key = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{12,80}$")]
Note = Annotated[str, Field(max_length=180), AfterValidator(safe_text)]
Amount = Annotated[int, Field(gt=0, le=1_000_000_000)]
Right = Literal["read", "create", "confirm", "refund", "reconcile"]
ALL = ("read", "create", "confirm", "refund", "reconcile")
INCOME = {"income", "opening", "dues", "rounding"}
ACTIONS = {
    "income": "create", "opening": "reconcile", "inventory": "create", "expense": "create",
    "rent": "create", "fee": "create", "receive": "confirm", "confirm": "confirm",
    "cancel": "confirm", "refund": "refund", "rounding": "confirm", "reconcile": "reconcile", "export": "reconcile",
}


class JournalCommand(Input):
    key: Key
    version: int = Field(ge=0)
    action: Literal["income", "opening", "inventory", "expense", "rent", "fee", "receive", "confirm",
                    "cancel", "refund", "rounding", "grant", "reconcile", "export"]
    amount: Amount | None = None
    note: Note = ""
    member: Id | None = None
    target: Id | None = None
    until: int | None = Field(default=None, gt=0, lt=4102444800000)
    rights: list[Right] = Field(default_factory=list, max_length=5)


def blank(product, area, owner):
    return {"_id": f"{product}/{area}/{owner}", "product": product, "area": area, "owner": owner,
            "currency": "UAH", "version": 0, "entries": [], "fees": {}, "grants": {}, "audit": [],
            "receipts": {}, "sources": []}


async def read(db, product, area, owner):
    empty = blank(product, area, owner)
    doc = await db.finance_spaces.find_one({"_id": empty["_id"]})
    return validated(doc, empty)


def validated(doc, empty):
    if doc is None:
        return empty
    check(all(doc.get(k) == empty[k] for k in ("product", "area", "owner", "currency")),
          "Не совпадает область расчёта", 409)
    return doc


async def club_summaries(db, product, clubs):
    expected = {str(c): blank(product, "club", str(c)) for c in clubs}
    if not expected:
        return {}
    cursor = db.finance_spaces.find(
        {"_id": {"$in": [doc["_id"] for doc in expected.values()]}},
        {"product": 1, "area": 1, "owner": 1, "currency": 1, "grants": 1, "fees": 1,
         "entries.kind": 1, "entries.source": 1, "entries.delta": 1, "entries.returned": 1},
    )
    found = {doc["_id"]: doc async for doc in cursor}
    return {cid: validated(found.get(empty["_id"]), empty) for cid, empty in expected.items()}


async def change(db, product, area, owner, actor, body, apply):
    token = digest([product, area, owner, actor, body.key])
    signature = digest(body.model_dump())
    doc = await read(db, product, area, owner)
    prior = doc["receipts"].get(token)
    if prior:
        check(prior["signature"] == signature, "Ключ уже использован", 409)
        return prior["result"]
    check(doc["version"] == body.version, "Данные изменились, проверьте журнал", 409)
    ident = str(ObjectId())
    await apply(doc, ident)
    doc["version"] += 1
    result = {"id": ident, "version": doc["version"]}
    doc["receipts"][token] = {"signature": signature, "result": result}
    check_capacity("finance_spaces", doc, "Достигнут лимит журнала")
    try:
        if not body.version:
            await db.finance_spaces.insert_one(doc)
        else:
            saved = await db.finance_spaces.replace_one(
                {"_id": doc["_id"], "version": body.version, "product": product}, doc
            )
            check(saved.matched_count, "Данные изменились, проверьте журнал", 409)
    except DuplicateKeyError as exc:
        raise HTTPException(409, "Повтор операции или изменение журнала. Обновите данные.") from exc
    return result


def posted(doc):
    return sum(e["delta"] for e in doc["entries"] if e["state"] == "posted")


def movement(doc, ident, now, actor, kind, delta, note="", source=None, pending=False):
    doc["entries"].append({"id": ident, "at": now, "actor": actor, "kind": kind, "delta": delta,
                           "note": note, "source": source, "state": "pending" if pending else "posted"})


def apply_entry(doc, ident, actor, now, cmd, access):
    action, amount, target = cmd.action, cmd.amount, cmd.target
    check(ACTIONS.get(action) in access)
    fee = doc["fees"].get(target)
    line = next((x for x in doc["entries"] if x["id"] == target), None)
    if action in ("income", "opening", "inventory", "expense", "rent"):
        check(amount and cmd.note, "Укажите сумму и назначение", 422)
        if action == "opening":
            check(not doc["entries"], "Начальный остаток задаётся до первого движения", 409)
        movement(doc, ident, now, actor, action, amount if action in INCOME else -amount, cmd.note,
                 pending=action != "opening" and "confirm" not in access)
    elif action == "fee":
        check(amount and cmd.member and cmd.note and (not cmd.until or cmd.until > now),
              "Проверьте плательщика, сумму и срок", 422)
        doc["fees"][ident] = {"id": ident, "member": cmd.member, "at": now, "amount": amount,
                              "net": 0, "until": cmd.until, "note": cmd.note, "cancelled": False}
    elif action == "receive":
        check(fee and not fee["cancelled"] and amount and amount <= fee["amount"] - fee["net"],
              "Сумма превышает долг или взнос закрыт", 409)
        fee["net"] += amount
        movement(doc, ident, now, actor, "dues", amount, fee["note"], target)
    elif action == "cancel" and fee:
        check(not fee["cancelled"] and cmd.note, "Укажите причину отмены действующего взноса", 409)
        fee["cancelled"] = True
    elif action in ("confirm", "cancel"):
        check(line and line["state"] == "pending", "Операция уже обработана", 409)
        line.update(state="posted" if action == "confirm" else "cancelled", approved_by=actor, decided=now)
    elif action == "refund":
        check(line and line["state"] == "posted" and line["kind"] != "refund" and cmd.note and amount,
              "Укажите запись, сумму и причину", 422)
        rest = abs(line["delta"]) - line.get("returned", 0)
        check(amount <= rest, "Сумма превышает доступный остаток", 409)
        line["returned"] = line.get("returned", 0) + amount
        if line["kind"] == "dues":
            doc["fees"][line["source"]]["net"] -= amount
        movement(doc, ident, now, actor, "refund", -amount if line["delta"] > 0 else amount, cmd.note, target)
    elif action == "reconcile":
        check(cmd.amount is not None or cmd.note, "Укажите пояснение к сверке", 422)
        doc["reconciliation"] = {"at": now, "expected": posted(doc), "actual": amount or 0,
                                 "actor": actor, "note": cmd.note}
    else:
        check(False, "Действие недоступно")

