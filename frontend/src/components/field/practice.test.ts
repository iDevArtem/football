import assert from "node:assert/strict";
import { it } from "node:test";
import { stepField } from "./contacts.ts";
import { arrange, ballGroups, receive } from "./movement.ts";
import { pitchBounds, startRetrieval } from "./shots.ts";

function scene(count = 4, vertical = false, hz = 30) {
  const pitch = vertical ? pitchBounds(393, 786, 59, 118) : pitchBounds(1060, 597, 95, 96);
  const layout = arrange([count], vertical ? 275 : 869, vertical ? 534 : 382, false, pitch, [1]);
  const teams = ballGroups([count], layout.map((_, i) => ({ key: "test-" + i })));
  const team = teams[0], size = layout[0].size, busy = new Set<number>();
  const sign = layout[1].keeper.sign;
  const point = (depth: number, side = 0) => {
    const a = (sign > 0 ? pitch.frontLow : pitch.frontHigh) + sign * depth * size;
    const b = pitch.goal + side * size;
    return vertical ? { x: b, y: a } : { x: a, y: b };
  };
  let frame = stepField(layout, teams, 0, busy, size * .095);
  const place = (i: number, feet: { x: number; y: number }) =>
    Object.assign(frame.poses[i], { x: feet.x, y: feet.y - size * .39 });
  const step = () => frame = stepField(layout, teams, 1 / hz, busy, size * .095, frame);
  return { layout, team, busy, size, pitch, sign, step, point, place, get frame() { return frame; } };
}

for (const vertical of [false, true]) {
  it("presses without taking a passing slot and rotates after winning the ball " + vertical, () => {
    const s = scene(4, vertical);
    const { team, size, layout, step } = s;
    let lastMarker = -1, last = s.frame, defended = 0, intercepted = false;
    for (let n = 0; n < 90 * 30; n++) {
      const next = step();
      const marker = team.practice?.defender;
      if (marker >= 0) {
        assert.ok(!layout[marker].keeper && marker !== team.from && marker !== team.to);
        const a = last.poses[marker], b = next.poses[marker];
        assert.ok(Math.hypot(b.x - a.x, b.y - a.y) < size * .24);
        defended++;
      }
      if (lastMarker >= 0 && team.from === lastMarker && team.reception) {
        assert.notEqual(marker, lastMarker);
        intercepted = true;
      }
      lastMarker = marker;
      last = next;
    }
    assert.ok(defended > 300 && intercepted);
  });
}

it("keeps a pair in attack and does not draft a player who is typing", () => {
  for (const count of [3, 4]) {
    const { team, busy, step } = scene(count);
    if (count === 4) busy.add(3);
    for (let i = 0; i < 300; i++) {
      step();
      assert.equal(team.practice?.defender, -1);
    }
  }
});

it("celebrates an actual goal with a partner, then releases both to open for the keeper", () => {
  const { team, step, pitch, point, place, sign, frame } = scene(3);
  place(0, point(3));
  Object.assign(frame.frames[0], point(.12, .55));
  const state = startRetrieval(pitch, "goal", point(3), frame.frames[0]);
  Object.assign(state.ball, { va: -sign * .88, vb: 0, vz: 0 });
  team.retrieval = state;
  let scorer = false, reply = false, returned = false;
  for (let i = 0; i < 100; i++) {
    const { poses, frames } = step();
    if (team.practice.action?.kind === "goal") {
      scorer ||= poses[0].frame >= 100 && poses[0].frame < 104;
      reply ||= poses[2].frame >= 100 && poses[2].frame < 104;
    }
    if (frames[0].kick === 1) { returned = true; break; }
  }
  assert.ok(scorer && reply && returned);
  assert.equal(team.practice.action, undefined);
});

it("looks away after a miss without freezing the rebound", () => {
  const { team, step, pitch, point, sign, frame } = scene(3);
  Object.assign(frame.frames[0], point(.22, 2));
  const state = startRetrieval(pitch, "goal", point(4, 1), frame.frames[0]);
  Object.assign(state.ball, { va: -sign * .8, vb: 0, vz: 0 });
  team.retrieval = state;
  let reacted = false;
  for (let i = 0; i < 25; i++) {
    const view = step();
    if (team.practice.action?.kind === "miss") {
      assert.ok(!view.frames[0].inNet && state.ball.va * sign > 0);
      reacted ||= view.poses[0].frame >= 104 && view.poses[0].frame < 120;
    }
  }
  assert.ok(reacted);
});

