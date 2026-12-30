import { it } from "node:test";
import assert from "node:assert/strict";
import type { GameParticipant, GameSummary } from "../../types/domain";
import type { Live } from "../../types/live";
import { personalLiveGame, fieldGame, fieldPair, fieldTeams, formation, pitchLines, placePlayers, swapPositions } from "./field.ts";

const now = Date.parse("2026-03-10T10:00Z");
const player = (id: string, props = {}) => ({
  id, user_id: id, type: "player", status: "confirmed", ...props,
} as GameParticipant);
const match = (id: string, props = {}) => ({
  id, start_at: "2026-03-10T11:00Z", duration_minutes: 60, status: "full",
  participants: [player("me")], ...props,
} as GameSummary);

it("selects personal games, including reserve, without borrowing a club or friend's entry", () => {
  const games = [
    match("club", { participants: [] }),
    match("friend", { participants: [player("me", { type: "friend" })] }),
    match("done", { status: "finished" }),
    match("expired", { start_at: "2026-03-10T08:00Z" }),
    match("mine", { participants: [player("me", { status: "reserve" })] }),
  ];
  assert.equal(fieldGame(games, "me", now)?.id, "mine");
  assert.equal(fieldGame(games, "other", now), undefined);
  assert.equal(fieldGame([...games, match("now", { status: "game_started" })], "me", now)?.id, "now");
});

it("replaces play only for a confirmed player in an ongoing game", () => {
  const started = { status: "game_started", live_active: true };
  const others = [
    match("upcoming"), match("over", { ...started, status: "finished" }),
    match("training", { ...started, kind: "training" }), match("practice", { ...started, kind: "practice" }),
    match("club", { ...started, can_manage: true, participants: [] }),
    ...[{ status: "reserve" }, { type: "friend" }, { is_masked: true }].map(p =>
      match("other", { ...started, participants: [player("me", p)] })),
  ];
  assert.equal(personalLiveGame(others, "me"), undefined);
  const plain = match("mine", { status: "game_started", kind: "pickup" });
  assert.equal(personalLiveGame([...others, plain], "me"), plain);
  assert.equal(personalLiveGame([plain], "other"), undefined);
  assert.equal(personalLiveGame([plain, match("active", started)], "me")?.id, "active");
});

it("opens the chosen personal match on the pitch and never silently substitutes another one", () => {
  const games = [match("first"), match("club", { participants: [] }), match("second", { start_at: "2026-03-11T11:00Z" })];
  assert.equal(fieldGame(games, "me", now, "second")?.id, "second");
  assert.equal(fieldGame(games, "me", now, "club"), undefined);
  assert.equal(fieldGame(games, "me", now, "missing"), undefined);
});

it("fits every supported size with one goalkeeper", () => {
  for (let size = 2; size <= 15; size++) {
    const rows = formation(size);
    assert.equal(rows.reduce((n, row) => n + row.count, 0), size);
    assert.deepEqual(rows.at(-1), { role: "GK", count: 1 });
  }
});

it("keeps the real queue untouched and the reserve out of provisional teams", () => {
  const participants = [player("1"), player("r", { status: "reserve" }), player("2"), player("3")];
  const teams = fieldTeams(match("a", { participants, teams_count: 2 }));
  assert.deepEqual(teams.map(t => t.players), [["1", "3"], ["2"]]);
  assert.deepEqual(participants.map(p => p.id), ["1", "r", "2", "3"]);
});

it("uses current substitutions, respects a named keeper and preserves the waiting team", () => {
  const teams = [{ id: "A", players: ["old", "k"], keeper: "k" }, { id: "C", players: ["3"] }];
  const live = { teams, current_match: { field: { A: ["k", "new"] }, lineups: { A: ["old", "k"] } } } as Live;
  const [side, waiting] = fieldTeams(match("a"), live);
  const places = placePlayers(5, side, [player("new", { primary_position: "MID" }), player("k")]);
  assert.deepEqual(places, [null, "new", null, null, "k"]);
  assert.deepEqual(waiting.players, ["3"]);
  assert.deepEqual(teams[0].players, ["old", "k"]);
});

it("shows the active pair in score order even when my team is waiting", () => {
  const teams = fieldTeams(match("a", { participants: [player("1"), player("me"), player("3")], teams_count: 3 }));
  const ids = (pair: ReturnType<typeof fieldPair>) => pair.map(t => t.id);
  assert.deepEqual(ids(fieldPair(teams, ["3", "1"], "me", ["1", "2"])), ["3", "1"]);
  assert.deepEqual(ids(fieldPair(teams, undefined, "me")), ["2", "1"]);
  assert.deepEqual(ids(fieldPair(teams, undefined, "me", ["3", "2"])), ["3", "2"]);
  assert.deepEqual(ids(fieldPair(teams, undefined, "me", ["1", "1"])), ["1", "2"]);
});

it("mirrors both halves without dropping or repeating slots", () => {
  for (let size = 2; size <= 15; size++) {
    for (const top of [true, false]) {
      const rows = pitchLines(size, top);
      assert.ok(rows.every(r => top ? r.y < 49 : r.y > 49));
      assert.ok(top ? rows.at(-1).y < 10 : rows.at(-1).y > 88);
      assert.deepEqual(rows.flatMap(r => Array.from({ length: r.count }, (_, i) => r.start + i)),
        Array.from({ length: size }, (_, i) => i));
    }
  }
});

it("moves to empty or occupied slots without mutating the real lineup", () => {
  const order = ["a", null, "b"];
  assert.deepEqual(swapPositions(order, 0, 2), ["b", null, "a"]);
  assert.deepEqual(swapPositions(order, 2, 1), ["a", "b", null]);
  assert.equal(swapPositions(order, 0, -1), order);
  assert.deepEqual(order, ["a", null, "b"]);
});
