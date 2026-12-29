"""Venue-local calendar rules. Money is integer kopecks, instants are UTC milliseconds."""

from datetime import date, timedelta
from typing import Annotated, Literal
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from bson import ObjectId
from pydantic import Field, model_validator

from app.shared.availability import MIN, instant, local, occupied, parts, status
from app.shared.contracts import Id, Input, Short, check, digest

Day = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$")]
Clock = Annotated[str, Field(pattern=r"^(?:[01]\d|2[0-3]):[0-5]\d$")]
Money = Annotated[int, Field(ge=0, le=100_000_00)]
Token = Annotated[str, Field(pattern=r"^[a-zA-Z0-9_-]{12,80}$")]
Images = Annotated[list[Annotated[str, Field(pattern=r"^/media/[0-9a-f]{24}$")]], Field(max_length=8)]


def day(value):
    try:
        return date.fromisoformat(value)
    except ValueError as exc:
        raise ValueError("Проверьте дату") from exc


class Hours(Input):
    days: list[Annotated[int, Field(ge=0, le=6)]] = Field(
        default_factory=lambda: list(range(7)), min_length=1, max_length=7
    )
    start: Clock = "08:00"
    end: Clock | Literal["24:00"] = "22:00"

    @model_validator(mode="after")
    def valid(self):
        if self.end <= self.start:
            raise ValueError("Проверьте часы работы")
        return self


class Tariff(Hours):
    date: Day | None = None
    rate: Money

    @model_validator(mode="after")
    def calendar(self):
        if self.date:
            day(self.date)
        return self


class Place(Input):
    name: Short
    description: str = Field(default="", max_length=1500)
    photos: Images = Field(default_factory=list)
    hours: list[Hours] = Field(default_factory=lambda: [Hours()], max_length=35)
    holidays: list[Day] = Field(default_factory=list, max_length=180)
    amenities: str = Field(default="", max_length=500)
    rules: str = Field(default="", max_length=1000)
    published: bool = True

    @model_validator(mode="after")
    def calendar_days(self):
        for value in self.holidays:
            day(value)
        return self


class Venue(Place):
    city: Short
    address: str = Field(min_length=1, max_length=200)
    contact: str = Field(default="", max_length=180)
    lat: float = Field(ge=-90, le=90)
    lng: float = Field(ge=-180, le=180)
    zone: Short = "Europe/Kyiv"
    managers: list[Id] = Field(default_factory=list, max_length=30)

    @model_validator(mode="after")
    def timezone(self):
        try:
            ZoneInfo(self.zone)
        except (ZoneInfoNotFoundError, ValueError) as exc:
            raise ValueError("Неизвестный часовой пояс") from exc
        return self


class Space(Place):
    sports: list[Short] = Field(min_length=1, max_length=15)
    size: str = Field(default="", max_length=80)
    surface: str = Field(default="", max_length=80)
    capacity: int = Field(ge=1, le=10000)
    lights: bool = False
    equipment: str = Field(default="", max_length=300)
    rate: Money
    tariffs: list[Tariff] = Field(default_factory=list, max_length=42)
    buffer: int = Field(default=0, ge=0, le=180)
    manual: bool = False
    deposit: int = Field(default=0, ge=0, le=100)
    hold: int = Field(default=30, ge=1, le=1440)
    cancel_hours: int = Field(default=24, ge=0, le=720)


class Client(Input):
    name: Short
    contact: str = Field(default="", max_length=150)
    rate: Money | None = None
    space: Id | None = None


class Plan(Input):
    space: Id
    date: Day
    time: Clock
    duration: int = Field(ge=15, le=720)
    fold: Literal[0, 1] | None = None
    count: int = Field(default=1, ge=1, le=52)
    weeks: int = Field(default=1, ge=1, le=12)
    skip: list[Day] = Field(default_factory=list, max_length=52)
    client: Id | None = None
    block: bool = False
    note: str = Field(default="", max_length=180)
    move: Id | None = None
    future: bool = False

    @model_validator(mode="after")
    def valid(self):
        if not 2000 <= day(self.date).year <= 2100:
            raise ValueError("Проверьте год")
        if self.move and (self.client or self.block or self.count != 1 or self.skip):
            raise ValueError("Для переноса выберите одну бронь")
        for value in self.skip:
            day(value)
        if self.block and self.client:
            raise ValueError("Для перерыва клиент не нужен")
        return self