it("takes staggered breathers and exchanges signals with planted feet, then resumes play", () => {
  const s = scene(5);
  const { team, step } = s;
  let rest = false, signal = false, response = false;
  for (let t = 0; t < 90 * 30; t++) {
    const last = s.frame;
    const view = step();
    const a = team.practice.action;
    if (a?.kind !== "rest" && a?.kind !== "signal") continue;
    const actor = view.poses[a.player];
    assert.deepEqual([actor.x, actor.y], [last.poses[a.player].x, last.poses[a.player].y]);
    if (a.kind === "rest") rest = true;
    if (a.kind === "signal") {
      signal ||= actor.frame >= 100 && actor.frame < 104;
      const partner = view.poses[a.partner];
      response ||= partner.frame >= 100 && partner.frame < 104;
    }
  }
  assert.ok(rest && signal && response && team.passes > 2);
});

it("brings an off-ball player back to their own spot without a jump", () => {
  const { team, layout, place, size, step, point, busy } = scene(3);
  busy.add(0);
  const home = layout[2], away = point(1.6, 1.6);
  place(2, away);
  const gap = Math.hypot(away.x - home.x, away.y - home.y - size * .39);
  const next = step().poses[2];
  assert.ok(Math.hypot(next.x - away.x, next.y + size * .39 - away.y) < size * .1);
  let best = gap, returning = false;
  for (let n = 0; n < 300; n++) {
    const p = step().poses[2];
    returning ||= !!team.runs[2]?.regroup;
    best = Math.min(best, Math.hypot(p.x - home.x, p.y - home.y));
  }
  assert.ok(returning && best < size * .25);
});

it("gives the same players distinct habits and a dribbler takes a touch before a routine pass", () => {
  const roster = ["one", "two", "three"].map(key => ({ key }));
  const [team] = ballGroups([3], roster);
  assert.deepEqual(team.practice.styles, ballGroups([3], roster)[0].practice.styles);
  assert.equal(new Set(team.practice.styles).size, 3);
  const layout = arrange([3], 660, 430, true);
  const from = team.practice.styles.indexOf("dribbler");
  const at = { x: layout[from].x, y: layout[from].y + layout[from].size * .39 };
  receive(team, from, layout[from].ground, at, at);
  const busy = new Set<number>();
  let view = stepField(layout, [team], 0, busy, 6);
  let carried = false, passed = false;
  for (let i = 0; i < 180 && !passed; i++) {
    view = stepField(layout, [team], 1 / 30, busy, 6, view);
    carried ||= !!team.carry;
    passed = view.frames[0].kick === from;
  }
  assert.ok(carried && passed);
});

it("a playmaker passes up a marginal shot for a clear finish, a finisher shoots", () => {
  for (const style of ["playmaker", "finisher"] as const) {
    const { layout, team, point, step, pitch, place, frame } = scene(3);
    team.practice.styles[0] = style;
    const ball = point(4.6, 1.25), feet = point(4.85, 1.25), runner = point(2, -.9);
    place(0, feet);
    place(2, runner);
    layout[2].x = runner.x;
    layout[2].y = runner.y - layout[2].size * .39;
    for (const leg of layout[2].route.legs) leg.x = leg.y = leg.dx = leg.dy = 0;
    Object.assign(frame.frames[0], ball);
    receive(team, 0, pitch, feet, ball);
    for (let i = 0; i < 75; i++) if (step().frames[0].kick === 0) break;
    if (style === "playmaker") assert.equal(team.to, 2);
    else assert.equal(team.retrieval?.shot, "goal");
  }
});

it("answers an arriving player without taking over their greeting or interrupting chat", () => {
  const { team, step, busy } = scene(3);
  busy.add(2);
  team.practice.welcome = 2;
  team.practice.greetUntil = 1.5;
  const answer = step();
  assert.equal(team.practice.action?.kind, "welcome");
  assert.equal(team.practice.action?.player, 0);
  assert.equal(answer.poses[2].frame, 88);
  busy.add(0);
  step();
  assert.equal(team.practice.action, undefined);
});

it("lets the scorer react while another player goes to an unguarded net", () => {
  const pitch = pitchBounds(1060, 597, 95, 96);
  const layout = arrange([2], 869, 382, false, pitch);
  const teams = ballGroups([2]), team = teams[0], busy = new Set<number>();
  const start = { x: pitch.low + 10, y: pitch.goal };
  const feet = { x: pitch.low + 330, y: pitch.goal };
  const state = startRetrieval(pitch, "goal", feet, start);
  team.retrieval = state;
  Object.assign(state.ball, { va: -.85, vb: 0, vz: 0 });
  let frame = stepField(layout, teams, 0, busy, 5);
  frame.poses[1].x = pitch.low + 95;
  for (let t = 0; t < 10; t++) frame = stepField(layout, teams, 1 / 30, busy, 5, frame);
  assert.equal(team.from, 1);
  assert.equal(team.practice.action?.kind, "goal");
  assert.equal(team.practice.action?.player, 0);
  assert.notEqual(team.practice.action?.partner, 1);
});
