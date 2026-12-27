import assert from "node:assert/strict";
import { it } from "node:test";
import { firstContact, separate, stepField } from "./contacts.ts";
import { arrange, ballGroups } from "./movement.ts";
import { pitchBounds, startRetrieval } from "./shots.ts";

it("finds the first boot on the entire segment, even when a player crosses between frames", () => {
  const start = { x: 0, y: 39 }, end = { x: 400, y: 39 };
  const before = [10, 300, 80, 20].map(x => ({ x, y: 0 }));
  const hit = firstContact(start, end, before, before, 100, 5, 0, 3);
  assert.equal(hit?.index, 2);
  assert.equal(hit?.t, .15);
  assert.equal(hit?.nx, -1);
  assert.equal(firstContact(end, { x: 500, y: 39 }, before, before, 100, 5, 0, 3), undefined);
  const moving = firstContact(start, end, [{ x: 200, y: -60 }], [{ x: 200, y: 60 }], 100, 5, -1, -1);
  assert.ok(moving && moving.t < .5 && moving.ny > 0);
});

it("sidesteps in a head-on encounter and leaves a player greeting in place", () => {
  for (const fixed of [true, false]) {
    const busy = new Set(fixed ? [1] : []);
    let last = [{ x: -100, y: 0 }, { x: 0, y: 0 }];
    let detour = 0;
    for (let i = 0; i < 100; i++) {
      const next = [{ x: 100, y: 0 }, { x: fixed ? 0 : -100, y: 0 }];
      separate(next, last, 60, 1 / 30, busy, new Map());
      const [a, b] = next;
      if (fixed) assert.deepEqual(b, last[1]);
      detour = Math.max(detour, Math.abs(a.y - b.y));
      assert.ok(Math.hypot(a.x - b.x, a.y - b.y) >= 29.99);
      assert.ok(Math.hypot(a.x - last[0].x, a.y - last[0].y) < 10);
      last = next;
    }
    assert.ok(detour > 40);
    assert.equal(last[0].x, 100);
  }
});

it("stops a pass at a third player, recovers it, and still completes an unobstructed pass", () => {
  for (const block of [false, true]) {
    const sizes = [3];
    const layout = arrange(sizes, 480, 280, true);
    const teams = ballGroups(sizes);
    const busy = new Set([2]);
    // Straight passing lane on the close-up, where there are no goals.
    layout.forEach((p, i) => {
      p.x = [80, 400, 240][i];
      p.y = i === 2 && !block ? 210 : 90;
      for (const leg of p.route.legs) leg.x = leg.y = leg.dx = leg.dy = 0;
    });
    let view = stepField(layout, teams, 0, busy, 7);
    const blocker = view.poses[2];
    let bounced = false;
    for (let n = 0; n < 600 && !teams[0].passes; n++) {
      view = stepField(layout, teams, 1 / 60, busy, 7, view);
      assert.deepEqual([view.poses[2].x, view.poses[2].y], [blocker.x, blocker.y]);
      if (block) assert.ok(view.frames[0].x <= blocker.x - 7);
      if (teams[0].retrieval?.deflected && !bounced) {
        assert.ok(teams[0].retrieval.ball.va < 0);
        bounced = true;
      }
    }
    assert.equal(bounced, block);
    assert.equal(teams[0].passes, 1);
    assert.equal(teams[0].from, block ? 0 : 1);
  }
});

it("deflects a shot off a player from another group before the goal, even at low frame rates", () => {
  for (const dt of [1 / 60, 1 / 30, .064]) {
    const pitch = pitchBounds(393, 786, 59, 118);
    const layout = arrange([1, 1], 275, 534, false, pitch);
    const teams = ballGroups([1, 1]);
    const busy = new Set([1]);
    const start = { x: pitch.goal, y: pitch.low + 200 };
    const feet = { x: start.x, y: start.y + 15 };
    teams[0].retrieval = startRetrieval(pitch, "goal", feet, start, 1);
    const initial = teams[0].retrieval.ball.va;
    const defender = stepField(layout, teams, 0, busy, 5).poses[1];
    layout[1].x += pitch.goal - defender.x;
    layout[1].y += pitch.low + 80 - defender.y - layout[1].size * .39;
    let view = stepField(layout, teams, 0, busy, 5);
    let bounced = false;
    for (let n = 0; n < 16 / dt && teams[0].retrieval; n++) {
      view = stepField(layout, teams, dt, busy, 5, view);
      const ball = view.frames[0];
      assert.ok(!ball.inNet && ball.y > pitch.low + 80);
      const state = teams[0].retrieval;
      if (state?.deflected && !bounced) {
        assert.ok(state.ball.va > 0 && state.ball.va < -initial);
        bounced = true;
      }
    }
    assert.ok(bounced);
    assert.equal(teams[0].retrieval, undefined);
  }
});

it("keeps an arriving player outside the footprint of a stationary teammate", () => {
  const sizes = [2];
  const layout = arrange(sizes, 480, 280, true);
  const teams = ballGroups(sizes);
  const busy = new Set([0, 1]);
  const arriving = new Map([[1, 900]]);
  let view = stepField(layout, teams, 0, busy, 7);
  const [a, b] = view.poses;
  const target = { x: b.x, y: b.y };
  b.x = a.x * 2 - b.x;
  b.y = a.y * 2 - b.y;
  for (let i = 0; i < 60; i++) {
    view = stepField(layout, teams, .064, busy, 7, view, arriving);
    const [fixed, runner] = view.poses;
    assert.deepEqual([fixed.x, fixed.y], [a.x, a.y]);
    assert.ok(Math.hypot(fixed.x - runner.x, fixed.y - runner.y) > layout[0].size * .49);
  }
  assert.deepEqual({ x: view.poses[1].x, y: view.poses[1].y }, target);
});
