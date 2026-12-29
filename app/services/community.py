"""Audience rules for the opt-in football community. Never serialize a raw user."""

from datetime import UTC, datetime, timedelta
from typing import Literal

from pydantic import Field, field_validator, model_validator

from app.repositories.club_memberships import ClubMembershipRepository
from app.repositories.clubs import ClubRepository
from app.services.club_permissions import can_manage_club_games
from app.services.game_registration import REGISTRATION_OPEN
from app.services.permissions import can_manage_game
from app.shared.contracts import Input, Short, check, safe_text

OPEN = REGISTRATION_OPEN
Position = Literal["GK", "DEF", "MID", "FWD"]
Level = Literal["beginner", "amateur", "advanced", "pro"]
Scope = Literal["hidden", "clubs", "city"]


def now():
    return datetime.now(UTC)


class Window(Input):
    start: int = Field(ge=0, le=4102444800000)
    end: int = Field(ge=0, le=4102444800000)

    @model_validator(mode="after")
    def ordered(self):
        if self.start >= self.end:
            raise ValueError("Проверьте начало и конец интервала")
        return self


class Card(Input):
    alias: Short
    city: Short
    area: str = Field(default="", max_length=64)
    position: Position | None = None
    level: Level | None = None
    scope: Scope = "hidden"
    invites: bool = False
    photo: bool = False
    alerts: bool = False
    call_alerts: bool = False
    available: list[Window] = Field(default_factory=list, max_length=14)
    exceptions: list[Window] = Field(default_factory=list, max_length=14)
    _safe = field_validator("alias", "city", "area")(safe_text)


def overlaps(card, start, end):
    for slot in card.get("available", []):
        left, right = max(start, slot["start"]), min(end, slot["end"])
        for skip in sorted(card.get("exceptions", []), key=lambda s: s["start"]):
            if skip["start"] > left:
                break
            left = max(left, skip["end"])
        if left < right:
            return True
    return False


def adult(user):
    return (user.get("football") or {}).get("age_group") in {"18–24", "25–34", "35–44", "45+"}


def blocked(a, b):
    return a["_id"] in b.get("community_blocks", []) or b["_id"] in a.get("community_blocks", [])


def restricted(user):
    return bool(user.get("community_until") and user["community_until"] > now())


def paired(a, b):
    return bool(
        a and b and a["_id"] != b["_id"] and not blocked(a, b) and not restricted(a) and not restricted(b)
    )


def matches(card, city="", area="", position="", level="", start=0, end=0):
    for key, value in (("city", city), ("area", area), ("position", position), ("level", level)):
        if value and (card.get(key) or "").casefold() != value.strip().casefold():
            return False
    return not start or overlaps(card, start, end)


