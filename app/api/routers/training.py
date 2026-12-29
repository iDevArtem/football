"""Football training and marketplace commands. No payment-provider side effects."""

from fastapi import APIRouter

from app.api.routers.community import Session, millis
from app.db import mongo
from app.repositories.training import write
from app.services.training_views import lesson_view, offer_view, workspace
from app.services import training as rules, training_models as models
from app.services.booking import uid
from app.services.community import Audience, adult, restricted
from app.shared.contracts import Id, check, oid

router = APIRouter(prefix="/training", tags=["training"])


async def run(ctx, owner, name, body, change):
    await ctx.load([oid(owner)])
    if name == "request":
        check(ctx.users.get(oid(owner)), "Исполнитель недоступен", 404)
    return await write(ctx.db, owner, str(ctx.uid), name, body, change)


def publishable(ctx, club):
    check(not restricted(ctx.me))
    if club:
        check(oid(club) in ctx.members[ctx.uid], "Клуб недоступен")
    else:
        check(adult(ctx.me), "Выберите общий клуб, если возраст не указан или вам меньше 18 лет")


class Alerts(models.Command):
    enabled: bool


@router.post("/alerts")
async def alerts(body: Alerts, ctx: Session):
    await ctx.db.users.update_one({"_id": ctx.uid}, {"$set": {"training_alerts": body.enabled}})
    return {"enabled": body.enabled}


@router.post("/profile")
async def profile(body: models.Profile, ctx: Session):
    async def change(doc, now, bind):
        check(not restricted(ctx.me))
        doc["profile"] = body.model_dump(exclude={"key"})
        return {"id": doc["_id"]}

    return await run(ctx, str(ctx.uid), "profile", body, change)


@router.post("/credentials")
async def credentials(body: models.Credential, ctx: Session):
    async def change(doc, now, bind):
        check(not restricted(ctx.me) and doc["profile"], "Сначала создайте профиль исполнителя")
        prior = doc["checks"].get(body.category, {})
        check(not prior.get("pending"), "Заявка уже отправлена", 409)
        request = uid()
        doc["checks"][body.category] = {
            **prior, "pending": {"id": request, "proof": body.proof, "at": now}
        }
        return {"id": request}

    return await run(ctx, str(ctx.uid), "credentials", body, change)


@router.post("/{owner}/verify")
async def verify(owner: Id, body: models.Decision, ctx: Session):
    check(ctx.account.get("is_super_admin") and str(ctx.uid) != owner)

    async def change(doc, now, bind):
        decision = doc["checks"].get(body.category, {})
        check(decision.get("pending", {}).get("id") == body.request, "Проверка уже завершена", 409)
        check(body.note and (not body.until or body.until > now), "Укажите решение и проверьте срок", 422)
        decision.pop("pending")
        decision.update(until=body.until or 0, note=body.note, at=now, reviewer=str(ctx.uid))
        doc["outbox"][owner] = uid()
        return {"id": body.request}

    return await run(ctx, owner, "verify", body, change)


@router.post("/offers")
async def save_offer(body: models.Offer, ctx: Session):
    publishable(ctx, body.club)

    async def change(doc, now, bind):
        check(doc["profile"], "Заполните профиль исполнителя", 409)
        check(rules.approved(doc, body.category, now), "Нужно подтверждение квалификации")
        check(min(body.starts) > now, "Укажите будущие даты", 422)
        old = doc["offers"].get(body.id)
        check(not body.id or old and old["revision"] == body.revision, "Услуга изменилась", 409)
        ident = body.id or uid()
        offer = body.model_dump(exclude={"key"})
        offer.update(id=ident, starts=sorted(set(body.starts)), active=True,
                     revision=old["revision"] + 1 if old else 1)
        doc["offers"][ident] = offer
        return {"id": ident}

    return await run(ctx, str(ctx.uid), "offer", body, change)


@router.post("/offers/{ident}/archive")
async def archive(ident: Id, body: models.Command, ctx: Session):
    async def change(doc, now, bind):
        item = doc["offers"].get(ident)
        check(item, "Услуга недоступна", 404)
        item["active"] = False
        item["revision"] += 1
        return {"id": ident}

    return await run(ctx, str(ctx.uid), "archive:" + ident, body, change)


