import assert from "node:assert/strict";
import { it } from "node:test";
import { stepField } from "./contacts.ts";
import { arrange, ballGroups, receive } from "./movement.ts";
import { pitchBounds, startRetrieval } from "./shots.ts";

const wide = pitchBounds(1394, 784, 125, 125);
const tall = pitchBounds(393, 786, 59, 118);

for (const p of [wide, tall]) for (const sign of [1, -1]) {
  it("builds an attack from the touchline and targets only the guarded goal " + [p.vertical, sign], () => {
    const layout = arrange([3], p.vertical ? 275 : 1144, p.vertical ? 534 : 502, false, p, [1]);
    layout[1].keeper.sign = sign;
    const teams = ballGroups([3]);
    const [team] = teams;
    const size = layout[0].size;
    const start = (sign > 0 ? p.high : p.low) - sign * size * 3;
    const flank = p.sideHigh - size * 1.3;
    const point = (a: number) => p.vertical ? { x: flank, y: a } : { x: a, y: flank };
    receive(team, 0, p, point(start + sign * size * .21), point(start));
    const busy = new Set<number>();
    let frame = stepField(layout, teams, 0, busy, size * .095);
    let shots = 0, last = 0;
    for (let t = 1; t <= 90 * 30; t++) {
      const previous = team.retrieval;
      frame = stepField(layout, teams, 1 / 30, busy, size * .095, frame);
      const state = team.retrieval;
      if (state?.shot === "goal" && state !== previous) {
        assert.equal(state.target.a, sign > 0 ? 0 : 1);
        assert.ok(Math.abs(state.target.a - state.ball.a) < .4);
        shots++;
        last = t;
      }
      if (state?.ball.inNet) assert.equal(state.ball.a < .5, sign > 0);
      assert.ok(t - last < 40 * 30, "stuck passing away from the goal");
    }
    assert.ok(shots >= 3);
  });
}

for (const sign of [1, -1]) {
  it("keeps the diagonal pass animation through follow-through " + sign, () => {
    const p = wide;
    const layout = arrange([2], 1144, 502, false, p, [1]);
    const { keeper, size } = layout[1];
    keeper.sign = sign;
    const teams = ballGroups([2]);
    const x = (sign > 0 ? p.frontLow : p.frontHigh) + sign * size * .24;
    const feet = { x: x + sign * size * 1.6, y: p.goal + size * 2.4 };
    const state = startRetrieval(p, "goal", feet, { x, y: p.goal });
    teams[0].retrieval = state;
    state.hands = { keeper: 1, elapsed: 0 };
    const busy = new Set<number>();
    let frame = stepField(layout, teams, 0, busy, 5);
    for (let t = 0; t < 75 && state.hands; t++) frame = stepField(layout, teams, 1 / 60, busy, 5, frame);
    assert.equal(frame.frames[0].kick, 1);
    assert.ok(state.ball.va * sign > 0 && state.ball.vb > 0);
    const contact = frame.poses[1];
    assert.ok(contact.frame >= 152 && contact.frame < 160);
    for (let t = 0; t < 10; t++) {
      frame = stepField(layout, teams, 1 / 60, busy, 5, frame);
      assert.ok(frame.poses[1].frame >= 152 && frame.poses[1].frame < 160);
      assert.equal(frame.poses[1].facing, contact.facing);
    }
  });
}
