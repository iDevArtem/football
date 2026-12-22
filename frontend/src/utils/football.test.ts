import { it } from "node:test";
import assert from "node:assert/strict";
import { candidates, measured, votePath } from "./football.ts";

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
