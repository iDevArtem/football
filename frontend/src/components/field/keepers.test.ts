import assert from "node:assert/strict";
import { it } from "node:test";
import { stepField } from "./contacts.ts";
import { demoCalls } from "./demo.ts";
import { arrange, ballGroups, receive } from "./movement.ts";
import { group, keeperSlots } from "./players.ts";
import { pitchBounds, startRetrieval } from "./shots.ts";

function duel(wide: boolean, depth = 1.95, lateral = .32) {
  const p = wide ? pitchBounds(1060, 597, 95, 96) : pitchBounds(393, 786, 59, 118);
  const layout = arrange([2], wide ? 869 : 275, wide ? 382 : 534, false, p, [1]);
  const { keeper, size } = layout[1];
  const sign = keeper!.sign;
  const line = sign > 0 ? p.frontLow : p.frontHigh;
  const [team] = ballGroups([2]);
  const busy = new Set<number>();
  function control(d: number, offset: number) {
    const point = (distance: number) => {
      const along = line + sign * size * distance, across = p.goal + size * offset;
      return p.vertical ? { x: across, y: along } : { x: along, y: across };
    };
    receive(team, 0, p, point(d + .21), point(d));
  }
  control(depth, lateral);
  let field = stepField(layout, [team], 0, busy, 4);
  function tick(count = 1) {
    for (let k = 0; k < count; k++) field = stepField(layout, [team], 1 / 60, busy, 4, field);
    const pose = field.poses[1];
    const y = pose.y + size * .39;
    return { frame: pose.frame, depth: ((p.vertical ? y : pose.x) - line) * sign / size,
      offset: ((p.vertical ? pose.x : y) - p.goal) / size };
  }
  function shield() {
    const ball = field.frames[0];
    field.poses[0].x = ball.x - (p.vertical ? 0 : sign * size * .21);
    field.poses[0].y = ball.y - size * .39 - (p.vertical ? sign * size * .21 : 0);
  }
  return { team, tick, control, busy, shield };
}

for (const wide of [false, true]) {
  it("narrows the angle, smothers a ball at the striker's feet and serves it " + wide, () => {
    const { team, tick, busy } = duel(wide);
    const out = tick(17);
    assert.ok(out.depth > .55 && out.offset > .04 && out.frame < 36);
    busy.add(1);
    assert.equal(tick(6).depth, out.depth);
    busy.clear();
    let smothered = false;
    for (let t = 0; t < 70; t++) {
      const pose = tick();
      if (team.retrieval?.hands) {
        assert.equal(team.retrieval.hands.keeper, 1);
        assert.ok(pose.frame >= 264 && pose.frame < 312);
        smothered = true;
        break;
      }
    }
    assert.ok(smothered);
    tick(150);
    assert.ok(!team.retrieval?.hands);
  });

  it("turns and sprints home when the attacker gets behind, without taking the ball " + wide, () => {
    const { team, tick, control } = duel(wide, 2.65);
    const advanced = tick(32);
    assert.ok(advanced.depth > .9);
    control(.62, 1.15);
    const running = tick(9);
    assert.ok(running.frame < 36 && running.depth < advanced.depth - .22);
    assert.ok(tick(30).depth < .3 && !team.retrieval?.hands);
  });

  it("finishes a missed lunge before running back when the striker sidesteps " + wide, () => {
    const { team, tick, control } = duel(wide);
    assert.ok(tick(28).frame >= 264);
    control(1.24, 1.28);
    const fall = tick(21);
    assert.ok(fall.frame >= 264 && !team.retrieval?.hands);
    const running = tick(28);
    assert.ok(running.frame < 36 && running.depth < fall.depth);
    assert.ok(tick(22).depth < .3 && !team.retrieval?.hands);
  });

  it("breaks off the run if the carrier shields the ball " + wide, () => {
    const { tick, shield } = duel(wide);
    const out = tick(19);
    shield();
    assert.ok(tick().depth < out.depth);
  });

  it("does not rush a distant carrier or a player at the corner flag " + wide, () => {
    assert.ok(duel(wide, 5).tick(25).depth < .3);
    assert.ok(duel(wide, 1.8, 2.8).tick(25).depth < .3);
  });
}

