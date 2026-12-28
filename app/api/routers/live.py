"""Authenticated football session API shared by browser and Mini App."""

import logging
from copy import deepcopy
from time import monotonic, time_ns
from typing import Annotated

from bson import BSON, ObjectId
from fastapi import APIRouter, Depends, HTTPException, Response
from pydantic import Field

from app.footbolink import SPORT, supported_live
from app.api.dependencies import get_current_user, load_active_club_membership_for_game
from app.api.sync import trigger_sync
from app.bot.bot_instance import get_bot
from app.config.settings import Settings, get_settings
from app.db import mongo
from app.repositories.games import EDITABLE_REGISTRATION_STATUSES
from app.repositories.live import commit, receipt_key
from app.repositories.participants import ParticipantRepository, roster_lock
from app.repositories.users import UserRepository
from app.services import live as rules
from app.services.game_access import can_access_game
from app.services.permissions import can_manage_game
from app.services.privacy import serialize_roster_for_viewer

router = APIRouter(tags=["live"])
logger = logging.getLogger(__name__)
ELIGIBLE = {*EDITABLE_REGISTRATION_STATUSES, "game_started"}
Account = Annotated[dict, Depends(get_current_user)]
Config = Annotated[Settings, Depends(get_settings)]
ROSTER_ACTIONS = {
    "Substitute",
    "SetTeams",
    "ShuffleTeams",
    "ReadySession",
    "StartSession",
    "StartNext",
    "SetAttendance",
}


class Create(rules.Input):
    command_id: str = Field(min_length=1, max_length=80, pattern="^[a-zA-Z0-9_-]+$")
    expected_roster_key: str = Field(min_length=64, max_length=64)


class Command(rules.Input):
    command_id: str = Field(min_length=1, max_length=80, pattern="^[a-zA-Z0-9_-]+$")
    session_id: str = Field(min_length=32, max_length=32)
    expected_version: int = Field(ge=1)
    type: str = Field(max_length=32)
    payload: dict = Field(default_factory=dict)


def enabled(settings, game):
    ids = {s.strip() for s in getattr(settings, "live_game_ids", "").split(",")}
    return (
        getattr(settings, "live_enabled", False)
        and settings.live_writes_enabled
        and game.get("kind", "match") in ("match", "pickup")
        and game.get("teams_count", 3) in (2, 3)
        and game["status"] in ELIGIBLE
        and ("*" in ids or str(game["_id"]) in ids)
    )


def can_view(user, live, people, manager):
    return (
        manager
        or (live.get("delegated") and live["operator_id"] == str(user["_id"]))
        or any(p.get("user_id") == user["_id"] and p.get("type") == "player" for p in people)
    )


def detail_summary(game, user, manager, people, settings):
    if not user:
        return None
    live = game.get("live")
    if not live:
        if manager and enabled(settings, game):
            return {"can_create": True, "roster_key": rules.roster_key(game, people)}
        return None
    if not supported_live(live) or not can_view(user, live, people, manager):
        return None
    data = {k: live[k] for k in ("session_id", "state", "version")}
    data["can_open"] = True
    if manager and live["state"] == "final":
        data["attendance"] = live["attendance"]
        data["played"] = live.get("played", [])
    return data


def actions(live, actor, manager, settings):
    if live["state"] == "final" and manager and settings.live_writes_enabled:
        return {"ReviseGoal"}
    if live["state"] in rules.TERMINAL:
        return set()
    available = set(rules.MANAGE) if manager else set()
    if live["operator_id"] == actor and (manager or live.get("delegated")):
        available |= rules.OPERATE
    if live["state"] == "review":
        available &= {"FinalizeSession", "ReviseGoal"}
    elif live["state"] in rules.PREP:
        available -= {"EndSession", "FinalizeSession"}
    else:
        available -= {"FinalizeSession", "SetRules", "ShuffleTeams", "ReadySession", "StartSession"}
    if live["state"] != "review":
        available.discard("ReviseGoal")
    if not live["current_match"] or live["state"] not in rules.ACTIVE:
        available.discard("Substitute")
    if live["state"] != "break_time" or not live["current_match"]:
        available.discard("SwapEnds")
    if live["state"] not in rules.ACTIVE:
        available.discard("AttributeGoal")
    if not settings.live_writes_enabled:
        available &= {"EndSession", "FinalizeSession"}
    return available


