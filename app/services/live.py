"""Football rules. All clock values are milliseconds on the server time line."""

from copy import deepcopy
from secrets import SystemRandom
from typing import Literal
from uuid import uuid4

from pydantic import Field, ValidationError

from app.footbolink import SPORT
from app.shared.contracts import Input, digest


class LiveError(Exception):
    def __init__(self, message: str, code="INVALID_PHASE", status=409):
        super().__init__(message)
        self.code = code
        self.status = status


def require(condition, message="Действие недоступно. Обновите встречу."):
    if not condition:
        raise LiveError(message)


class Team(Input):
    id: Literal["A", "B", "C"]
    name: str = Field(min_length=1, max_length=24)
    color: Literal["blue", "yellow", "green", "red", "white", "purple"]
    players: list[str] = Field(max_length=15)
    pinned: list[str] = Field(default_factory=list, max_length=15)
    captain: str | None = None
    keeper: str | None = None
    # A manually arranged lineup is ordered from the forward line to the keeper.
    ordered: bool = False


class Teams(Input):
    size: int = Field(ge=2, le=15)
    teams: list[Team] = Field(min_length=2, max_length=3)


class Shuffle(Input):
    size: int = Field(ge=2, le=15)
    count: int = Field(ge=2, le=3)


class Rules(Input):
    mode: Literal["time", "goals", "either"] = "either"
    period_seconds: int = Field(default=300, ge=10, le=28800)
    periods: int = Field(default=1, ge=1, le=4)
    goal_limit: int = Field(default=2, ge=1, le=99)
    change_seconds: int = Field(default=10, ge=1, le=600)


class Attendance(Input):
    attendance: dict[str, Literal["present", "absent", "unknown"]] = Field(min_length=1, max_length=60)


class Pair(Input):
    pair: list[str] = Field(default_factory=list, max_length=2)


class Clock(Input):
    clock: Literal["overall", "period", "change"]


class Adjust(Clock):
    delta_ms: Literal[10000, 60000] | None = None
    remaining_ms: int | None = Field(default=None, ge=0, le=36_000_000)
    reason: str = Field(default="", max_length=120)


class Match(Input):
    match_id: int = Field(ge=1)


class EndMatch(Match):
    reason: str = Field(min_length=1, max_length=120)


class Goal(Match):
    team_id: str


class RecordGoal(Goal):
    auto_pause: bool = False


class Attribution(Input):
    scorer_id: str | None = None
    assist_id: str | None = None


class AttributeGoal(Attribution):
    event_id: str


class Revision(Attribution, Goal):
    event_id: str | None = None
    void: bool = False
    reason: str = Field(min_length=1, max_length=120)


class Substitute(Goal):
    outgoing_id: str
    incoming_id: str


class Undo(Input):
    event_id: str
    reason: str = Field(min_length=1, max_length=120)


class Correct(Undo):
    team_id: str


class Delegate(Input):
    user_id: str | None = Field(default=None, pattern="^[a-fA-F0-9]{24}$")
    participant_id: str | None = Field(default=None, pattern="^[a-fA-F0-9]{24}$")


class Reconcile(Input):
    roster_key: str


class End(Input):
    reason: str = Field(default="", max_length=120)


PREP = {"draft", "ready"}
ACTIVE = {"running", "paused", "break_time"}
LOCKED = ACTIVE | {"review"}
TERMINAL = {"final", "aborted"}
MANAGE = {
    "SetAttendance",
    "ReconcileRoster",
    "SetTeams",
    "ShuffleTeams",
    "SetRules",
    "ReadySession",
    "GrantOperator",
    "RevokeOperator",
    "EndSession",
    "FinalizeSession",
    "ReviseGoal",
}
OPERATE = {
    "SwapEnds",
    "StartSession",
    "StartNext",
    "PauseClock",
    "ResumeClock",
    "AdjustClock",
    "RecordGoal",
    "Substitute",
    "AttributeGoal",
    "EndPeriod",
    "EndMatch",
    "UndoEvent",
    "CorrectEvent",
}
INPUTS = {
    "SetAttendance": Attendance,
    "SetTeams": Teams,
    "ShuffleTeams": Shuffle,
    "SetRules": Rules,
    "ReadySession": Input,
    "StartSession": Pair,
    "StartNext": Pair,
    "EndMatch": EndMatch,
    "EndPeriod": Match,
    "RecordGoal": RecordGoal,
    "SwapEnds": Match,
    "Substitute": Substitute,
    "AttributeGoal": AttributeGoal,
    "ReviseGoal": Revision,
    "CorrectEvent": Correct,
    "UndoEvent": Undo,
    "PauseClock": Clock,
    "ResumeClock": Clock,
    "AdjustClock": Adjust,
    "EndSession": End,
    "FinalizeSession": Input,
    "GrantOperator": Delegate,
    "RevokeOperator": Input,
    "ReconcileRoster": Reconcile,
}


