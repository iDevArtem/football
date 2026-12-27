import { it } from "node:test";
import assert from "node:assert/strict";
import { clockText, remaining, anchorTime, accept, move } from "./liveClock.ts";

it("estimates server time independently of wall-clock jumps, stops at zero and holds a pause", () => {
  const base = anchorTime(20000, 1100, 1300);
  assert.equal(remaining({ deadline: 30000, remaining_ms: 12000 }, base + 1400), 9800);
  assert.equal(remaining({ deadline: 30000, remaining_ms: 12000 }, base + 51000), 0);
  assert.equal(remaining({ deadline: null, remaining_ms: 12000 }, base + 51000), 12000);
  assert.equal(clockText(1), "00:01");
  assert.equal(clockText(7200000), "2:00:00");
});

it("ignores older versions and refuses short responses for different audiences", () => {
  const snapshot = { session_id: "s", version: 5, view_revision: "owner", server_now: 600 };
  assert.equal(accept(snapshot, { ...snapshot, version: 4 }), false);
  assert.equal(accept(snapshot, { ...snapshot, view_revision: "reader", unchanged: true }), false);
  assert.equal(accept(snapshot, { ...snapshot, view_revision: "reader" }), true);
  assert.equal(accept(snapshot, { ...snapshot, unchanged: true }), true);
});

it("swaps two occupied places without duplicating players or carrying roles across sides", () => {
  const teams = ["A", "B"].map((id) => ({
    id,
    players: [id],
    pinned: [id],
    name: id,
    color: "red",
    captain: id,
    keeper: null,
  }));
  const swapped = move(teams, "A", "B", "B");
  assert.deepEqual(
    swapped.map((t) => t.players),
    [["B"], ["A"]],
  );
  assert.ok(swapped.every((t) => t.captain === null));
  assert.deepEqual(
    move(swapped, "B", null).map((t) => t.players),
    [[], ["A"]],
  );
  assert.deepEqual(teams[0].players, ["A"]);
});

it("freezes the remainder before the scheduled restart without a second request", () => {
  const clock = { remaining_ms: 52000, deadline: 72000 };
  assert.equal(remaining(clock, 10000), 52000);
  assert.equal(remaining(clock, 19999), 52000);
  assert.equal(remaining(clock, 20000), 52000);
  assert.equal(remaining(clock, 21500), 50500);
  assert.equal(remaining(clock, 72000), 0);
});