async def view(db, game, people, user, manager, settings, after=None, revision=None):
    live = game["live"]
    actor = str(user["_id"])
    allowed = sorted(actions(live, actor, manager, settings))
    masked = await serialize_roster_for_viewer(db, people, user, games=[game])
    if manager:
        for participant, raw in zip(masked, people):
            if raw.get("type") == "guest":
                participant["display_name"] = raw.get("display_name", "Гость")
                participant["is_masked"] = False
    key = rules.roster_key(game, people)
    audience = rules.digest(
        [actor, manager, allowed, masked, key, game["status"], game.get("duration_minutes")]
    )
    data = {
        "session_id": live["session_id"],
        "version": live["version"],
        "view_revision": audience,
        "server_now": time_ns() // 1_000_000,
    }
    if after == live["version"] and revision == audience:
        return {**data, "unchanged": True}
    for field in (
        "schema_version",
        "state",
        "teams",
        "size",
        "rules",
        "clocks",
        "current_match",
        "matches",
        "goals",
        "result",
        "duration_ms",
    ):
        data[field] = live[field]
    data["sport_code"] = live.get("sport_code", SPORT)
    if not manager:
        for field in ("current_match", "matches"):
            if data[field]:
                data[field] = deepcopy(data[field])
                for match in data[field] if field == "matches" else [data[field]]:
                    match.pop("minutes_ms", None)
                    match.pop("running_since", None)
    if live["state"] in rules.PREP:
        data["duration_ms"] = int(game.get("duration_minutes") or 90) * 60000
    data.update(
        allowed_actions=allowed,
        manager=manager,
        is_operator=live["operator_id"] == actor and (manager or bool(live.get("delegated"))),
        people=masked,
        standings=rules.standings(live),
        recent_events=[{k: e[k] for k in ("version", "type", "at")} for e in live["events"][-20:]],
    )
    if live["state"] == "final":
        data["can_vote"] = any(
            p.get("type") == "player" and p.get("user_id") == user["_id"] and str(p["_id"]) in live["played"]
            for p in people
        )
    if "Substitute" in allowed:
        data["bench"] = {side: rules.bench(live, side) for side in live["current_match"]["pair"]}
    if manager:
        data["corrections"] = live.get("corrections", [])
    if allowed:
        data["capacity_warning"] = (
            len(BSON.encode(live)) >= 1536 * 1024 or len(BSON.encode(game)) >= 7 * 1024**2
        )
    if manager:
        if key != live["roster_key"]:
            data["roster_changes"] = rules.roster_changes(live, people)
        operator = next((str(p["_id"]) for p in people if str(p.get("user_id")) == live["operator_id"]), None)
        data.update(
            roster_key=key,
            roster_changed=key != live["roster_key"],
            attendance=live["attendance"],
            operator_participant_id=operator,
        )
    return data


def fail(error, version=None):
    raise HTTPException(
        error.status, detail={"code": error.code, "message": str(error), "current_version": version}
    )


