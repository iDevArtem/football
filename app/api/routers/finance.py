"""Authenticated finance endpoints of Footbolink. No external accounts or gateway."""

from datetime import UTC, datetime
from typing import Literal

from fastapi import APIRouter
from pydantic import Field

from app.api.routers.community import Session, millis
from app.api.sync import trigger_all_paid_check, trigger_sync
from app.footbolink import PRODUCT
from app.repositories.games import GameRepository
from app.repositories.participants import roster_lock
from app.services import finance as reports
from app.services.game_money import adjust_payment
from app.shared import finance, plans
from app.shared.contracts import Id, Input, check, oid

router = APIRouter(prefix="/finance", tags=["finance"])


class Adjustment(Input):
    key: finance.Key
    action: Literal["receive", "refund", "correct", "advance"]
    version: int = Field(ge=0)
    amount: finance.Amount
    method: Literal["cash", "card"]
    note: finance.Note = ""


@router.get("")
async def workspace(ctx: Session, summary: bool = False, player: bool = False, work: bool = False):
    check(not (player and work), "Выберите один раздел", 422)
    now = millis()
    if work:
        return {"currency": "UAH", "games": [], "clubs": [], "admin": False, "as_of": now,
                "operations": await reports.statements(ctx, now, work=True),
                "plan": plans.policy({}, now, pilot=True)}
    clubs = []
    actor = str(ctx.uid)
    games = await reports.game_rows(ctx, summary=summary)
    journals = await finance.club_summaries(ctx.db, PRODUCT, ctx.members[ctx.uid])
    rounding = {}
    for cid, member in ctx.members[ctx.uid].items():
        doc = journals[str(cid)]
        rights = reports.access(doc, member, actor, now)
        fees = [f for f in doc["fees"].values() if f["member"] == actor]
        clubs.append({"id": str(cid), "name": ctx.clubs[cid]["name"], "rights": rights, "fees": fees})
        if "read" in rights:
            for entry in doc["entries"]:
                if entry["kind"] == "rounding":
                    rounding[(str(cid), entry["source"])] = entry["delta"] - entry.get("returned", 0)
    for game in games:
        key = (game.get("club"), game["id"])
        if game["manager"] and key in rounding:
            game.update(posted=True, in_cash=rounding[key])
    return {"currency": "UAH", "games": games, "clubs": clubs, "operations": await reports.statements(ctx, now, personal=player),
            "admin": bool(ctx.account.get("is_super_admin")), "as_of": now,
            "plan": plans.policy({}, now, pilot=True)}


@router.get("/games/{game_id}/{participant}/history")
async def payment_history(game_id: Id, participant: Id, version: int, ctx: Session):
    return await reports.history_for(ctx, oid(game_id), oid(participant), version)


@router.post("/games/{game_id}/{participant}")
async def adjust(game_id: Id, participant: Id, body: Adjustment, ctx: Session):
    async with roster_lock(game_id):
        db = ctx.db
        game = await db.games.find_one({"_id": oid(game_id)})
        check(game and reports.collects(ctx, game))
        cancelled = game["status"] == "cancelled"
        provisional = reports.taking_advances(game)
        if body.action == "advance":
            check(provisional and game.get("hourly_rate", 0) > 0, "Предоплата не открыта", 409)
        elif provisional:
            check(body.action in ("refund", "correct"), "Доступна только предоплата", 409)
        elif cancelled:
            check(body.action in ("refund", "correct"), "Матч отменён. Доступны только возврат и исправление.", 409)
        else:
            check(game["status"] in ("payment_collection", "closed"), "Сбор ещё не начат", 409)
        person = await db.participants.find_one({"_id": oid(participant), "game_id": oid(game_id)})
        query = {"game_id": oid(game_id), "participant_id": oid(participant)}
        if body.action == "advance":
            check(person and person["status"] == "confirmed", "Игрок не в основе", 409)
            check(body.amount <= round(game["duration_minutes"] / 60 * game["hourly_rate"]) * 100,
                  "Предоплата больше аренды", 422)
            if body.version == 0:
                await db.payments.update_one(query, {"$setOnInsert": {
                    **query, "status": "pending", "advance": True, "amount": 0, "created_at": datetime.now(UTC),
                }}, upsert=True)
        row = await db.payments.find_one(query)
        check(row, "Запись оплаты не найдена", 404)
        if provisional and body.action == "advance":
            check(row.get("advance") and row["status"] == "pending", "Проверьте итоговый расчёт", 409)
        await adjust_payment(db, row, not cancelled and reports.active(person or {}), ctx.uid, body,
                             provisional=provisional)
        if game["status"] == "payment_collection":
            if body.action != "receive":
                await GameRepository(db).reset_all_paid_notified(game_id)
            trigger_all_paid_check(game_id)
        trigger_sync(game_id)
    return {"id": participant}


@router.get("/clubs/{club}")
async def club_journal(club: Id, ctx: Session):
    return await reports.club_view(ctx, club, millis())


@router.post("/clubs/{club}")
async def club_operation(club: Id, body: finance.JournalCommand, ctx: Session):
    member = ctx.members[ctx.uid].get(oid(club))
    check(member)
    actor = str(ctx.uid)
    doc = await finance.read(ctx.db, PRODUCT, "club", club)
    rights = reports.access(doc, member, actor, millis())
    check("owner" in member["roles"] if body.action == "grant" else finance.ACTIONS.get(body.action) in rights)

    async def apply(current, ident):
        await reports.club_command(ctx, club, body, current, ident, millis())

    if body.action == "rounding" and body.target:
        async with roster_lock(body.target):
            return await finance.change(ctx.db, PRODUCT, "club", club, actor, body, apply)
    return await finance.change(ctx.db, PRODUCT, "club", club, actor, body, apply)


@router.get("/preview")
async def preview(ctx: Session):
    check(ctx.account.get("is_super_admin"))
    doc = await finance.read(ctx.db, PRODUCT, "preview", str(ctx.uid))
    return {"version": doc["version"], **plans.policy(doc, millis()), "plans": {
        key: title for key, (title, _) in plans.PLANS.items() if key != "free"
    }, "subscription": doc.get("subscription"), "codes": doc.get("codes", {}),
        "usage": list(doc.get("usage", {}).values()), "audit": doc["audit"][-20:]}


@router.post("/preview")
async def simulation(body: plans.Preview, ctx: Session):
    check(ctx.account.get("is_super_admin"))
    actor = str(ctx.uid)

    async def apply(doc, ident):
        plans.simulate(doc, ident, body, millis())

    return await finance.change(ctx.db, PRODUCT, "preview", actor, actor, body, apply)


@router.post("/preview/commission")
async def commission(body: plans.Quote, ctx: Session):
    check(ctx.account.get("is_super_admin"))
    return plans.commission(body)

