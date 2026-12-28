import assert from "node:assert/strict";
import { it } from "node:test";
import { stepField } from "./contacts.ts";
import { arrange, ballGroups, passProgress, receive, walk } from "./movement.ts";
import { startRetrieval } from "./shots.ts";

function formation(groups: number[], feet: number[][]) {
  const layout = arrange(groups, 520, 400, true);
  layout.forEach((p, i) => {
    p.x = feet[i][0];
    p.y = feet[i][1] - p.size * .39;
    for (const leg of p.route.legs) leg.x = leg.y = leg.dx = leg.dy = 0;
  });
  return { layout, teams: ballGroups(groups) };
}

it("passes to the open teammate even if another group blocks the next player in order", () => {
  for (const blocked of [1, 2]) {
    const { layout, teams } = formation([3, 2], [
      [80, 100], [420, 100], [80, 320], blocked === 1 ? [250, 100] : [80, 210], [420, 350],
    ]);
    const busy = new Set([3, 4]);
    const [team] = teams;
    let view = stepField(layout, teams, 0, busy, 7);
    for (let n = 0; n < 120 && view.frames[0].kick < 0; n++) {
      view = stepField(layout, teams, 1 / 60, busy, 7, view);
    }
    assert.equal(view.frames[0].kick, 0);
    assert.equal(team.to, blocked === 1 ? 2 : 1);
  }
});

it("changes the angle before passing when the only lane is blocked", () => {
  const { layout, teams } = formation([3], [[80, 130], [400, 130], [240, 130]]);
  const busy = new Set([2]);
  let view = stepField(layout, teams, 0, busy, 7);
  for (let n = 0; n < 300 && !teams[0].passes; n++) {
    view = stepField(layout, teams, 1 / 60, busy, 7, view);
    const ball = view.frames[0];
    if (ball.kick === 0) assert.ok(Math.abs(ball.y - 130) > 40);
    assert.ok(Math.hypot(ball.x - 240, ball.y - 130) > 21);
    assert.equal(teams[0].retrieval, undefined);
  }
  assert.equal(teams[0].from, 1);
  assert.ok(Math.abs(view.frames[0].y - 130) > 50, "the receiver also steps out from behind the marker");
});

it("breaks into space after the kick and meets the return pass in stride", () => {
  for (const hz of [30, 60]) {
    const { layout, teams } = formation([2], [[80, 160], [420, 160]]);
    const [team] = teams;
    const busy = new Set<number>();
    let view = stepField(layout, teams, 0, busy, 7);
    let atReturn: number | undefined;
    for (let n = 0; n < 6 * hz && team.passes < 2; n++) {
      const last = view;
      view = stepField(layout, teams, 1 / hz, busy, 7, last);
      const ball = view.frames[0];
      assert.equal(team.retrieval, undefined);
      assert.ok(Math.hypot(ball.x - last.frames[0].x, ball.y - last.frames[0].y) < 520 / hz);
      if (!team.passes) assert.ok(Math.abs(ball.y - 160) < .001);
      if (ball.kick === 1 && atReturn === undefined) {
        assert.equal(team.to, 0);
        assert.ok(view.poses[0].frame < 36);
        atReturn = view.poses[0].ballY - 160;
        assert.ok(Math.abs(atReturn) > 45);
      }
    }
    assert.equal(team.passes, 2);
    assert.equal(team.from, 0);
    assert.ok(atReturn !== undefined);
    assert.ok((view.frames[0].y - 160 - atReturn) * Math.sign(atReturn) > 20);
  }
});

it("redirects the incoming pass at first contact, leading the runner without a second wind-up", () => {
  for (const hz of [30, 60]) {
    const { layout, teams } = formation([2], [[80, 160], [420, 160]]);
    const [team] = teams;
    const busy = new Set<number>();
    let view = stepField(layout, teams, 0, busy, 7);
    for (let n = 0; n < 3 * hz && !team.passes; n++) view = stepField(layout, teams, 1 / hz, busy, 7, view);
    const contact = view.frames[0];
    assert.equal(team.from, 1);
    assert.ok(Math.hypot(contact.x - 420, contact.y - 160) < .01);
    const runner = view.poses[0];
    const next = stepField(layout, teams, 1 / hz, busy, 7, view);
    assert.equal(next.frames[0].kick, 1);
    assert.ok(next.frames[0].x < contact.x - 4);
    assert.ok(next.frames[0].y > contact.y);
    view = next;
    for (let n = 0; n < 1.2 * hz && team.passes < 2; n++) view = stepField(layout, teams, 1 / hz, busy, 7, view);
    assert.equal(team.from, 0);
    assert.ok(view.frames[0].y > runner.ballY + 45);
  }
});