class Reserve(Input):
    key: Token
    plan: Plan
    quote: str
    partial: bool = False


class Action(Input):
    key: Token
    action: Literal[
        "approve",
        "reject",
        "pay",
        "refund",
        "cancel",
        "keep",
        "complete",
        "review",
        "publish",
        "hide",
        "link",
        "unlink",
    ]
    amount: int = Field(default=0, ge=0, le=120_000_000)
    note: str = Field(default="", max_length=500)
    stars: int = Field(default=0, ge=0, le=5)
    future: bool = False
    game: Id | None = None
    revision: int


def uid():
    return str(ObjectId())


def manages(doc, user):
    return bool(user and (user.get("is_super_admin") or str(user["_id"]) in doc["venue"]["managers"]))


def get_space(doc, sid, manager):
    space = doc["spaces"].get(sid)
    check(
        space and (manager or (space["published"] and doc["venue"]["published"])), "Площадка недоступна", 404
    )
    return space


def selected(doc, bid, future, now):
    b = doc["bookings"].get(bid)
    check(b, "Бронь не найдена", 404)
    if not future:
        return [b]
    return sorted(
        [
            r
            for r in doc["bookings"].values()
            if r["series"] == b["series"]
            and r["start"] >= b["start"]
            and status(r, now) in ("requested", "held", "confirmed", "block")
        ],
        key=lambda r: r["start"],
    )


def deal(doc, owner, sid):
    client = doc["clients"].get(owner, {})
    return client.get("rate") if client.get("space") in (None, sid) else None


def conditions(venue, space):
    return "\n".join(filter(None, [venue["rules"], space["rules"]]))


def preview(doc, p, user, now, transactions, *, player=False):
    manager = not player and manages(doc, user)
    venue = doc["venue"]
    s = get_space(doc, p.space, manager)
    actor = str(user["_id"])
    check(manager or not (p.client or p.block))
    check(not p.client or p.client in doc["clients"], "Выберите клиента", 422)
    owner = p.client or actor
    zone = ZoneInfo(venue["zone"])
    d = day(p.date)
    moves = []
    if p.move:
        moves = selected(doc, p.move, p.future, now)
        check(moves and moves[0]["id"] == p.move, "Серия недоступна", 409)
        check(all(b["space"] in doc["spaces"] for b in moves), "Площадка недоступна", 404)
        owner = moves[0]["owner"]
        check(manager or owner == actor)
        check(
            all(
                b["start"] > now and status(b, now) == "confirmed" and not b.get("cancel_requested")
                for b in moves
            ),
            "Перенос возможен для будущих подтверждённых броней",
            409,
        )
        check(
            manager or all(now <= b["start"] - b["cancel_hours"] * 60 * MIN for b in moves),
            "Поздний перенос согласуйте с администратором",
            409,
        )
        check(
            transactions or all(b["space"] == p.space for b in moves),
            "Доступен перенос только на той же площадке",
            409,
        )
        check(manager or not s["manual"], "Этот перенос выполняет администратор", 409)
    individual = deal(doc, owner, p.space)
    taken = occupied(doc, p.space, now, {b["id"] for b in moves})
    rows = []
    for i in range(len(moves) or p.count):
        old = moves[i] if moves else None
        offset = (
            local(old["start"], zone).date() - local(moves[0]["start"], zone).date()
            if old
            else timedelta(weeks=i * p.weeks)
        )
        current = d + offset
        if current.isoformat() in p.skip:
            continue
        start = instant(current, p.time, zone, p.fold)
        end = start + p.duration * MIN
        rates = parts(venue, s, start, end, individual)
        conflict = ""
        limit = end + s["buffer"] * MIN
        if start <= now:
            conflict = "Время уже прошло"
        elif not rates:
            conflict = "Вне графика или выходной"
        elif any(a < limit and z > start for a, z in taken):
            conflict = "Время занято"
        else:
            taken.append((start, limit))
        amount = 0 if p.block else (sum(r["rate"] * r["minutes"] for r in rates) + 30) // 60
        rows.append(
            {
                "start": start,
                "end": end,
                "amount": amount,
                "parts": rates if not p.block else [],
                "due": (amount * s["deposit"] + 99) // 100,
                "conflict": conflict,
                "before": old["amount"] if old else None,
                "revision": old["revision"] if old else None,
            }
        )
    check(rows, "Нет выбранных дат", 422)
    token = digest([p.model_dump(), actor, s, venue["rules"], venue["address"], venue["zone"], manager, rows])
    return {"rows": rows, "quote": token}, moves, owner


