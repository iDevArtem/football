import pytest

from app.services.live import (
    LiveError,
    apply,
    expire,
    new_session,
    remaining,
    standings,
)

NOW = 1_800_000_000_000


def prepare(count=3, size=5, **rules):
    people = [{"_id": str(i), "status": "confirmed", "position": i} for i in range(count * size)]
    live = new_session({"duration_minutes": 120}, people, "op")
    apply(live, "SetAttendance", {"attendance": {p["_id"]: "present" for p in people}}, NOW)
    apply(live, "ShuffleTeams", {"count": count, "size": size}, NOW)
    apply(live, "SetRules", rules, NOW)
    apply(live, "ReadySession", {}, NOW)
    apply(live, "StartSession", {"pair": ["A", "B"]}, NOW)
    return live


def test_series_undo_and_standings():
    live = prepare()
    assert len({p for t in live["teams"] for p in t["players"]}) == 15
    for t in (100, 200):
        apply(live, "RecordGoal", {"match_id": 1, "team_id": "A"}, NOW + t)
    assert live["state"] == "break_time" and len(live["matches"]) == 1
    apply(live, "UndoEvent", {"event_id": live["goals"][-1]["id"], "reason": "Ошибка"}, NOW + 300)
    assert live["state"] == "paused" and not live["matches"]
    assert live["current_match"]["score"] == [1, 0]
    apply(live, "ResumeClock", {"clock": "period"}, NOW + 400)
    apply(live, "RecordGoal", {"match_id": 1, "team_id": "A"}, NOW + 500)
    assert remaining(live["clocks"]["change"], NOW + 500) == 10000
    apply(live, "StartNext", {"pair": ["A", "C"]}, NOW + 1500)
    for team in ["A", "C"]:
        apply(live, "RecordGoal", {"match_id": 2, "team_id": team}, NOW + 2000)
    assert expire(live, NOW + 301500)
    assert not expire(live, NOW + 420000)
    assert [(r["id"], r["points"]) for r in standings(live)] == [("A", 4), ("C", 1), ("B", 0)]
    apply(live, "EndSession", {}, NOW + 420000)
    apply(live, "FinalizeSession", {}, NOW + 420000)
    assert live["state"] == "final"


def test_clock_pause_and_second_period():
    live = prepare(2, 2, periods=2, mode="time")
    apply(live, "PauseClock", {"clock": "period"}, NOW + 70000)
    apply(live, "AdjustClock", {"clock": "period", "delta_ms": 10000}, NOW + 130000)
    apply(live, "ResumeClock", {"clock": "period"}, NOW + 130000)
    assert remaining(live["clocks"]["period"], NOW + 130000) == 240000
    assert expire(live, NOW + 370000)
    assert not live["matches"]
    apply(live, "StartNext", {}, NOW + 380000)
    assert live["current_match"]["period"] == 2
    assert expire(live, NOW + 680000)
    assert len(live["matches"]) == 1


def test_invalid_lineup_and_wrong_match():
    live = prepare()
    with pytest.raises(LiveError):
        apply(live, "RecordGoal", {"match_id": 2, "team_id": "A"}, NOW + 1)
    with pytest.raises(LiveError):
        apply(live, "RecordGoal", {"match_id": 1, "team_id": "C"}, NOW + 1)
    live["state"] = "draft"
    live["teams"][0]["players"][0] = live["teams"][1]["players"][0]
    with pytest.raises(LiveError):
        apply(live, "ReadySession", {}, NOW + 1)


def test_manual_roles_pinning_and_correction():
    live = prepare()
    live["state"] = "draft"
    team = live["teams"][0]
    player = team["players"][0]
    team.update(keeper=player, pinned=[player])
    apply(live, "ShuffleTeams", {"count": 3, "size": 5}, NOW)
    assert live["teams"][0]["keeper"] == player
    apply(live, "SetAttendance", {"attendance": {player: "absent"}}, NOW)
    assert live["teams"][0]["keeper"] is None and not live["teams"][0]["pinned"]
    live = prepare(count=2, mode="goals")
    apply(live, "RecordGoal", {"match_id": 1, "team_id": "B"}, NOW)
    apply(
        live,
        "CorrectEvent",
        {"event_id": live["goals"][0]["id"], "team_id": "A", "reason": "Неверная сторона"},
        NOW,
    )
    assert live["current_match"]["score"] == [1, 0]
    apply(live, "PauseClock", {"clock": "period"}, NOW)
    with pytest.raises(LiveError):
        apply(live, "RecordGoal", {"match_id": 1, "team_id": "B"}, NOW)
    apply(live, "ResumeClock", {"clock": "period"}, NOW)
    apply(live, "EndMatch", {"match_id": 1, "reason": "Дождь"}, NOW)
    apply(live, "StartNext", {"pair": ["B", "A"]}, NOW + 5000)
    assert live["current_match"]["id"] == 2


def test_overall_stops_next_match_not_current_and_change_never_starts_automatically():
    live = prepare(count=2, periods=2)
    apply(live, "AdjustClock", {"clock": "overall", "remaining_ms": 5000, "reason": "Поле занято"}, NOW)
    assert expire(live, NOW + 300000)
    apply(live, "StartNext", {}, NOW + 310000)
    assert expire(live, NOW + 1200000)
    assert live["matches"][0]["ended_at"] == NOW + 610000
    assert remaining(live["clocks"]["change"], NOW + 1200000) == 0
    with pytest.raises(LiveError):
        apply(live, "StartNext", {"pair": ["A", "B"]}, NOW + 1200000)