def parse(action, payload):
    if action not in INPUTS:
        raise LiveError("Неизвестная команда", "UNKNOWN_COMMAND", 422)
    try:
        return INPUTS[action].model_validate(payload)
    except ValidationError as exc:
        raise LiveError("Проверьте параметры команды", "INVALID_INPUT", 422) from exc



def roster_rows(people):
    return [
        (str(p["_id"]), p["status"], p.get("type"), p.get("position"), bool(p.get("manual_reserve")))
        for p in people
    ]


def roster_key(game, people):
    return digest(
        [game.get("max_players"), game.get("players_per_team"), game.get("teams_count"), roster_rows(people)]
    )


def roster_changes(live, people):
    before = {pid: list(rest) for pid, *rest in live["roster"]}
    current = {pid: list(rest) for pid, *rest in roster_rows(people)}
    changes = []
    for pid, row in current.items():
        if before.get(pid) != row:
            changes.append(("Добавлен" if pid not in before else "Изменён") + f" №{row[2]}")
    changes.extend(f"Выбыл №{row[2]}" for pid, row in before.items() if pid not in current)
    return changes or ["Изменены параметры формата"]


def new_session(game, people, actor_id):
    return {
        "session_id": uuid4().hex,
        "version": 1,
        "schema_version": 1,
        "sport_code": SPORT,
        "state": "draft",
        "operator_id": actor_id,
        "roster_key": roster_key(game, people),
        "roster": roster_rows(people),
        "attendance": {str(p["_id"]): "unknown" for p in people},
        "teams": [],
        "size": game.get("players_per_team") or 5,
        "rules": Rules().model_dump(),
        "duration_ms": int(game.get("duration_minutes") or 90) * 60000,
        "clocks": {},
        "current_match": None,
        "matches": [],
        "goals": [],
        "events": [],
        "receipts": {},
        "result": None,
    }


def reconcile(live, key, people):
    require(live["state"] in PREP | ACTIVE)
    live["roster_key"] = key
    live["roster"] = roster_rows(people)
    old = live["attendance"]
    live["attendance"] = {str(p["_id"]): old.get(str(p["_id"]), "unknown") for p in people}
    prune(live)


def prune(live):
    if live["state"] == "ready":
        live["state"] = "draft"
    for team in live["teams"]:
        team["players"] = [pid for pid in team["players"] if live["attendance"].get(pid) == "present"]
        team["pinned"] = [pid for pid in team["pinned"] if pid in team["players"]]
        for field in ("keeper", "captain"):
            if team[field] not in team["players"]:
                team[field] = None


def check_teams(live, complete):
    teams = live["teams"]
    require([t["id"] for t in teams] in (["A", "B"], ["A", "B", "C"]), "Выберите две или три команды")
    used = set()
    for team in teams:
        players = team["players"]
        require(
            len(players) <= live["size"] and (not complete or len(players) == live["size"]),
            "Заполните все места или измените размер команды",
        )
        require(set(team["pinned"]) <= set(players) and len(set(team["pinned"])) == len(team["pinned"]))
        for pid in players:
            require(
                pid not in used and live["attendance"].get(pid) == "present",
                "Игрок отсутствует или уже в команде",
            )
            used.add(pid)
        for field in ("keeper", "captain"):
            require(team[field] is None or team[field] in players, "Роль доступна только игроку команды")


def remaining(clock, now):
    if clock["deadline"] is None:
        return clock["remaining_ms"]
    # A scheduled restart keeps the original remainder until play resumes.
    return min(clock["remaining_ms"], max(0, clock["deadline"] - now))