it("prefers listed keepers over substitutes, preserves solo play and gives the ball to an outfielder", () => {
  const groups = demoCalls().map(group);
  assert.deepEqual(keeperSlots(groups), [4, 8]);
  assert.deepEqual(keeperSlots([groups[0], groups[2]]), [2]);
  const own = group({ ...demoCalls()[0], keeper: true });
  assert.deepEqual(keeperSlots([own]), [0]);
  assert.deepEqual(keeperSlots([[own[0]]]), []);
  const pitch = pitchBounds(393, 786, 59, 118);
  const layout = arrange([3], 275, 534, false, pitch, [0]);
  const teams = ballGroups([3]);
  stepField(layout, teams, 0, new Set(), 4);
  assert.notEqual(teams[0].from, 0);
  assert.equal(arrange([3], 275, 534, true, undefined, [0])[0].keeper, undefined);
});

function shot(wide = false, speed = .42, offset = 0, masked = false, depth?: number) {
  const pitch = wide ? pitchBounds(1060, 597, 95, 96) : pitchBounds(393, 786, 59, 118);
  const layout = arrange([2], wide ? 869 : 275, wide ? 382 : 534, false, pitch, [1]);
  const teams = ballGroups([2]);
  const busy = new Set<number>(masked ? [0] : []);
  let field = stepField(layout, teams, 0, busy, 4);
  const size = layout[1].size;
  const sign = layout[1].keeper!.sign;
  const axis = sign > 0 ? pitch.low : pitch.high;
  const point = (along: number, across: number) => pitch.vertical
    ? { x: across, y: along } : { x: along, y: across };
  const ball = point(axis + sign * (depth ? depth * (pitch.high - pitch.low) : size * 1.35),
    pitch.goal + offset * pitch.halfMouth);
  const feet = point(axis + sign * (depth ? (depth + .08) * (pitch.high - pitch.low) : size * 3), pitch.goal);
  Object.assign(field.poses[0], feet, { y: feet.y - size * .39 });
  Object.assign(field.frames[0], ball);
  const state = startRetrieval(pitch, "goal", feet, ball);
  teams[0].retrieval = state;
  teams[0].shooting = true;
  Object.assign(state.ball, { va: -sign * speed, vb: 0, vz: 0 });
  function step(seconds: number) {
    for (let i = 0; i < Math.round(seconds * 60); i++)
      field = stepField(layout, teams, 1 / 60, busy, 4, field);
    return field.frames[0];
  }
  const across = () => pitch.vertical ? field.poses[1].x : field.poses[1].y + size * .39;
  return { state, step, sign, size, busy, pitch, across, keeper: layout[1].keeper! };
}

