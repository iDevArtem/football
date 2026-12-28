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
    // Begin at release to isolate collisions. Before wind-up a visible
    // blocker would cause the passer to choose another line.
    const [team] = teams;
    team.to = 1;
    team.elapsed = team.turn - 1.15;
    team.meetAt = team.clocks[1];
    team.heading = 0;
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

function movingBalls(balls: [number, number, number, number, number?][], dt: number) {
  const sizes = balls.map(() => 1);
  const layout = arrange(sizes, 480, 280, true);
  const teams = ballGroups(sizes);
  const busy = new Set(teams.map(t => t.from));
  const { ground } = layout[0];
  teams.forEach((team, i) => {
    const [x, y, vx, vy, lift = 0] = balls[i];
    const feet = { x: 40 + 100 * i, y: 50 };
    const state = startRetrieval(ground, "pass", feet, { x, y });
    Object.assign(state.ball, { va: vx / 480, vb: vy / 280, height: lift / 280 });
    team.retrieval = state;
  });
  const start = stepField(layout, teams, 0, busy, 5);
  const view = stepField(layout, teams, dt, busy, 5, start);
  return teams.map((team, i) => {
    const { va, vb } = team.retrieval!.ball;
    return { vx: va * 480, vy: vb * 280, hit: team.retrieval!.deflected, ...view.frames[i] };
  });
}

it("bounces fast balls head-on without swapping sides or adding energy", () => {
  for (const dt of [1 / 60, 1 / 30, .064]) {
    const [a, b] = movingBalls([[220, 140, 1200, 0], [260, 140, -1200, 0]], dt);
    assert.ok(a.hit && b.hit);
    assert.ok(a.x + 10 <= b.x && a.vx < 0 && b.vx > 0);
    assert.ok(Math.abs(a.vx + b.vx) < .001);
    assert.ok(b.vx > 890 && b.vx < 940);
  }
});

it("transfers speed to a stationary ball and resolves a second impact in the same frame", () => {
  const [a, b, c] = movingBalls([[180, 140, 1500, 0], [205, 140, 0, 0], [230, 140, 0, 0]], 1 / 30);
  assert.ok(a.hit && b.hit && c.hit);
  assert.ok(a.x + 10 <= b.x && b.x + 10 <= c.x);
  assert.ok(a.vx > 0 && b.vx > 0 && c.vx > 1100 && c.vx < 1300);
});

it("keeps tangential motion on an oblique impact and ignores separating or high balls", () => {
  const [a, b] = movingBalls([[200, 140, 900, 0], [220, 146, 0, 0]], 1 / 30);
  assert.ok(a.hit && b.hit && a.vx > 0 && b.vx > 0 && a.vy < 0 && b.vy > 0);
  assert.ok(Math.abs(a.vy + b.vy) < 10);
  assert.ok(Math.abs(b.vy / b.vx - .75) < .001);
  const leaving = movingBalls([[200, 140, -300, 0], [210, 140, 200, 0]], 1 / 30);
  const over = movingBalls([[200, 140, 900, 0, 20], [220, 140, 0, 0]], 1 / 30);
  assert.ok([...leaving, ...over].every(ball => !ball.hit));
});

it("knocks a ball away from a busy player, then lets both owners retrieve and resume", () => {
  const layout = arrange([1, 1], 500, 300, true);
  const teams = ballGroups([1, 1]);
  const busy = new Set([0, 1]);
  const dt = 1 / 60;
  const size = layout[0].size;
  const initial = stepField(layout, teams, 0, busy, 5);
  const target = initial.frames[1], owner = initial.poses[1];
  const angle = Math.atan2(target.y - owner.y - size * .39, target.x - owner.x);
  const dx = Math.cos(angle), dy = Math.sin(angle);
  const start = { x: target.x + dx * 32, y: target.y + dy * 32 };
  const first = { x: initial.poses[0].x, y: initial.poses[0].y + size * .39 };
  const shot = startRetrieval(layout[0].ground, "pass", first, start, 1);
  shot.ball.va = -dx * 250 / 500;
  shot.ball.vb = -dy * 250 / 300;
  teams[0].retrieval = shot;
  let view = stepField(layout, teams, 0, busy, 5);
  for (let n = 0; n < 12; n++) {
    view = stepField(layout, teams, dt, busy, 5, view);
    assert.deepEqual([view.poses[1].x, view.poses[1].y], [owner.x, owner.y]);
  }
  assert.ok(teams.every(t => t.retrieval?.deflected));
  assert.ok(Math.hypot(view.frames[1].x - target.x, view.frames[1].y - target.y) > 10);
  busy.clear();
  for (let n = 0; n < 900 && teams.some(t => !t.passes); n++) {
    view = stepField(layout, teams, dt, busy, 5, view);
    const [a, b] = view.frames;
    assert.ok(Math.hypot(a.x - b.x, a.y - b.y, a.lift - b.lift) >= 9.99);
  }
  assert.ok(teams.every(t => t.passes && !t.retrieval));
});