def clock_at(ms, now, running=True):
    return {"remaining_ms": ms, "deadline": now + ms if running and ms else None}


def stop(live, key, now):
    clock = live["clocks"][key]
    live["clocks"][key] = clock_at(remaining(clock, now), now, False)


def start(live, pair, now):
    rules = live["rules"]
    clocks = live["clocks"]
    if live["state"] == "ready":
        clocks["overall"] = clock_at(live["duration_ms"], now)
    if live["current_match"]:
        require(not pair, "Продолжите текущий матч")
        live["current_match"]["period"] += 1
        live["current_match"].pop("awaiting_break", None)
        live["current_match"].pop("swapped_for_next", None)
    else:
        require(remaining(clocks["overall"], now), "Общее время вышло")
        check_teams(live, True)
        require(
            len(set(pair)) == 2 and set(pair) <= {t["id"] for t in live["teams"]},
            "Выберите две разные команды",
        )
        live["current_match"] = {
            "id": len(live["matches"]) + 1,
            "pair": pair,
            "score": [0, 0],
            "period": 1,
            "started_at": now,
            "lineups": {t["id"]: list(t["players"]) for t in live["teams"] if t["id"] in pair},
        }
        match = live["current_match"]
        match.update(
            field=deepcopy(match["lineups"]),
            substitutions=[],
            minutes_ms={pid: 0 for team in match["lineups"].values() for pid in team},
        )
    live["current_match"]["running_since"] = now
    clocks.pop("change", None)
    if rules["mode"] != "goals":
        clocks["period"] = clock_at(rules["period_seconds"] * 1000, now)
    live["state"] = "running"


def stop_minutes(match, now):
    since = match.pop("running_since", None)
    if since is None or "minutes_ms" not in match:
        return
    for players in match["field"].values():
        for pid in players:
            match["minutes_ms"][pid] += max(0, now - since)


def participants(match, side):
    return set(match["lineups"][side]) | {
        sub["incoming_id"] for sub in match.get("substitutions", []) if sub["team_id"] == side
    }


def bench(live, side):
    match = live["current_match"]
    busy = {pid for team in live["teams"] for pid in team["players"]}
    for other in match["pair"]:
        if other != side:
            busy.update(participants(match, other))
    busy.update(pid for ids in match.get("field", match["lineups"]).values() for pid in ids)
    return [pid for pid, status in live["attendance"].items() if status == "present" and pid not in busy]


def substitute(live, match, req, now):
    require(req.team_id in match["pair"])
    field = match.setdefault("field", deepcopy(match["lineups"]))[req.team_id]
    require(
        req.outgoing_id in field and req.incoming_id in bench(live, req.team_id),
        "Проверьте состав и запасных",
    )
    stop_minutes(match, now)
    if live["state"] == "running":
        match["running_since"] = max(now, match.get("auto_resume_at", 0))
    if "minutes_ms" in match:
        match["minutes_ms"].setdefault(req.incoming_id, 0)
    field[field.index(req.outgoing_id)] = req.incoming_id
    match.setdefault("substitutions", []).append({**req.model_dump(), "at": now})
    team = next(t for t in live["teams"] if t["id"] == req.team_id)
    if team.get("ordered") and req.outgoing_id in team["players"]:
        slot = team["players"].index(req.outgoing_id)
        team["players"][slot] = req.incoming_id
    else:
        if req.outgoing_id in team["players"]:
            team["players"].remove(req.outgoing_id)
        team["players"].append(req.incoming_id)
    for role in ("captain", "keeper"):
        if team[role] == req.outgoing_id:
            team[role] = None
    if req.outgoing_id in team["pinned"]:
        team["pinned"].remove(req.outgoing_id)


def finish(live, now, reason, *, period=False):
    match = live["current_match"]
    require(match is not None and live["state"] in {"running", "paused"})
    stop_minutes(match, now)
    match.pop("auto_resume_at", None)
    match.pop("awaiting_break", None)
    match.pop("swapped_for_next", None)
    if not period or match["period"] >= live["rules"]["periods"]:
        timer = live["clocks"].get("period")
        match.update(ended_at=now, reason=reason, left_ms=remaining(timer, now) if timer else None)
        live["matches"].append(match)
        live["current_match"] = None
    live["clocks"].pop("period", None)
    between_matches = live["current_match"] is None
    if not between_matches:
        match["awaiting_break"] = True
    live["clocks"]["change"] = clock_at(live["rules"]["change_seconds"] * 1000, now, between_matches)
    live["state"] = "break_time"