for (const wide of [false, true]) {
  for (const side of [-1, 1]) {
    it(`dives to side ${side}, parries in flight, gets up and returns (wide=${wide})`, () => {
      const { state, step, sign, pitch, across, keeper } = shot(wide, .61, side * .79, false, .29);
      const frames = new Set<number>();
      const row = 200 + (wide ? (side < 0 ? 32 : 48) : sign > 0 ? 0 : 16);
      let parried = false;
      for (let i = 0; i < 115; i++) {
        const frame = step(1 / 60).poses[1].frame;
        frames.add(frame);
        if (!parried && state.ball.rebounds) {
          assert.ok(frame >= row + 2 && frame <= row + 7);
          assert.ok((across() - pitch.goal) * side > 0);
          assert.ok(state.ball.va * sign > 0 && state.ball.vb * side > 0);
          parried = true;
        }
      }
      assert.ok(parried && frames.has(row + 8) && frames.has(row + 14));
      assert.ok(!state.ball.inNet && !keeper.dive);
      assert.ok(Math.abs(across() - pitch.goal) < pitch.halfMouth * .35);
    });
  }

  it("keeps the shooter out of a guarded net and lets the keeper restart after a goal " + wide, () => {
    const { state, step, sign, busy } = shot(wide, .96, .79);
    const goal = step(.35);
    assert.ok(goal.inNet);
    busy.add(1);
    const waiting = step(1.2);
    assert.ok(waiting.inNet && !state.restart && !state.collected);
    assert.equal(waiting.poses[0].x, goal.poses[0].x);
    assert.equal(waiting.poses[0].y, goal.poses[0].y);
    busy.clear();
    let pickup = false, served = false;
    for (let i = 0; i < 180; i++) {
      const frame = step(1 / 60);
      if (state.hands?.keeper === 1) pickup = true;
      if (frame.kick === 1) {
        served = true;
        assert.ok(!frame.inNet && state.ball.va * sign > 0);
        break;
      }
    }
    assert.ok(pickup && served);
  });

  it("finishes a missed dive before reaching into the net, then serves and recentres " + wide, () => {
    const { state, step, keeper, pitch, across, sign } = shot(wide, .86, -.79, false, .26);
    assert.ok(step(.5).inNet && keeper.dive);
    const resting = state.ball.a;
    assert.ok(step(.54).inNet && keeper.dive && !state.hands);
    assert.equal(state.ball.a, resting);
    step(.6);
    assert.ok(!keeper.dive && state.hands?.fromNet);
    assert.ok(Math.abs(across() - pitch.goal) > pitch.halfMouth * .6);
    step(1);
    assert.ok(!state.hands && state.ball.va * sign > 0);
    step(.95);
    assert.ok(Math.abs(across() - pitch.goal) < pitch.halfMouth * .35);
  });

  it("catches a reachable shot, waits while occupied and passes back on the turf " + wide, () => {
    const { state, step, sign, size, busy } = shot(wide);
    assert.ok(step(.55).lift > size * .3);
    assert.equal(state.hands?.keeper, 1);
    busy.add(1);
    step(1.5);
    assert.ok(state.hands);
    busy.clear();
    step(.9);
    assert.equal(state.hands, undefined);
    assert.ok(state.ball.va * sign > 0 && !state.ball.height && !state.ball.inNet);
  });

  it("clears a caught ball when no pass is available " + wide, () => {
    const { state, step, sign } = shot(wide, .42, 0, true);
    step(1.45);
    assert.ok(state.ball.va * sign > 0 && state.ball.height > 0);
  });

  it("parries hard shots and lets unreachable corners through " + wide, () => {
    const hard = shot(wide, .96);
    hard.step(.17);
    assert.ok(hard.state.ball.rebounds && hard.state.ball.va * hard.sign > 0);
    const corner = shot(wide, .96, .79);
    assert.ok(corner.step(.35).inNet);
  });
}

it("leaves a field player room to collect a rebound stopped just outside the keeper's reach", () => {
  const pitch = pitchBounds(393, 786, 59, 118);
  const layout = arrange([2], 275, 534, false, pitch, [1]);
  const teams = ballGroups([2]);
  const size = layout[1].size;
  const sign = layout[1].keeper!.sign;
  const y = (sign > 0 ? pitch.frontLow : pitch.frontHigh) + sign * size * .24;
  const ball = { x: pitch.goal, y: y + sign * size * .42 };
  const feet = { x: pitch.goal, y: y + sign * size * 1.8 };
  const state = startRetrieval(pitch, "pass", feet, ball);
  state.ball.rebounds = 1;
  teams[0].retrieval = state;
  teams[0].shooting = true;
  const busy = new Set<number>();
  let field = stepField(layout, teams, 0, busy, 4);
  for (let i = 0; i < 90 && teams[0].retrieval; i++)
    field = stepField(layout, teams, 1 / 30, busy, 4, field);
  assert.equal(teams[0].retrieval, undefined);
  assert.equal(teams[0].from, 0);
  assert.ok(teams[0].reception);
});