it("plays first time to a third runner who gets clear while the ball is travelling", () => {
  const { layout, teams } = formation([4], [[80, 130], [415, 130], [415, 335], [415, 234]]);
  const [team] = teams;
  const busy = new Set([2, 3]);
  let view = stepField(layout, teams, 0, busy, 7);
  for (let n = 0; n < 90 && !team.passes; n++) {
    view = stepField(layout, teams, 1 / 30, busy, 7, view);
    if (view.frames[0].kick === 0) {
      busy.delete(2);
      busy.add(0);
    }
  }
  const runner = view.poses[2];
  view = stepField(layout, teams, 1 / 30, busy, 7, view);
  assert.equal(view.frames[0].kick, 1);
  assert.equal(team.to, 2);
  for (let n = 0; n < 38 && team.passes < 2; n++) {
    view = stepField(layout, teams, 1 / 30, busy, 7, view);
    assert.ok(Math.hypot(view.frames[0].x - 415, view.frames[0].y - 234) > 28);
  }
  assert.equal(team.from, 2);
  assert.ok(view.frames[0].x < runner.ballX - 45);
});

it("pauses a support run for a greeting and plays the open third player", () => {
  const { layout, teams } = formation([3], [[80, 120], [420, 120], [260, 330]]);
  const busy = new Set([2]);
  let view = stepField(layout, teams, 0, busy, 7);
  for (let n = 0; n < 150 && !teams[0].passes; n++) view = stepField(layout, teams, 1 / 60, busy, 7, view);
  assert.equal(teams[0].from, 1);
  const runner = view.poses[0];
  assert.ok(Math.hypot(runner.ballX - 80, runner.ballY - 120) > 20);
  busy.delete(2);
  busy.add(0);
  for (let n = 0; n < 180 && teams[0].passes < 2; n++) {
    view = stepField(layout, teams, 1 / 60, busy, 7, view);
    assert.deepEqual([view.poses[0].x, view.poses[0].y], [runner.x, runner.y]);
  }
  assert.equal(teams[0].from, 2);
});

it("traps a late-closed return, dribbles into space, pauses for speech and passes when clear", () => {
  for (const hz of [30, 60]) {
    const { layout, teams } = formation([3], [[80, 160], [435, 160], [435, 245]]);
    const [team] = teams;
    const busy = new Set([2]);
    let view = stepField(layout, teams, 0, busy, 7);
    for (let n = 0; n < 3 * hz && !team.passes; n++) {
      if (team.elapsed > team.turn - .1) busy.add(0);
      view = stepField(layout, teams, 1 / hz, busy, 7, view);
    }
    assert.equal(team.from, 1);
    const trap = view.frames[0];
    for (let n = 0; n < 2 * hz; n++) {
      const last = view.frames[0];
      view = stepField(layout, teams, 1 / hz, busy, 7, view);
      const ball = view.frames[0], owner = view.poses[1];
      assert.equal(ball.kick, -1);
      assert.ok(Math.hypot(ball.x - last.x, ball.y - last.y) < 170 / hz);
      assert.ok(Math.hypot(ball.x - owner.x, ball.y - owner.y - layout[1].size * .39) < layout[1].size * .36);
      assert.ok(Math.hypot(ball.x - 435, ball.y - 245) > 75);
      assert.ok(ball.x < 510 && ball.y > 10);
      if (n === hz) {
        busy.add(1);
        for (let i = 0; i < hz; i++) view = stepField(layout, teams, 1 / hz, busy, 7, view);
        assert.deepEqual([view.poses[1].x, view.poses[1].y, view.frames[0].x, view.frames[0].y],
          [owner.x, owner.y, ball.x, ball.y]);
        busy.delete(1);
      }
    }
    assert.ok(Math.hypot(view.frames[0].x - trap.x, view.frames[0].y - trap.y) > 55);
    busy.delete(0);
    for (let n = 0; n < 4 * hz && team.from === 1; n++) view = stepField(layout, teams, 1 / hz, busy, 7, view);
    assert.equal(team.from, 0);
  }
});

it("opens a second lane during the pass and regroups smoothly when the new owner waits", () => {
  const { layout, teams } = formation([4], [[80, 130], [415, 130], [415, 335], [415, 234]]);
  const busy = new Set([2, 3]);
  let view = stepField(layout, teams, 0, busy, 7);
  let opened = false;
  for (let n = 0; n < 9 * 30; n++) {
    const last = view.poses[2];
    view = stepField(layout, teams, 1 / 30, busy, 7, view);
    if (view.frames[0].kick === 0) busy.delete(2);
    // Both lanes close just before contact. This receiver must wait
    // instead of immediately redirecting the ball to either runner.
    if (!teams[0].passes && teams[0].elapsed > teams[0].turn - .05) {
      busy.add(0);
      busy.add(2);
    }
    if (teams[0].from === 1) {
      busy.delete(0);
      busy.delete(2);
      busy.add(1);
    }
    const p = view.poses[2];
    assert.ok(Math.hypot(p.x - last.x, p.y - last.y) < layout[2].size * .05);
    if (!teams[0].passes) {
      // At the marker's depth, the new lane must pass clear of their feet.
      const gap = (415 - p.ballX) * (234 - 130) / (p.ballY - 130);
      if (gap > layout[2].size * .35) opened = true;
    }
  }
  assert.ok(opened);
  assert.equal(teams[0].from, 1);
  assert.deepEqual([view.poses[2].ballX, view.poses[2].ballY], [415, 335]);
});