def expire(live, now):
    clock = live["clocks"].get("period")
    if live["state"] == "running" and clock and clock["deadline"] is not None and clock["deadline"] <= now:
        finish(live, clock["deadline"], "time", period=True)
        return True
    return False


def clock_command(live, action, req, now):
    clocks = live["clocks"]
    key = req.clock
    require(live["state"] in ACTIVE)
    match = live["current_match"]
    if key == "period" and match and match.get("auto_resume_at", 0) > now:
        require(action == "PauseClock", "Сначала оставьте игру на паузе")
        match.pop("auto_resume_at")
    if key == "period" and live["rules"]["mode"] == "goals":
        require(live["state"] in {"running", "paused"} and action != "AdjustClock")
        require((action == "PauseClock") == (live["state"] == "running"))
        live["state"] = "paused" if action == "PauseClock" else "running"
        return
    require(key in clocks)
    clock = clocks[key]
    ms = remaining(clock, now)
    running = clock["deadline"] is not None
    if action == "PauseClock":
        require(running and ms > 0)
        running = False
    elif action == "ResumeClock":
        require(not running and ms > 0)
        running = True
    else:
        require((req.remaining_ms is None) != (req.delta_ms is None))
        if req.remaining_ms is not None:
            require(req.reason, "Укажите причину изменения времени")
            ms = req.remaining_ms
        else:
            ms += req.delta_ms
        require(ms <= 36_000_000, "Слишком большое время")
    clocks[key] = clock_at(ms, now, running)
    if key == "change" and match and (running or not ms):
        match.pop("awaiting_break", None)
    if key == "period":
        live["state"] = "running" if running else "paused"
        if ms == 0:
            finish(live, now, "time", period=True)


def winning(live):
    return (
        live["rules"]["mode"] != "time" and max(live["current_match"]["score"]) >= live["rules"]["goal_limit"]
    )


def correct(live, req, now):
    require(
        live["state"] in {"running", "paused"}
        or (live["state"] == "break_time" and not live["current_match"])
    )
    goal = next((g for g in reversed(live["goals"]) if not g.get("void")), None)
    require(goal and goal["id"] == req.event_id, "Можно изменить только последний гол")
    if not live["current_match"]:
        require(
            live["matches"] and live["matches"][-1]["reason"] == "limit",
            "Матч завершён. Требуется разбор результата",
        )
        match = live["matches"].pop()
        live["current_match"] = match
        live["clocks"].pop("change", None)
        if (left := match.pop("left_ms")) is not None:
            live["clocks"]["period"] = clock_at(left, now, False)
        del match["reason"], match["ended_at"]
        live["state"] = "paused"
    match = live["current_match"]
    require(
        goal["match_id"] == match["id"] and goal["period"] == match["period"],
        "Начат новый матч или тайм. Требуется разбор результата",
    )
    match["score"][match["pair"].index(goal["team_id"])] -= 1
    if isinstance(req, Correct):
        require(req.team_id in match["pair"] and req.team_id != goal["team_id"])
        goal.update(team_id=req.team_id, scorer_id=None, assist_id=None)
        match["score"][match["pair"].index(req.team_id)] += 1
        if winning(live):
            finish(live, now, "limit")
    else:
        goal["void"] = True
        if match.get("auto_resume_at", 0) > now:
            # A withdrawn goal must not restart the clock behind the operator's back.
            clock_command(live, "PauseClock", Clock(clock="period"), now)
            stop_minutes(match, now)