it("sends the nearest free member of the right group after a board rebound", () => {
  const layout = arrange([1, 3], 600, 360, true);
  const { ground, size } = layout[0];
  const teams = ballGroups([1, 3]);
  const team = teams[1];
  const busy = new Set([0]);
  // The player in the other group is closer to the board than any teammate.
  layout.forEach((p, i) => {
    p.x = [240, 70, 240, 335][i];
    p.y = [45, 210, 120, 95][i] - size * .39;
    for (const leg of p.route.legs) leg.x = leg.y = leg.dx = leg.dy = 0;
  });
  const state = startRetrieval(ground, "bank", { x: 70, y: 210 }, { x: 240, y: 8 });
  Object.assign(state.ball, { va: 0, vb: -240 / 360, vz: 0 });
  team.retrieval = state;
  let view = stepField(layout, teams, 0, busy, 6);
  const start = view.poses[2].y;
  view = stepField(layout, teams, 1 / 60, busy, 6, view);
  assert.equal(state.ball.rebounds, 1);
  assert.equal(team.from, 2);
  view = stepField(layout, teams, 1 / 60, busy, 6, view);
  assert.ok(view.poses[2].y < start && view.poses[2].frame < 36);
  const paused = view.poses[2];
  busy.add(2);
  for (let n = 0; n < 8; n++) {
    view = stepField(layout, teams, 1 / 60, busy, 6, view);
    assert.equal(team.from, 3);
    assert.deepEqual([view.poses[2].x, view.poses[2].y], [paused.x, paused.y]);
  }
});

it("controls a rolling ball and plays the next pass from the reception point", () => {
  for (const hz of [30, 60]) {
    const layout = arrange([3], 520, 300, true);
    const { ground, size } = layout[0];
    const teams = ballGroups([3]);
    const [team] = teams;
    const busy = new Set<number>();
    layout.forEach((p, i) => {
      p.x = [55, 260, 445][i];
      p.y = [210, 120, 185][i] - size * .39;
      for (const leg of p.route.legs) leg.x = leg.y = leg.dx = leg.dy = 0;
    });
    const state = startRetrieval(ground, "pass", { x: 55, y: 210 }, { x: 155, y: 120 });
    state.ball.va = 425 / 520;
    state.ball.rebounds = 1;
    team.retrieval = state;
    let view = stepField(layout, teams, 0, busy, 7);
    for (let n = 0; n < hz && !team.reception; n++) {
      view = stepField(layout, teams, 1 / hz, busy, 7, view);
    }
    assert.ok(team.reception && !team.retrieval);
    assert.equal(team.from, 1);
    const contact = view.frames[0];
    assert.ok(Math.abs(contact.x - (260 - size * .15 - 7)) < .01);
    assert.equal(view.poses[1].x, 260);
    assert.ok(Math.abs(contact.y - 120) < .01);
    let passed = false;
    for (let n = 0; n < hz * 4 && team.from === 1; n++) {
      const last = view.frames[0];
      view = stepField(layout, teams, 1 / hz, busy, 7, view);
      const ball = view.frames[0];
      assert.ok(Math.hypot(last.x - ball.x, last.y - ball.y) < 410 / hz);
      if (!passed) {
        assert.ok(Math.hypot(last.x - contact.x, last.y - contact.y) < 4);
        if (ball.kick === 1) passed = true;
      }
    }
    assert.ok(passed);
    assert.equal(team.from, 2);
    assert.equal(team.reception, undefined);
  }
});
