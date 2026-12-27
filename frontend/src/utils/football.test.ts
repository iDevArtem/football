import { it } from "node:test";
import assert from "node:assert/strict";
import { candidates, measured, periodScores, playerStats, votePath } from "./football.ts";

it("keeps voting distinct from a Telegram game invitation", () => {
  const url = new URL(votePath("abc"), "https://example.invalid");
  assert.equal(url.pathname, "/cabinet/profile/votes");
  assert.equal(url.searchParams.has("game_id"), false);
  assert.equal(url.searchParams.get("meeting"), "abc");
});

it("omits hidden and unmeasured metrics and formats measured intervals", () => {
  assert.equal(measured({}), "");
  assert.equal(measured({ goals: null, assists: null, time_ms: null }), "");
  assert.equal(measured({ goals: 1, time_ms: 90500 }), "1 мин 30 с · Голы · 1");
});

it("uses the on-field snapshot or real overlapping spells for a missed goal", () => {
  const match = {
    id: 1,
    score: [1, 0],
    period: 1,
    pair: ["A", "B"],
    lineups: { A: ["a", "b"], B: ["c", "d"] },
    substitutions: [
      { match_id: 1, team_id: "A", outgoing_id: "a", incoming_id: "e", at: 10 },
      { match_id: 1, team_id: "B", outgoing_id: "c", incoming_id: "f", at: 20 },
    ],
  };
  const goal = {
    match_id: 1,
    id: "g",
    team_id: "A",
    period: 1,
    at: 15,
    field: { A: ["e", "b"], B: ["c", "d"] },
  };
  assert.deepEqual(candidates(match, "A", goal), ["e", "b"]);
  assert.deepEqual(candidates(match, "A", undefined, "e"), ["b"]);
  assert.deepEqual(candidates(match, "A", undefined, "b"), ["a", "e"]);
  assert.deepEqual(candidates(match, "A", { ...goal, added_later: true }, "a"), ["b"]);
});

it("counts real spells and goals per match, retaining late and unattributed goals", () => {
  const match = {
    id: 2,
    pair: ["A", "B"],
    score: [3, 1],
    period: 2,
    lineups: { A: ["a", "b"], B: ["c", "d"] },
    substitutions: [
      { match_id: 2, team_id: "A", outgoing_id: "a", incoming_id: "e", at: 100 },
      { match_id: 2, team_id: "A", outgoing_id: "e", incoming_id: "a", at: 150 },
    ],
    minutes_ms: { a: 800000, b: 3000000, e: 2200000 },
  };
  const goal = { match_id: 2, team_id: "A", at: 0, period: 1, id: "g", scorer_id: "a", assist_id: "b" };
  const goals = [
    goal,
    { ...goal, match_id: 1 },
    { ...goal, void: true },
    { ...goal, period: 2, team_id: "B", scorer_id: "c", assist_id: null },
    { ...goal, period: 2, scorer_id: "e", assist_id: null },
    { ...goal, added_later: true, period: null, scorer_id: null, assist_id: null },
  ];
  assert.deepEqual(
    periodScores(match, goals).map((r) => r.score),
    [
      [1, 0],
      [1, 1],
      [1, 0],
    ],
  );
  assert.deepEqual(playerStats(match, "A", goals), [
    { id: "a", goals: 1, assists: 0, time: 800000 },
    { id: "e", goals: 1, assists: 0, time: 2200000 },
    { id: "b", goals: 0, assists: 1, time: 3000000 },
  ]);
  assert.equal(playerStats({ ...match, minutes_ms: undefined }, "B", goals)[0].time, undefined);
});
