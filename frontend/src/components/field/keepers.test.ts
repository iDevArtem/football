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

function shot(wide = false, speed = .42, offset = 0, masked = false) {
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
  const ball = point(axis + sign * size * 1.35, pitch.goal + offset * pitch.halfMouth);
  const feet = point(axis + sign * size * 3, pitch.goal);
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
  return { state, step, sign, size, busy };
}

for (const wide of [false, true]) {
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
