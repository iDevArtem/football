import assert from "node:assert/strict";
import { it } from "node:test";
import type { Live, Rules } from "../../types/live";
import { placePlayers } from "../home/field.ts";
import { move } from "../../utils/liveClock.ts";
import { attendance, checkInGroups, exchange, rulesLabel, teamFormat, togglePin } from "./lineup.ts";

function fixture() {
  const teams = teamFormat([], 3, 3);
  const ids = Array.from({ length: 12 }, (_, i) => String(i));
  for (const [index, t] of teams.entries()) {
    t.players = ids.slice(index * 3, index * 3 + 3);
    t.keeper = t.players[0];
    t.captain = t.players[1];
    t.pinned = [t.players[2]];
  }
  return {
    teams,
    size: 3,
    people: ids.map((id) => ({ id, primary_position: "FWD" })),
    attendance: Object.fromEntries(
      ids.map((id, i) => [id, i === 10 ? "absent" : i === 11 ? "unknown" : "present"]),
    ),
  } as Live;
}

it("retains pinned players and clears displaced roles when resizing", () => {
  const { teams } = fixture();
  assert.equal(teamFormat(teams, 2, 2), null);
  const next = teamFormat(togglePin(teams, "8"), 2, 2);
  assert.deepEqual(
    next.map((t) => t.players),
    [
      ["0", "2"],
      ["3", "5"],
    ],
  );
  assert.ok(next.every((t) => t.captain === null && t.keeper === t.players[0]));
  assert.deepEqual(teams[0].players, ["0", "1", "2"]);
  assert.equal(teamFormat(togglePin(togglePin(teams, "0"), "1"), 3, 2), null);
});

it("only present players without a team are on the bench and guests cannot infer attendance", () => {
  const live = fixture();
  assert.ok(attendance(live).full);
  assert.deepEqual(
    attendance(live).bench.map((p) => p.id),
    ["9"],
  );
  assert.deepEqual(attendance({ ...live, attendance: undefined }).bench, []);
  const teams = move(live.teams, "9", "B", "3");
  assert.equal(teams[1].keeper, null);
  assert.deepEqual(
    attendance({ ...live, teams }).bench.map((p) => p.id),
    ["3"],
  );
});

it("persists tactical positions across teams without carrying over the pin or captain", () => {
  const live = fixture();
  const teams = exchange(live, "1", "5");
  assert.deepEqual(teams[0].players, ["5", "2", "0"]);
  assert.equal(teams[0].captain, null);
  assert.deepEqual(teams[1].pinned, []);
  assert.deepEqual(placePlayers(3, teams[1], []), ["4", "1", "3"]);
  assert.equal(teams[2].ordered, undefined);
  assert.deepEqual(live.teams[0].players, ["0", "1", "2"]);
});

it("updates a confirmed keeper exchange and honours a later reassignment", () => {
  const live = fixture();
  const [team] = exchange(live, "0", "1");
  assert.equal(team.keeper, "1");
  assert.equal(team.captain, "1");
  assert.deepEqual(placePlayers(3, team, live.people), ["0", "2", "1"]);
  assert.deepEqual(placePlayers(3, { ...team, keeper: "2" }, live.people), ["0", "1", "2"]);
});

it("previews the exact time, goal limit and combined rules", () => {
  const rules: Rules = {
    mode: "time",
    periods: 2,
    period_seconds: 1500,
    goal_limit: 2,
    change_seconds: 10,
  };
  assert.equal(rulesLabel(rules), "2 × 25 мин");
  assert.equal(
    rulesLabel({ ...rules, period_seconds: 75, mode: "either" }),
    "2 × 1 мин 15 с или до 2 голов",
  );
  assert.equal(rulesLabel({ ...rules, mode: "goals", goal_limit: 1 }), "До 1 гола");
});

it("Групповая отметка явки пропускает резерв, отсутствующих и уже пришедших", () => {
  const live = fixture();
  live.people = live.people.map((p, i) => ({ ...p, status: i === 11 ? "reserve" : "confirmed" }));
  live.attendance["2"] = "unknown";
  const { waiting, absent, pending, present } = checkInGroups(live);
  assert.equal(present, 9);
  assert.deepEqual(
    waiting.map((p) => p.id),
    ["2", "11"],
  );
  assert.deepEqual(
    absent.map((p) => p.id),
    ["10"],
  );
  assert.deepEqual(
    pending.map((p) => p.id),
    ["2"],
  );
});