def test_synthetic_two_hours_and_sixty_people_fit_budget():
    from uuid import uuid4

    from bson import BSON

    live = prepare(count=3, size=15, mode="time")
    for i in range(45, 60):
        live["attendance"][str(i)] = "present"
    for i in range(24):
        t = NOW + i * 300000
        if i:
            apply(live, "StartNext", {"pair": ["B", "C"]}, t)
        for j in range(8):
            apply(live, "RecordGoal", {"match_id": i + 1, "team_id": "B"}, t + j * 1000)
            event = live["goals"][-1]["id"]
            apply(
                live,
                "CorrectEvent",
                {"event_id": event, "team_id": "C" if i else "A", "reason": "Ошибка"},
                t + j * 1000 + 1,
            )
        assert expire(live, t + 300000)
    for version in range(1500):
        live["events"].append(
            {
                "version": version,
                "actor_id": "a" * 24,
                "type": "CorrectEvent",
                "at": NOW,
                "payload": {"event_id": uuid4().hex, "reason": "а" * 120, "team_id": "C"},
            }
        )
        live["receipts"][uuid4().hex * 2] = {"hash": uuid4().hex * 2, "version": version}
    assert len(BSON.encode(live)) < 2 * 1024**2 - 256 * 1024
    assert len(live["matches"]) == 24


def test_minutes_pause_change_timeout_credits_and_revision():
    from app.services.football import meeting

    live = prepare(2, 2, periods=2, mode="time", period_seconds=60)
    live["attendance"]["bench"] = "present"
    old, second = live["teams"][0]["players"]
    other = live["teams"][1]["players"][0]
    sub = {"match_id": 1, "team_id": "A", "outgoing_id": old, "incoming_id": "bench"}
    apply(live, "RecordGoal", {"match_id": 1, "team_id": "A"}, NOW + 1000)
    gid = live["goals"][0]["id"]
    apply(live, "PauseClock", {"clock": "period"}, NOW + 20000)
    apply(live, "Substitute", sub, NOW + 30000)
    with pytest.raises(LiveError):
        apply(
            live, "Substitute", {**sub, "team_id": "B", "outgoing_id": other, "incoming_id": old}, NOW + 31000
        )
    for scorer in ("bench", other, second):
        with pytest.raises(LiveError):
            apply(
                live,
                "AttributeGoal",
                {"event_id": gid, "scorer_id": scorer, "assist_id": second},
                NOW + 40000,
            )
    apply(live, "AttributeGoal", {"event_id": gid, "scorer_id": old, "assist_id": second}, NOW + 40000)
    apply(live, "ResumeClock", {"clock": "period"}, NOW + 50000)
    assert expire(live, NOW + 95000)
    apply(live, "StartNext", {}, NOW + 120000)
    assert expire(live, NOW + 190000)
    apply(live, "EndSession", {}, NOW + 190000)
    apply(live, "FinalizeSession", {}, NOW + 190001)
    game = {"_id": "example", "live": live, "title": "Friendly", "start_at": NOW}

    def personal(pid):
        return meeting(game, pid, {}, NOW + 200000)

    assert personal(old)["goals"] == 1
    assert personal(old)["time_ms"] == 20000
    assert personal("bench")["time_ms"] == 100000
    assert personal(second)["time_ms"] == 120000
    assert personal(second)["assists"] == 1
    assert personal("bench")["won"] == 1
    fix = {"event_id": gid, "match_id": 1, "team_id": "B", "scorer_id": other, "reason": "Неверная сторона"}
    apply(live, "ReviseGoal", fix, NOW + 200000)
    assert personal(old)["goals"] is None and personal(old)["lost"] == 1
    assert personal(other)["goals"] == 1
    assert live["corrections"][0]["before"]["scorer_id"] == old
    assert live["result"]["at"] == NOW + 190001
    apply(live, "ReviseGoal", {**fix, "void": True}, NOW + 201000)
    assert personal(other)["drawn"] == 1
    assert live["result"]["revision"] == 3
    assert live["result"]["standings"] == standings(live)
    add = {"match_id": 1, "team_id": "A", "scorer_id": "bench", "reason": "Пропущен гол"}
    with pytest.raises(LiveError):
        apply(live, "ReviseGoal", {**add, "assist_id": old}, NOW + 202000)
    apply(live, "ReviseGoal", add, NOW + 203000)
    assert personal("bench")["goals"] == 1


def test_legacy_results_without_measurements_and_equal_weight_raters():
    from app.services.football import meeting, ratings, winners

    live = prepare(2, 2)
    apply(live, "RecordGoal", {"match_id": 1, "team_id": "A"}, NOW)
    apply(live, "EndSession", {"reason": "Стоп"}, NOW + 60000)
    apply(live, "FinalizeSession", {}, NOW + 70000)
    for key in ("minutes_ms", "field", "substitutions"):
        live["matches"][0].pop(key)
    row = meeting(
        {"live": live, "_id": 1, "title": "test", "start_at": NOW}, live["played"][0], {}, NOW + 80000
    )
    assert row["time_ms"] is row["goals"] is row["assists"] is None
    assert winners({"mvp": {"a": "x", "b": "x"}}) == []
    assert winners({"mvp": {"a": "x", "b": "x", "c": "y", "d": "y"}}) == ["x", "y"]

    def scores(score):
        return dict.fromkeys(["PAC", "SHO", "PAS", "DRI", "DEF", "PHY"], score)

    assert ratings([{"grades": {"a": scores(10)}}, {"grades": {"a": scores(8), "b": scores(1)}}]) == {
        "raters": 2,
        "scores": scores(5),
    }
