"""Private complaints. Store only the reported public fragment, never the full user."""

from datetime import timedelta
from typing import Literal
from uuid import uuid4

from fastapi import APIRouter
from pydantic import Field

from app.api.routers.calls import read_call
from app.api.routers.community import Session
from app.api.routers.field_chat import read_message
from app.services.community import now, rate
from app.shared.contracts import Id, Input, check, oid

router = APIRouter(prefix="/community", tags=["community"])


async def stop_contact(ctx, target):
    db = ctx.db
    check(ctx.uid != target)
    await db.users.update_one(
        {"_id": ctx.uid, "community_blocks": {"$ne": target}},
        {"$addToSet": {"community_blocks": target}, "$set": {"block_tokens." + str(target): uuid4().hex}},
    )
    await db.contacts.update_many(
        {"$or": [{"sender": ctx.uid, "recipient": target}, {"sender": target, "recipient": ctx.uid}]},
        {"$set": {"state": "closed", "at": now()}},
    )
    for owner, other in ((target, ctx.uid), (ctx.uid, target)):
        path = f"responses.{other}.state"
        await db.calls.update_many(
            {"owner": owner, path: {"$in": ["pending", "accepted"]}},
            {"$set": {path: "withdrawn"}, "$inc": {"version": 1}},
        )


@router.delete("/blocks/{user_id}")
async def unblock(user_id: str, ctx: Session):
    tokens = ctx.me.get("block_tokens", {})
    target = next((uid for uid, token in tokens.items() if token == user_id), None)
    check(target, "Блокировка не найдена", 404)
    await ctx.db.users.update_one(
        {"_id": ctx.uid, "block_tokens." + target: user_id},
        {"$pull": {"community_blocks": oid(target)}, "$unset": {"block_tokens." + target: ""}},
    )
    return {"ok": True}


class Safety(Input):
    user: Id | None = None
    call: Id | None = None
    reply: str | None = None
    message: Id | None = None
    reason: str = Field(default="", max_length=350)


@router.post("/safety")
async def safety(body: Safety, ctx: Session):
    db = ctx.db
    if body.message:
        check(not (body.user or body.call or body.reply), "Выберите одну цель обращения", 422)
        row = await read_message(ctx, body.message)
        target = row["owner"]
        snapshot = {"city": row["city"], "message": row["text"] or row["reaction"]}
    elif body.call:
        row = await read_call(ctx, body.call)
        target = row["owner"]
        snapshot = {k: row[k] for k in ("description", "city", "area", "intent", "price")}
        if body.reply:
            check(target == ctx.uid)
            uid = next((u for u, item in row["responses"].items() if item["key"] == body.reply), None)
            check(uid)
            target = oid(uid)
            snapshot = {"reply": body.reply, "state": row["responses"][uid]["state"]}
    else:
        target = oid(body.user)
        await ctx.load([target])
        other = ctx.users[target]
        check(
            other
            and (
                ctx.listed(ctx.me, other)
                or await db.contacts.find_one(
                    {"recipient": ctx.uid, "sender": target, "state": {"$ne": "closed"}}
                )
            )
        )
        snapshot = {"alias": other.get("community", {}).get("alias")}
    check(target != ctx.uid)
    if body.reason:
        await rate(db, ctx.uid, "report", 3)
        await db.reports.insert_one(
            {
                "author": ctx.uid,
                "target": target,
                "reason": body.reason,
                "call": oid(body.call) if body.call and not body.reply else None,
                "message": oid(body.message) if body.message else None,
                "snapshot": snapshot,
                "state": "new",
                "at": now(),
                "log": [],
            }
        )
    await stop_contact(ctx, target)
    return {"ok": True}


def moderator(ctx, row):
    return ctx.account.get("is_super_admin") and ctx.uid not in (row["target"], row["author"])


@router.get("/reports")
async def reports(ctx: Session):
    query = {} if ctx.account.get("is_super_admin") else {"$or": [{"target": ctx.uid}, {"author": ctx.uid}]}
    result = []
    async for row in ctx.db.reports.find(query).sort("at", -1):
        admin = bool(moderator(ctx, row))
        item = {
            "id": str(row["_id"]),
            "at": row["at"],
            "state": row["state"],
            "admin": admin,
            "mine": row["author"] == ctx.uid,
            "can_appeal": not admin and row["state"] == "decided" and not row.get("appeal"),
            "decision": row.get("decision"),
            "until": row.get("until"),
        }
        if admin:
            item.update(
                reason=row["reason"],
                snapshot=row["snapshot"],
                assigned=row.get("assigned") == ctx.uid,
                can_take=row["state"] in ("new", "appeal") and row.get("previous") != ctx.uid,
                appeal=row.get("appeal"),
                call=bool(row["call"]),
            )
        if row.get("message") and (admin or item.get("decision") == "hide"):
            item["message"] = True
        if admin or row["author"] == ctx.uid or row["state"] in ("decided", "appeal", "closed"):
            result.append(item)
    return result


class Resolution(Input):
    action: Literal["take", "dismiss", "hide", "limit", "appeal", "restore", "close"]
    note: str = Field(default="", max_length=240)
    days: int = Field(default=7, ge=1, le=90)


@router.post("/reports/{key}")
async def resolve(key: str, body: Resolution, ctx: Session):
    db = ctx.db
    row = await db.reports.find_one({"_id": oid(key)})
    check(row, "Обращение недоступно", 404)
    command = body.action
    state = row["state"]
    update = {}
    if command == "appeal":
        check(
            ctx.uid in (row["author"], row["target"])
            and state == "decided"
            and body.note
            and not row.get("appeal")
        )
        update.update(state="appeal", previous=row["assigned"], assigned=None, appeal=body.note)
    else:
        check(moderator(ctx, row))
        if command == "take":
            check(state in ("new", "appeal") and ctx.uid != row.get("previous"))
            update.update(state="assigned", assigned=ctx.uid)
        elif command == "close":
            check(state == "decided" and row["assigned"] == ctx.uid)
            update.update(state="closed", erase_at=now() + timedelta(days=30))
        else:
            check(state == "assigned" and row["assigned"] == ctx.uid and body.note)
            check(command != "hide" or row["call"] or row.get("message"))
            update.update(state="decided", decision=command)
            if command == "limit":
                update.update(until=now() + timedelta(days=body.days))
            if command == "restore":
                update.update(until=None)
    result = await db.reports.update_one(
        {"_id": row["_id"], "state": state, "assigned": row.get("assigned")},
        {
            "$set": update,
            "$push": {"log": {"by": ctx.uid, "action": command, "note": body.note, "at": now()}},
        },
    )
    check(result.matched_count, "Обращение изменилось", 409)
    if command == "limit":
        await db.users.update_one({"_id": row["target"]}, {"$max": {"community_until": update["until"]}})
    if command in ("hide", "restore") and row.get("message"):
        await db.field_messages.update_one(
            {"_id": row["message"]}, {"$set": {"hidden": command == "hide"}}
        )
    if command == "hide" and row["call"]:
        await db.calls.update_one({"_id": row["call"]}, {"$set": {"hidden": True}, "$inc": {"version": 1}})
    if command == "restore":
        if row["call"]:
            await db.calls.update_one(
                {"_id": row["call"]}, {"$set": {"hidden": False}, "$inc": {"version": 1}}
            )
        if row.get("until"):
            await db.users.update_one(
                {"_id": row["target"], "community_until": row["until"]}, {"$unset": {"community_until": ""}}
            )
    return {"state": update["state"]}