class Audience:
    """Per-request lookups, including fresh membership and age checks."""

    def __init__(self, db):
        self.db = db
        self.users = {}
        self.members = {}
        self.clubs = {}

    async def load(self, ids):
        missing = set(ids) - self.users.keys()
        if not missing:
            return
        self.users.update(dict.fromkeys(missing))
        self.members.update({uid: {} for uid in missing})
        fields = {
            key: 1
            for key in (
                "community",
                "looking_for_game.key",
                "looking_for_game.club",
                "looking_for_game.expires",
                "looking_for_game.hidden",
                "community_until",
                "community_blocks",
                "block_tokens",
                "football.age_group",
                "avatar_url",
                "telegram_id",
            )
        }
        async for u in self.db.users.find(
            {"_id": {"$in": list(missing)}, "is_active": {"$ne": False}}, fields
        ):
            self.users[u["_id"]] = u
        rows = await self.db.club_memberships.find(
            {"user_id": {"$in": list(missing)}, "status": "active"}
        ).to_list()
        ids = {r["club_id"] for r in rows} - self.clubs.keys()
        if ids:
            self.clubs.update(
                {c["_id"]: c for c in await ClubRepository(self.db).list_by_ids(list(ids), active_only=True)}
            )
        for row in rows:
            if row["club_id"] in self.clubs:
                self.members[row["user_id"]][row["club_id"]] = row

    def shared(self, a, b):
        return self.members[a["_id"]].keys() & self.members[b["_id"]].keys()

    def manages(self, user, cid):
        return can_manage_club_games(self.members[user["_id"]].get(cid))

    def listed(self, viewer, target):
        if not paired(viewer, target):
            return False
        scope = target.get("community", {}).get("scope", "hidden")
        return scope != "hidden" and (
            bool(self.shared(viewer, target)) or (scope == "city" and adult(target))
        )

    def invite(self, sender, target, club=None):
        if not self.listed(sender, target) or not target["community"].get("invites"):
            return False
        if not adult(sender) and not self.shared(sender, target):
            return False
        if adult(target):
            return True
        return any(
            (club is None or club == cid) and self.manages(sender, cid) for cid in self.shared(sender, target)
        )

    def card(self, viewer, target, games):
        profile = target["community"]
        data = {k: profile.get(k) for k in ("alias", "city", "area", "position", "level")}
        if profile.get("photo"):
            data["avatar"] = target.get("avatar_url")
        data.update(
            id=str(target["_id"]),
            looking_for_game=self.search_key(viewer, target),
            can_invite=self.invite(viewer, target),
            invite_games=[
                str(game["_id"])
                for game in games
                if (game.get("club_id") or adult(target)) and self.invite(viewer, target, game.get("club_id"))
            ],
            invite_clubs=[
                str(cid)
                for cid in self.members[viewer["_id"]].keys() - self.members[target["_id"]].keys()
                if adult(target) and self.manages(viewer, cid) and self.invite(viewer, target)
            ],
            social=self.listed(target, viewer)
            and (adult(viewer) and adult(target) or bool(self.shared(viewer, target))),
        )
        return data

    def search_key(self, viewer, target):
        search = target.get("looking_for_game")
        if (search and not search.get("hidden") and search["expires"] > int(now().timestamp() * 1000)
                and self.visible(viewer, {"owner": target["_id"], "club": search["club"]})):
            return str(search["key"])
        return None

    def visible(self, viewer, entry):
        if viewer["_id"] == entry["owner"]:
            return True
        owner = self.users.get(entry["owner"])
        if not paired(viewer, owner) or entry.get("hidden"):
            return False
        common = self.shared(viewer, owner)
        if entry["club"]:
            return entry["club"] in common
        return adult(owner)

    def response_name(self, owner, responder):
        if not adult(responder) and not self.shared(owner, responder):
            return "Участник"
        return responder.get("community", {}).get("alias", "Участник")


async def game_for(ctx, sender, gid):
    game = await ctx.db.games.find_one(
        {"_id": gid, "status": {"$in": OPEN}, "start_at": {"$gt": now()}}, {"live": 0}
    )
    if not game:
        return None
    member = ctx.members[sender["_id"]].get(game.get("club_id"))
    if not can_manage_game(sender, game, member):
        return None
    return game


async def permitted(ctx, row):
    sender, target = ctx.users[row["sender"]], ctx.users[row["recipient"]]
    if not ctx.listed(sender, target) or not sender.get("community"):
        return None
    subject = row["subject"]
    if row["kind"] in ("friend", "follow"):
        if not ctx.listed(target, sender) or not (
            ctx.shared(sender, target) or (adult(sender) and adult(target))
        ):
            return None
        if row["kind"] == "friend" and row["state"] == "pending" and not ctx.invite(sender, target):
            return None
        return {}
    if row["kind"] == "club":
        if not ctx.manages(sender, subject) or not adult(target) or not ctx.invite(sender, target):
            return None
        existing = await ClubMembershipRepository(ctx.db).get(subject, target["_id"])
        if existing and existing["status"] in ("banned", "active"):
            return None
        return {"club_name": ctx.clubs[subject]["name"]}
    game = await game_for(ctx, sender, subject)
    if not game or not ctx.invite(sender, target, game.get("club_id")):
        return None
    if not adult(target) and not game.get("club_id"):
        return None
    return {"game": game}


async def rate(db, uid, key, seconds):
    stamp = now()
    result = await db.users.update_one(
        {
            "_id": uid,
            "$or": [
                {"community_rate." + key: {"$exists": False}},
                {"community_rate." + key: {"$lte": stamp}},
            ],
        },
        {"$set": {"community_rate." + key: stamp + timedelta(seconds=seconds)}},
    )
    check(result.matched_count, "Слишком часто. Попробуйте чуть позже.", 429)