function outlets(wide: boolean, blockers = 0) {
  const p = wide ? pitchBounds(1060, 597, 95, 96) : pitchBounds(393, 786, 59, 118);
  const layout = arrange([3 + blockers], wide ? 869 : 275, wide ? 382 : 534, false, p, [2]);
  const { size, keeper } = layout[2];
  const sign = keeper.sign;
  const teams = ballGroups([layout.length]);
  const busy = new Set(layout.slice(3).map((_, j) => 3 + j));
  let field = stepField(layout, teams, 0, busy, size * .095);
  const feet = (i: number) => ({ x: field.poses[i].x, y: field.poses[i].y + size * .39 });
  const source = feet(2);
  const place = (i: number, point: { x: number; y: number }) =>
    Object.assign(field.poses[i], { x: point.x, y: point.y - size * .39 });
  const point = (depth: number, side: number) => ({
    x: source.x + size * (wide ? sign * depth : side),
    y: source.y + size * (wide ? side : sign * depth),
  });
  place(0, point(3, -.5));
  place(1, point(3, .5));
  busy.forEach(i => place(i, point(5 + (i - 3), -2)));
  Object.assign(field.frames[0], point(1.1, 0));
  const state = startRetrieval(p, "goal", feet(0), field.frames[0]);
  teams[0].retrieval = state;
  Object.assign(state.ball, { va: -sign * .42, vb: 0, vz: 0 });
  function tick() { field = stepField(layout, teams, 1 / 60, busy, size * .095, field); }
  for (let i = 0; i < 20 && !state.hands; i++) tick();
  assert.equal(state.hands?.keeper, 2);
  const side = (i: number) => (wide ? feet(i).y - source.y : feet(i).x - source.x) / size;
  const block = (i: number, receiver: number, t: number) => place(i, {
    x: source.x + (feet(receiver).x - source.x) * t,
    y: source.y + (feet(receiver).y - source.y) * t,
  });
  function kick() {
    for (let i = 0; i < 90 && state.hands; i++) tick();
    assert.equal(field.frames[0].kick, 2);
    return state.ball;
  }
  return { tick, side, block, kick, team: teams[0], place, point, sign, busy };
}

for (const marked of [0, 1]) {
  it("prefers more room for the first touch even with two clear lanes, marked " + marked, () => {
    const { tick, block, kick } = outlets(true, 1);
    for (let i = 0; i < 39; i++) tick();
    // A marker just beyond the boots limits space without crossing the pass.
    block(3, marked, 1.25);
    const ball = kick();
    assert.equal(ball.vz, 0);
    assert.equal(Math.sign(ball.vb), marked === 0 ? 1 : -1);
  });
}

it("leaves a player who stops mid-run in place and serves the other runner", () => {
  const { tick, side, busy, kick } = outlets(true);
  for (let i = 0; i < 16; i++) tick();
  busy.add(1);
  const stayed = side(1);
  const ball = kick();
  assert.equal(side(1), stayed);
  assert.ok(ball.vb < 0 && !ball.vz);
});

it("avoids feeding a tightly marked player even if the ball can reach the boots", () => {
  const { tick, block, kick } = outlets(true, 2);
  for (let i = 0; i < 49; i++) tick();
  block(3, 0, 1.16);
  block(4, 1, 1.16);
  assert.ok(kick().vz > 0);
});

for (const wide of [true, false]) {
  it("splits the shooter and partner into opposite passing lanes on a catch " + wide, () => {
    const { tick, side, kick, sign } = outlets(wide);
    const low = side(0), high = side(1);
    for (let i = 0; i < 39; i++) tick();
    assert.ok(side(0) < low - .45 && side(1) > high + .45);
    const ball = kick();
    assert.ok(ball.va * sign > 0 && !ball.vz);
  });

  it("passes to the better opening and lets the intended player receive " + wide, () => {
    const { tick, block, kick, team } = outlets(wide, 1);
    for (let i = 0; i < 49; i++) tick();
    block(3, 0, .5);
    const ball = kick();
    assert.ok(ball.vb > 0 && !ball.vz);
    for (let i = 0; i < 100 && team.retrieval; i++) tick();
    assert.equal(team.from, 1);
    assert.ok(team.reception);
  });

  it("clears towards the free flank when both lanes close during wind-up " + wide, () => {
    const { tick, block, kick, place, point, sign } = outlets(wide, 3);
    for (let i = 0; i < 49; i++) tick();
    block(3, 0, .55);
    block(4, 1, .55);
    place(5, point(5, -2));
    const ball = kick();
    assert.ok(ball.va * sign > 0 && ball.vz > 0 && ball.vb > 0);
  });
}