@router.post("/lessons")
async def lessons(body: models.Lesson, ctx: Session):
    owner = str(ctx.uid)
    publishable(ctx, body.club)
    check(rules.training_role(ctx, owner, body.club, body.coach, body.price),
          "Участник клуба может организовать бесплатную тренировку без тренера")

    async def change(doc, now, bind):
        if body.coach:
            check(doc["profile"] and rules.approved(doc, body.coach, now), "Требуется проверенный тренер")
        if body.call:
            check(ctx.me.get("community"), "Заполните игровую карточку", 409)
            check(body.start > now + 60000, "Выберите будущее время", 422)
            if body.call in doc["lessons"]:
                return {"id": body.call, "ids": [body.call]}
        created = rules.create_lessons(doc, body, now)
        if body.call:
            source = await ctx.db.calls.find_one_and_update({
                "_id": oid(body.call), "owner": ctx.uid, "searching": {"$ne": True}, "game": None, "start": {"$gt": now},
                "club": oid(body.club) if body.club else None, "cancelled": {"$ne": True},
                "hidden": {"$ne": True}, "expires": {"$gt": now}, "target": {"$in": [None, "training"]},
            }, {"$set": {"target": "training"}, "$inc": {"version": 1}})
            check(source, "Проверьте клуб, срок и назначение клича", 409)
        return created

    result = await run(ctx, owner, "new", body, change)
    if body.call:
        await ctx.db.calls.update_one({"_id": oid(body.call), "owner": ctx.uid},
                                      {"$set": {"training": result["id"]}})
    return result


@router.post("/{owner}/lessons/{ident}")
async def lesson(owner: Id, ident: Id, body: models.LessonAction, ctx: Session):
    async def change(doc, now, bind):
        item = doc["lessons"].get(ident)
        check(item, "Тренировка недоступна", 404)
        if body.action == "publish":
            publishable(ctx, item["club"])
        from_call = bool(body.action == "join" and item["private"] and item["call"]
                         and str(ctx.uid) not in item["invited"] and await accepted(ctx, item, owner))
        if body.player and body.action not in ("invite", "withdraw_invite"):
            player = next((k for k, p in item["players"].items() if p["entry"] == body.player), None)
            check(player, "Участник недоступен", 404)
            command = body.model_copy(update={"player": player})
        else:
            command = body
        return await rules.lesson_action(ctx, doc, item, command, now, bind, from_call=from_call)

    return await run(ctx, owner, "lesson:" + ident, body, change)


async def accepted(ctx, item, owner):
    return await ctx.db.calls.find_one({
        "_id": oid(item["call"]), "owner": oid(owner), "training": item["id"],
        "hidden": {"$ne": True}, "cancelled": {"$ne": True},
        "expires": {"$gt": millis()}, f"responses.{ctx.uid}.state": "accepted",
    }, {"_id": 1})


@router.post("/{owner}/orders")
async def order(owner: Id, body: models.RequestOrder, ctx: Session):
    async def change(doc, now, bind):
        return rules.request_order(ctx, doc, body, now)

    return await run(ctx, owner, "request", body, change)


@router.post("/{owner}/orders/{ident}")
async def order_update(owner: Id, ident: Id, body: models.OrderAction, ctx: Session):
    async def change(doc, now, bind):
        item = doc["orders"].get(ident)
        check(item, "Заказ недоступен", 404)
        return await rules.order_action(ctx, doc, item, body, now, bind)

    return await run(ctx, owner, "order:" + ident, body, change)


@router.post("/payments")
async def payments(body: models.Payment, ctx: Session):
    async def change(doc, now, bind):
        if body.kind == "lesson":
            players = doc["lessons"].get(body.id, {}).get("players", {})
            actor = next((k for k, p in players.items() if p["entry"] == body.player), None)
            check(actor, "Участник недоступен", 404)
            return rules.apply_payment(doc, body.model_copy(update={"player": actor}), str(ctx.uid), now)
        return rules.apply_payment(doc, body, str(ctx.uid), now)

    return await run(ctx, str(ctx.uid), "payments", body, change)


@router.get("")
async def dashboard(ctx: Session, player: bool = False, work: bool = False):
    check(not (player and work), "Выберите один раздел", 422)
    return await workspace(ctx, millis(), accepted, player=player, work=work)


@router.get("/schedule")
async def schedule(ctx: Session, player: bool = False):
    """Show existing sessions in the games feed without fetching the provider dashboard."""
    now = millis()
    query = {"lessons": {"$exists": True, "$ne": {}}}
    if player:
        query["_id"] = {"$ne": str(ctx.uid)}
    docs = await ctx.db.football_training.find(
        query, {"profile.name": 1, "checks": 1, "lessons": 1},
    ).to_list()
    await ctx.load([oid(doc["_id"]) for doc in docs])
    rows = []
    for doc in docs:
        for item in doc["lessons"].values():
            row = await lesson_view(ctx, doc, item, now, accepted, summary=True)
            if row:
                rows.append(row)
    return rows


@router.get("/public")
async def public():
    now = millis()
    db = mongo.get_db()
    audience = Audience(db)
    docs = await db.football_training.find({"profile": {"$ne": None}}, {
        "profile": 1, "checks": 1, "offers": 1, "orders": 1, "lessons": 1,
    }).to_list()
    await audience.load([oid(d["_id"]) for d in docs])
    items = []
    for doc in docs:
        person = audience.users.get(oid(doc["_id"]))
        if not person or not adult(person) or restricted(person):
            continue
        for offer in doc["offers"].values():
            if offer["active"] and not offer["club"] and rules.approved(doc, offer["category"], now):
                item = offer_view(doc, offer, now)
                item.pop("owner")
                items.append(item)
    return {"offers": items}

