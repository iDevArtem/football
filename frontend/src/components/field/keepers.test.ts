import assert from "node:assert/strict";
import { it } from "node:test";
import { stepField } from "./contacts.ts";
import { demoCalls } from "./demo.ts";
import { arrange, ballGroups } from "./movement.ts";
import { group, keeperSlots } from "./players.ts";
import { pitchBounds, startRetrieval } from "./shots.ts";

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