def queue_change(doc, actor, *, personal):
    # Coalesce the two contexts without dropping either audience or changing the outbox shape.
    previous = doc["outbox"].get(actor)
    prefix = "personal:" if personal else "work:"
    if not previous:
        doc["outbox"][actor] = prefix + uid()
    elif previous.startswith(("work:", "personal:")) and not previous.startswith(prefix):
        doc["outbox"][actor] = "both:" + uid()


def event(doc, b, user, action, now, **detail):
    b["revision"] += 1
    b["history"].append({"by": str(user["_id"]), "action": action, "at": now, **detail})
    recipients = set(doc["venue"]["managers"]) | {b["owner"]}
    for person in recipients.intersection(doc["alerts"]):
        if person != str(user["_id"]):
            queue_change(doc, person, personal=person == b["owner"])


def reserve(doc, req, user, now, transactions, *, player=False):
    p = req.plan
    offer, moves, owner = preview(doc, p, user, now, transactions, player=player)
    check(offer["quote"] == req.quote, "Время или цена изменились. Проверьте условия ещё раз.", 409)
    check(
        not any(r["conflict"] for r in offer["rows"]) or (req.partial and not moves), "Есть занятые даты", 409
    )
    space = doc["spaces"][p.space]
    series = uid()
    ids = []
    for i, row in enumerate(offer["rows"]):
        if row["conflict"]:
            continue
        b = (
            moves[i]
            if moves
            else {
                "id": uid(),
                "series": series,
                "product": doc["product"],
                "sport_code": doc["sport_code"],
                "history": [],
                "owner": owner,
                "revision": 0,
                "created": now,
                "paid": 0,
                "refunded": 0,
                "note": p.note,
            }
        )
        old = (
            {
                k: b[k]
                for k in (
                    "start",
                    "end",
                    "amount",
                    "space",
                    "due",
                    "parts",
                    "address",
                    "rules",
                    "cancel_hours",
                    "buffer",
                    "hold",
                )
            }
            if moves
            else {}
        )
        b.update({k: v for k, v in row.items() if k not in ("conflict", "before", "revision")})
        b.update(
            space=p.space,
            buffer=space["buffer"],
            cancel_hours=space["cancel_hours"],
            hold=space["hold"],
            rules=conditions(doc["venue"], space),
            address=doc["venue"]["address"],
            currency="UAH",
            state="block"
            if p.block
            else "requested"
            if space["manual"] and (player or not manages(doc, user))
            else "confirmed",
        )
        if b["state"] == "confirmed" and b["paid"] - b["refunded"] < b["due"]:
            check(not moves, "Для переноса сначала внесите необходимую предоплату", 409)
            b.update(state="held", until=min(b["start"], now + space["hold"] * MIN))
        doc["bookings"][b["id"]] = b
        ids.append(b["id"])
        event(doc, b, user, "move" if moves else "create", now, previous=old)
    check(ids, "Нет доступных дат", 409)
    return {"ids": ids}