def set_credits(goal, match, req, side):
    selected = {pid for pid in (req.scorer_id, req.assist_id) if pid is not None}
    require(req.scorer_id is None or req.scorer_id != req.assist_id, "Автор и ассистент должны быть разными")
    if goal.get("added_later"):
        # A missed goal has no known timestamp. Both players must have overlapped.
        players = set(match["lineups"][side])
        for sub in match.get("substitutions", []):
            if selected <= players:
                break
            if sub["team_id"] == side:
                players.remove(sub["outgoing_id"])
                players.add(sub["incoming_id"])
    else:
        players = set(goal.get("field", match["lineups"])[side])
    require(selected <= players, "Укажите игроков одной команды на поле в момент гола")
    goal.update(team_id=side, scorer_id=req.scorer_id, assist_id=req.assist_id)


def revise(live, req, now):
    match = next((m for m in live["matches"] if m["id"] == req.match_id), None)
    require(match and req.team_id in match["pair"])
    before = None
    if req.event_id is None:
        require(not req.void)
        goal = {"id": uuid4().hex, "match_id": match["id"], "added_later": True, "at": now, "period": None}
        set_credits(goal, match, req, req.team_id)
        live["goals"].append(goal)
    else:
        goal = next((g for g in live["goals"] if g["id"] == req.event_id), None)
        require(goal and not goal.get("void") and goal["match_id"] == req.match_id)
        before = {k: v for k, v in goal.items() if k != "field"}
        if req.void:
            goal["void"] = True
        else:
            set_credits(goal, match, req, req.team_id)
    valid = [g for g in live["goals"] if g["match_id"] == match["id"] and not g.get("void")]
    match["score"] = [sum(g["team_id"] == side for g in valid) for side in match["pair"]]
    result = live["result"]
    if result:
        result.update(revision=result["revision"] + 1, standings=standings(live))
    live.setdefault("corrections", []).append(
        {
            "at": now,
            "reason": req.reason,
            "match_id": req.match_id,
            "revision": result["revision"] if result else None,
            "before": before,
            "after": {k: v for k, v in goal.items() if k != "field"},
        }
    )