async def perform(game_id, user, settings, response, command=None, after=None, revision=None):
    if not ObjectId.is_valid(game_id):
        raise HTTPException(404, "Встреча не найдена")
    db = mongo.get_db()
    actor = str(user["_id"])
    response.headers["Cache-Control"] = "private, no-store"
    creating = isinstance(command, Create)
    action = "Create" if creating else command.type if command else "Read"
    started = monotonic()
    fingerprint = rules.digest(command.model_dump()) if command else None
    version = None
    try:
        # Lost updates are resolved by re-reading the winning version and its receipt.
        for _ in range(3):
            game = await db.games.find_one({"_id": ObjectId(game_id)})
            if not game:
                raise rules.LiveError("Встреча не найдена", "NOT_FOUND", 404)
            people = [
                p
                for p in await ParticipantRepository(db).list_by_game(game_id)
                if p["status"] in ("confirmed", "reserve")
            ]
            membership = await load_active_club_membership_for_game(db, game, user)
            manager = can_manage_game(user, game, membership)
            old = game.get("live")
            if old and not supported_live(old):
                raise rules.LiveError("Обновите приложение", "UNSUPPORTED_SCHEMA")
            if not manager and (
                not old
                or not can_view(user, old, people, False)
                or not (await can_access_game(db, game, user, participants=people, bot=get_bot()))[0]
            ):
                raise rules.LiveError("Нет доступа к LIVE", "FORBIDDEN", 403)
            if not old and not creating:
                raise rules.LiveError("Сессия не найдена", "NOT_FOUND", 404)
            version = old["version"] if old else 0
            now = time_ns() // 1_000_000
            live = deepcopy(old)
            if live and rules.expire(live, now):
                if settings.footbo_role == "reader":
                    raise HTTPException(409, "Обновите табло на основном сервере")
                if await commit(db, game, live, now, "Timeout"):
                    trigger_sync(game_id)
                continue
            if not command:
                return await view(db, game, people, user, manager, settings, after, revision)
            if not manager and (
                creating
                or action not in rules.OPERATE
                or not live.get("delegated")
                or live["operator_id"] != actor
            ):
                raise rules.LiveError("Нет прав на действие", "FORBIDDEN", 403)
            receipt = old and old["receipts"].get(receipt_key(actor, command.command_id))
            if receipt:
                if receipt["hash"] != fingerprint:
                    raise rules.LiveError("Ключ команды уже использован", "KEY_REUSED")
                return {
                    "applied_version": receipt["version"],
                    "replayed": True,
                    "snapshot": await view(db, game, people, user, manager, settings),
                }
            key = rules.roster_key(game, people)
            if creating:
                if not enabled(settings, game):
                    raise rules.LiveError("Создание LIVE недоступно", "DISABLED", 403)
                rules.require(not old, "Сессия уже создана")
                if key != command.expected_roster_key:
                    raise rules.LiveError("Состав изменился", "ROSTER_CHANGED")
                live = rules.new_session(game, people, actor)
            else:
                if command.session_id != live["session_id"] or command.expected_version != version:
                    raise rules.LiveError("Встреча обновилась. Сверьте последнее действие.", "STALE_VERSION")
                if action not in actions(live, actor, manager, settings):
                    raise rules.LiveError("Нет прав на действие", "FORBIDDEN", 403)
                rules.require(
                    game["status"] in ELIGIBLE
                    or (
                        action == "ReviseGoal"
                        and live["state"] == "final"
                        and game["status"] in {"finished", "payment_collection", "closed"}
                    )
                )
                if action in ROSTER_ACTIONS and key != live["roster_key"]:
                    raise rules.LiveError("Обновите состав и проверьте явку", "ROSTER_CHANGED")
                if action == "ReconcileRoster":
                    rules.require(
                        rules.parse(action, command.payload).roster_key == key, "Состав снова изменился"
                    )
                    rules.reconcile(live, key, people)
                elif action in {"GrantOperator", "RevokeOperator"}:
                    req = rules.parse(action, command.payload)
                    target = user
                    if action == "GrantOperator":
                        rules.require(
                            bool(req.user_id) != bool(req.participant_id), "Выберите одного ведущего"
                        )
                        uid = req.user_id or next(
                            (p.get("user_id") for p in people if str(p["_id"]) == req.participant_id), None
                        )
                        rules.require(uid, "У участника нет аккаунта")
                        target = await UserRepository(db).get_by_id(uid)
                    rules.require(
                        target
                        and target.get("is_active", True)
                        and (await can_access_game(db, game, target, participants=people, bot=get_bot()))[0],
                        "У пользователя нет доступа к игре",
                    )
                    live["operator_id"] = str(target["_id"])
                    live["delegated"] = action == "GrantOperator"
                else:
                    if action == "StartSession":
                        live["duration_ms"] = int(game.get("duration_minutes") or 90) * 60000
                    rules.apply(live, action, command.payload, now)
            saved = await commit(
                db, game, live, now, action, actor=actor, command=command, fingerprint=fingerprint
            )
            if saved:
                if creating:
                    response.status_code = 201
                if creating or old["state"] != live["state"] or action == "ReviseGoal":
                    trigger_sync(game_id)
                logger.info(
                    "LIVE game=%s version=%d action=%s elapsed_ms=%d",
                    game_id,
                    live["version"],
                    action,
                    (monotonic() - started) * 1000,
                )
                return {
                    "applied_version": live["version"],
                    "replayed": False,
                    "snapshot": await view(db, saved, people, user, manager, settings),
                }
        raise rules.LiveError("Данные изменились. Обновите встречу.", "STALE_VERSION")
    except rules.LiveError as exc:
        logger.info(
            "LIVE game=%s version=%s action=%s code=%s elapsed_ms=%d",
            game_id,
            version,
            action if action in rules.INPUTS or action in {"Create", "Read"} else "invalid",
            exc.code,
            (monotonic() - started) * 1000,
        )
        fail(exc, version)


@router.get("/{game_id}/live")
async def get_live(
    game_id: str,
    response: Response,
    user: Account,
    settings: Config,
    after_version: int | None = None,
    view_revision: str | None = None,
):
    return await perform(game_id, user, settings, response, after=after_version, revision=view_revision)


@router.post("/{game_id}/live")
async def create_live(
    game_id: str,
    body: Create,
    response: Response,
    user: Account,
    settings: Config,
):
    async with roster_lock(game_id):
        return await perform(game_id, user, settings, response, body)


@router.post("/{game_id}/live/commands")
async def change_live(
    game_id: str,
    body: Command,
    response: Response,
    user: Account,
    settings: Config,
):
    if body.type in ROSTER_ACTIONS | {"ReconcileRoster"}:
        async with roster_lock(game_id):
            return await perform(game_id, user, settings, response, body)
    return await perform(game_id, user, settings, response, body)