def act(doc, bid, req, user, now, *, player=False):
    manager = not player and manages(doc, user)
    actor = str(user["_id"])
    action = req.action
    b = doc["bookings"].get(bid)
    check(b and (manager or b["owner"] == actor), "Бронь не найдена", 404)
    check(b["revision"] == req.revision, "Бронь изменилась. Проверьте условия.", 409)
    check(not req.future or action == "cancel", "Проверьте действие", 422)
    group = selected(doc, bid, req.future, now)
    check(group and group[0]["id"] == bid, "Серия изменилась", 409)
    for b in group:
        if b["space"] not in doc["spaces"]:
            check(action in {"cancel", "keep", "reject", "refund", "pay", "complete", "unlink"},
                  "Площадка больше недоступна", 409)
        state = status(b, now)
        net = b["paid"] - b["refunded"]
        check(manager or action in ("cancel", "review", "link", "unlink"))
        if action == "approve":
            check(state == "requested", "Заявка закрыта", 409)
            s = get_space(doc, b["space"], True)
            rates = parts(doc["venue"], s, b["start"], b["end"], deal(doc, b["owner"], b["space"]))
            check(
                rates
                and rates == b["parts"]
                and b["due"] == (b["amount"] * s["deposit"] + 99) // 100
                and b["address"] == doc["venue"]["address"]
                and b["rules"] == conditions(doc["venue"], s)
                and all(b[k] == s[k] for k in ("hold", "buffer", "cancel_hours")),
                "Условия заявки изменились. Нужна новая заявка клиента.",
                409,
            )
            check(
                not any(
                    a < b["end"] + b["buffer"] * MIN and z > b["start"]
                    for a, z in occupied(doc, b["space"], now)
                ),
                "Время уже недоступно",
                409,
            )
            b.update(state="held" if b["due"] else "confirmed", until=min(b["start"], now + b["hold"] * MIN))
        elif action == "reject":
            check(state == "requested")
            b["state"] = "rejected"
        elif action == "pay":
            check(
                state in ("confirmed", "completed", "held", "expired", "cancelled")
                and 0 < req.amount <= b["amount"] - net,
                "Проверьте сумму поступления",
                409,
            )
            b["paid"] += req.amount
            if state == "held" and net + req.amount >= b["due"]:
                b["state"] = "confirmed"
        elif action == "refund":
            check(
                0 < req.amount <= net and state in ("held", "expired", "confirmed", "completed", "cancelled"),
                "Возврат больше остатка",
                409,
            )
            b["refunded"] += req.amount
        elif action == "cancel":
            check(
                state in ("block", "held", "confirmed", "requested")
                and (manager or state != "block" and b["start"] > now),
                "Отмена недоступна",
                409,
            )
            if not manager and state == "confirmed" and b["start"] - now < b["cancel_hours"] * 60 * MIN:
                check(not b.get("cancel_requested"), "Отмена уже запрошена", 409)
                b["cancel_requested"] = True
            else:
                b.update(state="cancelled", cancel_requested=False)
        elif action == "keep":
            check(b.get("cancel_requested") and state == "confirmed")
            b["cancel_requested"] = False
        elif action == "complete":
            check(
                state == "confirmed" and b["end"] <= now and not b.get("cancel_requested"),
                "Посещение ещё не завершено",
                409,
            )
            b["state"] = "completed"
        elif action == "review":
            check(
                b["owner"] == actor and state == "completed" and "review" not in b and req.stars and req.note
            )
            b["review"] = {"stars": req.stars, "text": req.note, "state": "pending"}
        elif action in ("publish", "hide"):
            check(user.get("is_super_admin") and "review" in b and actor != b["owner"])
            b["review"]["state"] = action
        elif action in ("link", "unlink"):
            check(b["owner"] == actor and state == "confirmed")
            if action == "link":
                check(
                    req.game
                    and not any(other.get("game") == req.game for other in doc["bookings"].values())
                    and not b.get("game"),
                    "Игра уже связана с бронью",
                    409,
                )
                b["game"] = req.game
            else:
                b.pop("game", None)
        event(doc, b, user, action, now, amount=req.amount, note=req.note, game=req.game)
    return {"ids": [x["id"] for x in group]}
