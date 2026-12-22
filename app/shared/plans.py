"""Feature access for a free pilot and an isolated subscription preview. No payment processing."""

from typing import Literal

from pydantic import Field

from app.shared.contracts import Id, Input, check
from app.shared.finance import Key, Amount

DAY = 86_400_000
FEATURES = {"history", "exports", "analytics", "profile_style", "promotion"}
PLANS = {
    "free": ("Free", {"history": None, "exports": None}),
    "player": ("Player PRO", {"profile_style": None, "analytics": None}),
    "organizer": ("Organizer PRO", {"analytics": None, "promotion": 3}),
    "coach": ("Coach PRO", {"analytics": None, "promotion": 5}),
    "club": ("Club PRO", {"analytics": None, "promotion": 10, "profile_style": None}),
    "venue": ("Venue Business", {"analytics": None, "promotion": 12}),
    "enterprise": ("Корпоративный", {"analytics": None, "promotion": None, "profile_style": None}),
}
VERSION = 1


class Preview(Input):
    key: Key
    version: int = Field(ge=0)
    action: Literal["trial", "renew", "cancel", "promo", "use", "expire", "create_code", "release"]
    plan: str | None = Field(default=None, max_length=30)
    code: str | None = Field(default=None, pattern="^[A-Za-z0-9_-]{3,24}$")
    days: int = Field(default=14, ge=1, le=365)
    limit: int = Field(default=1, ge=1, le=10000)
    feature: Literal["analytics", "profile_style", "promotion", "exports"] | None = None
    target: Id | None = None


class Quote(Input):
    key: Key
    kind: Literal["booking", "service"]
    side: Literal["provider", "client"]
    amount: Amount
    rate: int = Field(ge=0, le=10000)
    returned: int = Field(ge=0, le=1_000_000_000, default=0)


def commission(body):
    check(body.returned <= body.amount, "Возврат больше цены", 422)

    def fee(amount):
        return (amount * body.rate + 5000) // 10000

    gross = fee(body.amount)
    remaining = fee(body.amount - body.returned)
    return {**body.model_dump(exclude={"key"}), "currency": "UAH", "version": VERSION,
            "fee": gross, "reversal": gross - remaining, "remaining": remaining, "preview": True}


def policy(doc, now, *, pilot=False):
    if pilot:
        return {"state": "free", "features": {name: None for name in sorted(FEATURES)}, "used": {}}
    sub = doc.get("subscription")
    state = sub["state"] if sub else "free"
    features = dict(PLANS["free"][1])
    used = {}
    if sub and state in ("active", "trial"):
        if sub["until"] <= now:
            state = "expired"
        else:
            features.update(sub["features"])
            for item in doc.get("usage", {}).values():
                if item["period"] == sub["period"] and not item["released"]:
                    name = item["feature"]
                    used[name] = used.get(name, 0) + 1
    return {"state": state, "features": features, "used": used}


def require_feature(policy_data, feature):
    check(feature in policy_data["features"], "В этом варианте тарифа функция недоступна")
    limit = policy_data["features"][feature]
    check(limit is None or policy_data["used"].get(feature, 0) < limit, "Квота закончилась", 409)


def simulate(doc, ident, cmd, now):
    current = policy(doc, now)
    sub = doc.get("subscription")
    codes = doc.setdefault("codes", {})
    usage = doc.setdefault("usage", {})
    action, key = cmd.action, (cmd.code or "").upper()
    if action == "create_code":
        check(key and key not in codes and cmd.plan in PLANS and cmd.plan != "free",
              "Проверьте промокод и тариф", 409)
        codes[key] = {"plan": cmd.plan, "limit": cmd.limit, "used": 0, "until": now + cmd.days * DAY}
    elif action in ("trial", "promo", "renew"):
        plan = cmd.plan
        if action == "promo":
            coupon = codes.get(key)
            check(coupon and coupon["until"] > now and coupon["used"] < coupon["limit"],
                  "Промокод истёк или исчерпан", 409)
            plan = coupon["plan"]
            coupon["used"] += 1
        check(plan in PLANS and plan != "free", "Выберите тариф", 422)
        if action == "trial":
            trials = doc.setdefault("trials", [])
            check(plan not in trials, "Пробный период уже использован", 409)
            trials.append(plan)
        continuing = sub and sub["plan"] == plan and current["state"] in ("active", "trial")
        start = sub["until"] if continuing else now
        doc["subscription"] = {
            "plan": plan, "state": "trial" if action == "trial" else "active", "version": VERSION,
            "from": now, "until": start + cmd.days * DAY, "source": action, "period": ident,
            "features": PLANS[plan][1],
        }
    elif action in ("expire", "cancel"):
        check(sub and current["state"] in ("trial", "active"), "Нет действующего периода", 409)
        if action == "cancel":
            sub["state"] = "cancelled"
        sub["until"] = now
    elif action == "use":
        check(sub and current["state"] in ("trial", "active"), "Выберите период", 409)
        reserve(doc, cmd.feature, sub["period"], ident, current)
    else:
        item = usage.get(cmd.target)
        check(item and not item["released"], "Резерв уже снят", 409)
        item["released"] = True
    doc["audit"].append({"at": now, "action": action, "id": ident, "plan": cmd.plan})



def reserve(doc, feature, period, ident, access):
    """Reserve one use after resource authorization, within the operation's atomic write."""
    usage = doc.setdefault("usage", {})
    if ident in usage:
        check((usage[ident]["period"], usage[ident]["feature"]) == (period, feature),
              "Операция относится к другому периоду", 409)
        return
    require_feature(access, feature)
    usage[ident] = {"id": ident, "feature": feature, "period": period, "released": False}