it("leads a runner along the route and keeps a fixed flight path even if they stop", () => {
  for (const hz of [30, 60]) for (const stop of [false, true]) {
    const { layout, teams } = formation([2], [[75, 160], [430, 65]]);
    const [team] = teams;
    const leg = { ...layout[1].route.legs[0], dy: 300, length: 300, rest: 0, travel: 5, run: true };
    layout[1].route = { duration: 5, legs: [leg] };
    const busy = new Set<number>();
    let view = stepField(layout, teams, 0, busy, 7);
    const origin = view.frames[0];
    for (let n = 0; n < 2 * hz && view.frames[0].kick < 0; n++) {
      view = stepField(layout, teams, 1 / hz, busy, 7, view);
    }
    assert.equal(view.frames[0].kick, 0);
    const runner = view.poses[1];
    const target = walk(layout, 1, team.meetAt);
    assert.ok(target.ballY > runner.ballY + 45);
    if (stop) busy.add(1);
    let samples = 0;
    for (let n = 0; n < 2 * hz; n++) {
      view = stepField(layout, teams, 1 / hz, busy, 7, view);
      if (team.retrieval || team.from !== 0) break;
      const t = passProgress(team);
      assert.ok(Math.abs(view.frames[0].x - origin.x - (target.ballX - origin.x) * t) < .001);
      assert.ok(Math.abs(view.frames[0].y - origin.y - (target.ballY - origin.y) * t) < .001);
      samples++;
    }
    assert.ok(samples > hz);
    if (stop) {
      assert.equal(team.retrieval?.shot, "pass");
      assert.equal(view.poses[1].y, runner.y);
      assert.ok(view.frames[0].y > runner.ballY + 45);
    } else {
      assert.equal(team.from, 1);
      assert.equal(team.retrieval, undefined);
      assert.ok(Math.hypot(view.frames[0].x - target.ballX, view.frames[0].y - target.ballY) < .01);
    }
  }
});

it("varies the combination when more than one teammate stays open", () => {
  const { layout, teams } = formation([3], [[80, 80], [400, 80], [240, 335]]);
  const [team] = teams;
  const busy = new Set<number>();
  const partners = new Set<number>();
  let view = stepField(layout, teams, 0, busy, 7);
  for (let n = 0; n < 30 * 20; n++) {
    view = stepField(layout, teams, 1 / 30, busy, 7, view);
    if (view.frames[0].kick === 0) partners.add(team.to);
  }
  assert.deepEqual(partners, new Set([1, 2]));
});

it("lets a teammate intercept a dribble after the carrier has pushed the ball ahead", () => {
  const { layout, teams } = formation([2], [[120, 160], [200, 160]]);
  const [team] = teams;
  receive(team, 0, layout[0].ground, { x: 102, y: 150.6 }, { x: 120, y: 160 });
  // Begin mid-touch. The second player starts crossing after the decision.
  team.carry = { start: team.reception!, end: { a: 170 / 520, b: 160 / 400 }, progress: 0 };
  team.covered = 1;
  const busy = new Set([1]);
  let view = stepField(layout, teams, 1 / 30, busy, 10);
  busy.clear();
  layout[1].x = 150;
  for (let n = 0; n < 15 && !team.from; n++) {
    view = stepField(layout, teams, 1 / 30, busy, 10, view);
  }
  assert.equal(team.from, 1);
  assert.ok(view.frames[0].x < 150);
  assert.equal(team.carry, undefined);
});

it("holds a planted ball against a gentle nudge but loses it on a hard hit", () => {
  for (const speed of [45, 320]) {
    const { layout, teams } = formation([2, 1], [[65, 100], [360, 90], [410, 320]]);
    const { ground } = layout[0];
    const busy = new Set([2]);
    receive(teams[0], 0, ground, { x: 65, y: 100 }, { x: 85, y: 100 });
    const other = startRetrieval(ground, "pass", { x: 410, y: 320 }, { x: 85, y: 114 });
    other.ball.vb = -speed / 400;
    teams[1].retrieval = other;
    const start = stepField(layout, teams, 0, busy, 7);
    const view = stepField(layout, teams, 1 / 60, busy, 7, start);
    if (speed === 45) {
      assert.ok(teams[0].reception && !teams[0].retrieval);
      assert.equal(view.frames[0].y, 100);
      assert.ok(other.ball.vb > 0);
    } else {
      assert.ok(teams[0].retrieval?.deflected);
      assert.ok(view.frames[0].y < 100);
    }
  }
});
