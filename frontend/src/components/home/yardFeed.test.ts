import { it } from "node:test";
import assert from "node:assert/strict";
import type { GameSummary } from "../../types/domain";
import type { Meeting } from "../../types/football";
import { defaults, distance, filterGames, focusGame, groupDays, recentResult, walk } from "./yardFeed.ts";
import { yardEvent } from "./yardSchedule.ts";

const now = new Date("2026-12-31T16:30:00Z");
const me = { id: "p", user_id: "me", status: "confirmed", type: "player" };
const base = {
  id: "a",
  status: "registration_open",
  start_at: "2026-12-31T17:00:00",
  kind: "match",
  players_per_team: 6,
  max_players: 12,
  confirmed_count: 11,
  participants: [me],
  duration_minutes: 90,
} as GameSummary;
const second = { ...base, id: "b", start_at: "2026-12-31T22:15:00Z" };
const reserve = {
  ...base,
  id: "r",
  status: "full",
  confirmed_count: 12,
  participants: [{ ...me, status: "reserve" }],
} as GameSummary;
const open = { ...base, id: "o", participants: [] };
const all = [open, reserve, second].map((g) => yardEvent(g, now));

it("groups at Kyiv midnight across New Year, keeps the next date separate and promotes my reserve once", () => {
  const groups = groupDays(all, 0, now, false, "me");
  assert.deepEqual(
    groups.map((g) => g.rows.map((e) => e.game.id)),
    [["r", "o"], ["b"]],
  );
  assert.deepEqual(
    groupDays(all, 1, now, false).map((g) => g.diff),
    [1],
  );
  assert.deepEqual(
    groupDays(all, 2, now, false)[0].rows.map((e) => e.game.id),
    ["o", "r"],
  );
  assert.deepEqual(
    groupDays(all.slice(2), 0, now, false).map((g) => g.rows.length),
    [0, 1],
  );
  assert.deepEqual(
    groupDays(all.slice(2), 0, now, true).map((g) => g.rows.length),
    [0],
  );
});
it("combines kickoff, pitch, team size and availability without treating reserve as open", () => {
  const f = { ...defaults, after: "19:00", format: 6, free: true };
  assert.deepEqual(
    filterGames(all, f, +now).map((e) => e.game.id),
    ["o"],
  );
  for (const patch of [{ after: "19:01" }, { format: 5 }, { pitch: "unknown" }])
    assert.deepEqual(filterGames(all, { ...f, ...patch }, +now), []);
  assert.deepEqual(filterGames([yardEvent({ ...base, kind: "training" }, now)], f, +now), []);
});
it("reserves, masked and management-only access do not trigger the personal countdown", () => {
  assert.equal(focusGame([base], "me", +now - 1), undefined);
  assert.equal(focusGame([base], "me", +now), base);
  assert.equal(
    focusGame(
      [
        reserve,
        { ...open, can_manage: true },
        { ...base, participants: [{ ...base.participants[0], is_masked: true }] },
      ],
      "me",
      +now,
    ),
    undefined,
  );
  const live = { ...second, status: "game_started" } as GameSummary;
  assert.equal(focusGame([base, live], "me", +now), live);
  assert.equal(focusGame([{ ...reserve, status: "game_started" }], "me", +now), undefined);
});
it("picks the last confirmed meeting until one day after voting closes", () => {
  const latest = { game_id: "last", vote_until: +now, games: [{ match_id: 1 }] } as Meeting;
  const old = { ...latest, game_id: "old", vote_until: +now - 1000 };
  assert.equal(recentResult([old, latest, { ...latest, games: [], vote_until: +now + 5000 }], +now), latest);
  assert.equal(recentResult([latest], +now + 86400000), undefined);
});
it("shows only approximate local distances when both points are known", () => {
  const origin = { latitude: 48.5, longitude: 32 };
  assert.equal(walk(distance(origin, base)), undefined);
  const g = { ...base, location: { ...origin, latitude: 48.51 } } as GameSummary;
  assert.equal(walk(distance(origin, g)), "1,1 км · ≈ 13 мин пешком");
  assert.equal(walk(distance(undefined, g)), undefined);
});
