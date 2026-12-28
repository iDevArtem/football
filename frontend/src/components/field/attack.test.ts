import assert from "node:assert/strict";
import { it } from "node:test";
import { firstContact, stepField } from "./contacts.ts";
import { arrange, ballGroups, receive } from "./movement.ts";
import { pitchBounds, relative } from "./shots.ts";

function attack(wide: boolean, offset = 0, partner = false, depth = 3.1, end?: number) {
  const pitch = wide ? pitchBounds(1060, 597, 95, 96) : pitchBounds(393, 786, 59, 118);
  const sizes = [partner ? 3 : 2];
  const layout = arrange(sizes, wide ? 869 : 275, wide ? 382 : 534, false, pitch, [1]);
  const { size, keeper } = layout[1];
  if (end) keeper.sign = end;
  const sign = keeper.sign;
  const line = sign > 0 ? pitch.frontLow : pitch.frontHigh;
  const [team] = ballGroups(sizes);
  const busy = new Set<number>();
  function point(depth: number, side: number) {
    const along = line + sign * size * depth, across = pitch.goal + size * side;
    return wide ? { x: along, y: across } : { x: across, y: along };
  }
  receive(team, 0, pitch, point(depth + .21, offset), point(depth, offset));
  if (partner) {
    const { a, b } = relative(pitch, point(1.35, -1.18));
    const spot = { x: a, y: b };
    team.runs[2] = { rebound: true, start: 0, travel: 1, duration: 1, hold: 5,
      origin: spot, destination: spot, facing: 0 };
  }
  let field = stepField(layout, [team], 0, busy, 4);
  function step() {
    field = stepField(layout, [team], 1 / 60, busy, 4, field);
    const ball = field.frames[0], goalie = field.poses[1];
    return { lift: ball.lift / size, net: ball.inNet, kick: ball.kick, frame: goalie.frame,
      side: ((wide ? ball.y : ball.x) - pitch.goal) / size,
      depth: sign * ((wide ? ball.x : ball.y) - line) / size,
      keeper: sign * ((wide ? goalie.x : goalie.y + size * .39) - line) / size };
  }
  return { team, step, busy };
}

it("clears the first player but can hit the next one as the chip descends", () => {
  const players = [{ x: 60, y: 0 }, { x: 170, y: 0 }];
  const start = { x: 0, y: 39, lift: 130 }, end = { x: 200, y: 39, lift: 30 };
  assert.equal(firstContact(start, end, players, players, 100, 5, -1, -1)?.index, 1);
  assert.equal(firstContact({ ...start, lift: 60 }, end, players, players, 100, 5, -1, -1)?.index, 0);
});

for (const wide of [false, true]) {
  for (const sign of [-1, 1]) it("tips a reachable chip away and lands " + [wide, sign], () => {
    const { step, team } = attack(wide, 0, false, 3.1, sign);
    team.finish = { attempt: 1, placement: -.24 * sign, power: .89 };
    let parried = false, landed = false;
    for (let i = 0; i < 105; i++) {
      const b = step();
      const jumping = b.frame >= 312 && b.frame < 336;
      if (!parried && team.retrieval?.deflected) {
        assert.ok(jumping && b.lift > .9 && !team.retrieval.hands);
        assert.ok(team.retrieval.ball.va * sign > 0 && team.retrieval.ball.vb * sign < 0);
        parried = true;
      }
      if (parried && !jumping) landed = true;
    }
    assert.ok(parried && landed);
  });

  it("turns after a missed jump and kicks a dropping chip off the line " + wide, () => {
    const { step, team } = attack(wide, 0, false, 2.73, 1);
    team.finish = { attempt: 2, placement: -.35, power: 1.21 };
    let jumped = false, sprinted = false, cleared = false;
    for (let i = 0; i < 135; i++) {
      const b = step();
      if (b.frame >= 312) jumped = true;
      if (jumped && b.frame < 36 && b.keeper < 1.2) sprinted = true;
      assert.ok(!b.net);
      if (team.retrieval?.deflected) {
        assert.ok(b.depth >= 0 && b.depth < .45 && b.lift < .5);
        assert.ok(!team.retrieval.hands && team.retrieval.ball.va > 0 && b.kick === 1);
        const next = step();
        assert.equal(team.retrieval.ball.rebounds, 1);
        assert.ok(next.depth > b.depth);
        cleared = true;
        break;
      }
    }
    assert.ok(jumped && sprinted && cleared);
  });

  it("calls off the square ball if the runner stops to chat before release " + wide, () => {
    const { step, busy, team } = attack(wide, .4, true);
    for (let i = 0; i < 28; i++) step();
    assert.equal(team.to, 2);
    busy.add(2);
    for (let i = 0; i < 75; i++) {
      const b = step();
      assert.ok(!(b.kick === 0 && team.to === 2 && !team.retrieval));
    }
  });

  it("squares to an open teammate for a first-time finish " + wide, () => {
    const { step, team } = attack(wide, .4, true);
    let pass = false, finish = false;
    for (let i = 0; i < 150; i++) {
      const b = step();
      if (b.kick === 0 && team.to === 2 && !team.retrieval) pass = true;
      if (team.retrieval) {
        finish = team.from === 2 && team.retrieval.shot === "goal" && b.side < -.8;
        break;
      }
    }
    assert.ok(pass && finish);
  });

  for (const side of [-1, 1]) {
    it("takes the ball around the exposed side and shoots " + [wide, side], () => {
      const { step, team } = attack(wide, side * .65);
      let wideTouch = false, past = false, shot = false;
      for (let i = 0; i < 210; i++) {
        const b = step();
        if (team.retrieval) {
          shot = team.retrieval.shot === "goal" && !team.retrieval.hands;
          break;
        }
        if (b.side * side > 1.35) wideTouch = true;
        if (wideTouch && b.depth < b.keeper) past = true;
      }
      assert.ok(wideTouch && past && shot);
    });
  }

  it("chips a committed central keeper and drops the ball into the goal " + wide, () => {
    const { step } = attack(wide);
    let cleared = false, scored = false;
    for (let i = 0; i < 150; i++) {
      const b = step();
      if (Math.abs(b.depth - b.keeper) < .1 && b.keeper > 1 && b.lift > 1) cleared = true;
      if (b.net) { scored = true; break; }
    }
    assert.ok(cleared);
    assert.ok(scored);
  });
}