def apply(live, action, payload, now):
    """Apply a validated command to a working copy. The caller commits it with CAS."""
    req = parse(action, payload)
    state = live["state"]
    if action == "ReviseGoal":
        require(state in {"review", "final"} and not (live["result"] or {}).get("withdrawn"))
        revise(live, req, now)
        return
    require(state not in TERMINAL)
    if action == "SetAttendance":
        require(state in PREP | ACTIVE and req.attendance.keys() <= live["attendance"].keys())
        live["attendance"].update(req.attendance)
        prune(live)
    elif action in {"SetTeams", "ShuffleTeams"}:
        require(state in PREP or (state == "break_time" and not live["current_match"]))
        if state == "break_time":
            require(
                isinstance(req, Teams) and len(req.teams) == len(live["teams"]) and req.size == live["size"]
            )
        if isinstance(req, Shuffle):
            previous = live["teams"]
            require(not any(t["pinned"] for t in previous[req.count :]), "Сначала снимите закрепление")
            pinned = {pid for t in previous for pid in t["pinned"]}
            pool = [pid for pid, val in live["attendance"].items() if val == "present" and pid not in pinned]
            SystemRandom().shuffle(pool)
            teams = []
            for i, letter in enumerate("ABC"[: req.count]):
                team = (
                    Team(**previous[i])
                    if i < len(previous)
                    else Team(
                        id=letter, name="Команда " + letter, color=("blue", "yellow", "green")[i], players=[]
                    )
                )
                require(len(team.pinned) <= req.size, "Сначала снимите закрепление")
                team.ordered = False
                team.players = list(team.pinned)
                while pool and len(team.players) < req.size:
                    team.players.append(pool.pop())
                for field in ("keeper", "captain"):
                    if getattr(team, field) not in team.players:
                        setattr(team, field, None)
                teams.append(team)
        else:
            teams = req.teams
        live["teams"] = [t.model_dump() for t in teams]
        live["size"] = req.size
        check_teams(live, False)
        for team in live["teams"]:
            if team["ordered"] and team["keeper"]:
                players = team["players"]
                slot = players.index(team["keeper"])
                players[slot], players[-1] = players[-1], players[slot]
        if state == "ready":
            live["state"] = "draft"
    elif action == "SetRules":
        require(state in PREP)
        require(req.mode != "goals" or req.periods == 1, "Для нескольких таймов нужен таймер")
        live["rules"] = req.model_dump()
        live["state"] = "draft"
    elif action == "ReadySession":
        require(state in PREP)
        check_teams(live, True)
        live["state"] = "ready"
    elif action in {"StartSession", "StartNext"}:
        require(state == ("ready" if action == "StartSession" else "break_time"))
        start(live, req.pair, now)
    elif isinstance(req, Clock):
        clock_command(live, action, req, now)
        if req.clock == "period" and state != live["state"]:
            if live["state"] == "paused":
                stop_minutes(live["current_match"], now)
            elif live["state"] == "running":
                live["current_match"]["running_since"] = now
    elif action == "AttributeGoal":
        require(state in ACTIVE)
        goal = next((g for g in live["goals"] if g["id"] == req.event_id and not g.get("void")), None)
        require(goal)
        match = next(
            m for m in [*live["matches"], live["current_match"]] if m and m["id"] == goal["match_id"]
        )
        set_credits(goal, match, req, goal["team_id"])
    elif action == "SwapEnds":
        match = live["current_match"]
        require(state == "break_time" and match and match["id"] == req.match_id)
        require(not match.get("awaiting_break"), "Сначала начните перерыв")
        match["ends_swapped"] = not match.get("ends_swapped", False)
        match["swapped_for_next"] = not match.get("swapped_for_next", False)
    elif isinstance(req, Match):
        match = live["current_match"]
        require(match and match["id"] == req.match_id)
        if isinstance(req, Substitute):
            require(state in ACTIVE)
            substitute(live, match, req, now)
        elif isinstance(req, RecordGoal):
            require(state == "running" and req.team_id in match["pair"])
            require(now >= match.get("auto_resume_at", 0), "После гола ещё идёт автопауза")
            match["score"][match["pair"].index(req.team_id)] += 1
            live["goals"].append(
                {
                    "id": uuid4().hex,
                    "team_id": req.team_id,
                    "at": now,
                    "match_id": match["id"],
                    "period": match["period"],
                    "field": deepcopy(match.get("field", match["lineups"])),
                }
            )
            if winning(live):
                finish(live, now, "limit")
            elif req.auto_pause:
                # One atomic write. No polling or background job is needed for the restart.
                stop_minutes(match, now)
                restart = now + 10_000
                match.update(auto_resume_at=restart, running_since=restart)
                if timer := live["clocks"].get("period"):
                    live["clocks"]["period"] = clock_at(remaining(timer, now), restart)
        else:
            finish(live, now, "manual", period=action == "EndPeriod")
    elif isinstance(req, Undo):
        correct(live, req, now)
    elif action == "EndSession":
        require(state in ACTIVE)
        if live["current_match"]:
            require(req.reason, "Укажите причину досрочного завершения")
            if state == "break_time":
                live["state"] = "paused"
            finish(live, now, "manual")
        stop(live, "overall", now)
        live["clocks"].pop("change", None)
        live["state"] = "review"
    elif action == "FinalizeSession":
        require(state == "review")
        live["state"] = "final"
        live["played"] = sorted(
            {pid for match in live["matches"] for side in match["pair"] for pid in participants(match, side)}
        )
        live["result"] = {"revision": 1, "at": now, "standings": standings(live)}
    else:
        raise LiveError("Неизвестная команда", "UNKNOWN_COMMAND", 422)


def standings(live):
    rows = {
        t["id"]: {"id": t["id"], "won": 0, "lost": 0, "drawn": 0, "goals": 0, "against": 0, "points": 0}
        for t in live["teams"]
    }
    for match in live["matches"]:
        for i, side in enumerate(match["pair"]):
            row = rows[side]
            scored, conceded = match["score"][i], match["score"][1 - i]
            row["goals"] += scored
            row["against"] += conceded
            row["won" if scored > conceded else "lost" if scored < conceded else "drawn"] += 1
            row["points"] += 3 if scored > conceded else int(scored == conceded)

    def rank(r):
        return r["points"], r["goals"] - r["against"], r["goals"]

    table = sorted(rows.values(), key=rank, reverse=True)
    for i, row in enumerate(table):
        row["place"] = table[i - 1]["place"] if i and rank(row) == rank(table[i - 1]) else i + 1
    return table
