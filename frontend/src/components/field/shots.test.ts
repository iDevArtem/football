import assert from "node:assert/strict";
import { it } from "node:test";
import { stepField } from "./contacts.ts";
import { arrange, ballGroups, behindPlayer, receive, stepTeam } from "./movement.ts";
import { aim, moveBall, pitchBounds, releaseBall, retrieve, startRetrieval } from "./shots.ts";

const free = new Set<number>();
const fields = [
  { w: 275, h: 534, pitch: pitchBounds(393, 786, 59, 118) },
  { w: 869, h: 382, pitch: pitchBounds(1060, 597, 95, 96) },
  { w: 390, h: 146, pitch: pitchBounds(476, 268, 43, 60) },
];

function placeAt(home: ReturnType<typeof arrange>[number], depth: number, offset: number) {
  const pitch = home.pitch!;
  const along = pitch.low + depth * (pitch.high - pitch.low);
  const across = pitch.goal + offset * (pitch.sideHigh - pitch.sideLow);
  home.x = pitch.vertical ? across : along;
  home.y = (pitch.vertical ? along : across) - home.size * .39;
}

function shootingDrill(field: typeof fields[number], positions: number[][]) {
  const { w, h, pitch } = field;
  const layout = arrange([positions.length], w, h, false, pitch);
  layout.forEach((p, i) => {
    placeAt(p, positions[i][0], positions[i][1]);
    for (const leg of p.route.legs) leg.x = leg.y = leg.dx = leg.dy = 0;
  });
  const [team] = ballGroups([positions.length]);
  return { layout, team };
}

it("shoots from a clear close position on either end regardless of the preceding passes", () => {
  for (const field of fields) for (const depth of [.21, .79]) for (const passes of [0, 2, 7]) {
    const { layout, team } = shootingDrill(field, [[depth, 0], [.5, .28]]);
    team.passes = passes;
    for (let i = 0; i < 100 && !team.retrieval; i++) stepTeam(layout, team, 1 / 60, free, 4);
    assert.equal(team.retrieval?.shot, "goal");
    assert.equal(team.retrieval.target.a, depth < .5 ? 0 : 1);
  }
});

it("sends two free partners towards opposite posts before the strike without cutting across the shot", () => {
  for (const field of fields) for (const hz of [30, 60]) for (const far of [false, true]) {
    const { pitch } = field;
    const depth = (a: number) => far ? 1 - a : a;
    const { layout, team } = shootingDrill(field, [
      [depth(.28), 0], [depth(.32), -.24], [depth(.32), .24], [depth(.17), .35],
    ]);
    const busy = new Set([3]);
    let view = stepField(layout, [team], 0, busy, 4);
    const start = view.poses;
    const size = layout[0].size;
    const along = (i: number) => pitch.vertical ? view.poses[i].y : view.poses[i].x;
    const initial = start.map((_, i) => along(i));
    const gain = (i: number) => (along(i) - initial[i]) * (far ? 1 : -1);
    for (let n = 0; n < hz && !team.retrieval; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.ok(team.shooting && !team.retrieval);
    for (const i of [1, 2]) {
      assert.ok(gain(i) > size * .45, "begin running during the wind-up");
      assert.ok(view.poses[i].frame < 36);
    }
    const before = [0, gain(1), gain(2)];
    for (let n = 0; n < hz && !view.frames[0].inNet; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
      assert.equal(view.poses[3].x, start[3].x);
      assert.equal(view.poses[3].y, start[3].y);
      for (const i of [1, 2]) {
        const across = pitch.vertical ? view.poses[i].x : view.poses[i].y + size * .39;
        assert.ok((across - pitch.goal) * (i === 1 ? -1 : 1) > size * .3);
      }
    }
    assert.ok(view.frames[0].inNet);
    for (const i of [1, 2]) assert.ok(gain(i) > before[i] + size * .4);
  }
});

it("hands the live rebound to the partner who beat the shooter to that side", () => {
  for (const field of fields) for (const placement of [-1, 1, -1.4, 1.4]) {
    const { layout, team } = shootingDrill(field, [[.28, 0], [.32, -.24], [.32, .24]]);
    team.finish.placement = placement;
    let view = stepField(layout, [team], 0, free, 4);
    for (let n = 0; n < 180 && !team.retrieval?.ball.rebounds; n++) {
      assert.equal(team.from, 0);
      view = stepField(layout, [team], 1 / 60, free, 4, view);
    }
    assert.ok(team.retrieval?.ball.offBoardOrPost);
    assert.equal(team.from, placement < 0 ? 1 : 2);
  }
});

it("sends the closest free partner to the net while the rest spread out for the restart", () => {
  for (const field of fields) for (const far of [false, true]) for (const hz of [30, 60]) {
    const depth = (a: number) => far ? 1 - a : a;
    const { layout, team } = shootingDrill(field, [
      [depth(.30), 0], [depth(.15), -.14], [depth(.35), .23], [depth(.07), .12],
    ]);
    const busy = new Set([3]);
    const size = layout[0].size;
    let view = stepField(layout, [team], 0, busy, 4);
    for (let n = 0; n < 3 * hz && !view.frames[0].inNet; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
    }
    assert.ok(view.frames[0].inNet);
    const start = view.poses;
    assert.equal(team.from, 1);
    const distance = (i: number) => Math.hypot(start[i].x - view.poses[i].x, start[i].y - view.poses[i].y);
    let walking = false;
    for (let n = 0; n < 6 * hz && !team.retrieval?.collected; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
      assert.equal(team.from, 1);
      assert.equal(distance(3), 0);
      assert.ok(view.frames[0].inNet);
      const frame = view.poses[1].frame;
      if (frame >= 36 && frame < 72) walking = true;
    }
    assert.ok(walking && team.retrieval?.collected);
    for (const i of [0, 2]) assert.ok(distance(i) > size * .4, "move into space during pickup");
    for (let n = 0; n < 6 * hz && view.frames[0].kick < 0; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
    }
    assert.equal(view.frames[0].kick, 1);
    assert.ok(!team.retrieval && (team.to === 0 || team.to === 2));
    const receiver = team.to;
    for (let n = 0; n < 2 * hz && team.from === 1; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.equal(team.from, receiver);
  }
});

it("dribbles around a blocked goal exit while both partners open for the first pass", () => {
  const field = fields[0], { pitch } = field;
  for (const hz of [30, 60]) {
    const { layout, team } = shootingDrill(field, [[.085, 0], [.55, -.1], [.55, .1], [.17, 0]]);
    const busy = new Set([1, 2, 3]);
    const size = layout[0].size;
    const feet = { x: layout[0].x, y: layout[0].y + size * .39 };
    team.retrieval = startRetrieval(pitch, "goal", feet, { x: pitch.goal, y: pitch.low + 6 });
    team.shooting = true;
    let view = stepField(layout, [team], 0, busy, 4);
    for (let n = 0; n < 4 * hz && !team.restarting; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.ok(team.restarting);
    const start = view.frames[0], partners = view.poses;
    busy.delete(1);
    busy.delete(2);
    let carried = false;
    for (let n = 0; n < 6 * hz && view.frames[0].kick < 0; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
      const ball = view.frames[0];
      assert.ok(!team.retrieval && !ball.inNet);
      assert.ok(ball.y > pitch.frontLow + size * .5);
      assert.ok(Math.hypot(ball.x - partners[3].x, ball.y - partners[3].y - size * .39) > size * .5);
      if (team.carry && Math.abs(ball.x - start.x) > size * .35) {
        carried = true;
        for (const i of [1, 2]) {
          assert.ok(Math.hypot(view.poses[i].x - partners[i].x, view.poses[i].y - partners[i].y) > size * .12);
        }
      }
    }
    assert.ok(carried, "sidestep the marker instead of waiting by the goal");
    assert.equal(view.frames[0].kick, 0);
    const receiver = team.to;
    assert.ok(receiver === 1 || receiver === 2);
    for (let n = 0; n < 2 * hz && team.from === 0; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.equal(team.from, receiver);
    assert.equal(team.restarting, false);
  }
});

it("shoots when a dribble brings the ball into range and switches to a pass if the lane closes", () => {
  const field = fields[0];
  for (const blocked of [false, true]) {
    const { layout, team } = shootingDrill(field, [[.39, 0], [.6, .22], [.17, .32]]);
    const ball = { x: layout[0].x, y: layout[0].y + layout[0].size * .39 };
    receive(team, 0, field.pitch, { x: ball.x, y: ball.y + 8 }, ball);
    const busy = new Set([1, 2]);
    let frame = stepTeam(layout, team, 0, busy, 4);
    for (let n = 0; n < 180 && !team.shooting; n++) frame = stepTeam(layout, team, 1 / 60, busy, 4);
    assert.ok(team.shooting && !team.carry);
    assert.ok(frame.y < ball.y - layout[0].size * .45);
    busy.delete(1);
    if (blocked) placeAt(layout[2], .17, 0);
    for (let n = 0; n < 180 && frame.kick < 0; n++) frame = stepTeam(layout, team, 1 / 60, busy, 4);
    assert.equal(frame.kick, 0);
    if (blocked) {
      assert.equal(team.to, 1);
      assert.equal(team.retrieval, undefined);
    } else {
      assert.equal(team.retrieval?.shot, "goal");
      assert.equal(team.retrieval.target.a, 0);
    }
  }
});

it("finishes a sideways dribble after a goal even when a passing option reopens", () => {
  for (const field of fields) for (const far of [false, true]) for (const hz of [30, 60]) {
    const { pitch } = field;
    const { layout, team } = shootingDrill(field, [[.08, 0], [.5, -.23], [.17, 0]]);
    const { vertical, goal, halfMouth, frontLow, frontHigh, low, high } = pitch;
    const size = layout[0].size, sign = far ? -1 : 1;
    const side = goal + halfMouth * (vertical ? .67 : -.67);
    const at = (depth: number) => vertical ? { x: side, y: depth } : { x: depth, y: side };
    const front = far ? frontHigh : frontLow;
    const feet = at(front + sign * size * .87);
    const marker = at(front + sign * size * 1.95);
    Object.assign(layout[0], { x: feet.x, y: feet.y - size * .39 });
    Object.assign(layout[2], { x: marker.x, y: marker.y - size * .39 });
    // The marker forces a lateral touch across the mouth of the goal.
    const busy = new Set([1, 2]);
    team.retrieval = startRetrieval(pitch, "goal", feet, at((far ? high : low) + sign * 5));
    team.retrieval.ball.vb = 0;
    team.finish.placement = vertical ? -.6 : .6;
    team.shooting = true;
    let view = stepField(layout, [team], 0, busy, 4);
    for (let n = 0; n < 4 * hz && !team.carry; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.ok(team.restarting && team.carry);
    busy.delete(1);
    for (let n = 0; n < 2 * hz && team.carry; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
      assert.equal(view.frames[0].kick, -1);
    }
    const plant = view.frames[0];
    assert.ok(Math.abs((vertical ? plant.x : plant.y) - side) > size * .45);
    for (let n = 0; n < 3 * hz && view.frames[0].kick < 0; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
    }
    assert.equal(view.frames[0].kick, 0);
    assert.equal(team.retrieval?.shot, "goal");
    assert.equal(team.retrieval.target.a, far ? 1 : 0);
    assert.equal(team.restarting, false);
  }
});

it("keeps carrying the post-goal restart infield until a busy teammate is free", () => {
  for (const field of fields) for (const far of [false, true]) {
    const { pitch } = field;
    const { layout, team } = shootingDrill(field, [[far ? .79 : .21, 0], [.5, .22]]);
    const busy = new Set([1]);
    let view = stepField(layout, [team], 0, busy, 4);
    for (let n = 0; n < 300 && !team.restarting; n++) view = stepField(layout, [team], 1 / 30, busy, 4, view);
    assert.ok(team.restarting);
    const along = () => pitch.vertical ? view.frames[0].y : view.frames[0].x;
    const start = along(), waiting = view.poses[1];
    for (let n = 0; n < 75; n++) {
      const prev = view.frames[0];
      view = stepField(layout, [team], 1 / 30, busy, 4, view);
      const ball = view.frames[0];
      assert.equal(ball.kick, -1);
      assert.equal(view.poses[1].x, waiting.x);
      assert.equal(view.poses[1].y, waiting.y);
      assert.ok(Math.hypot(ball.x - prev.x, ball.y - prev.y) < layout[0].size * .06);
    }
    assert.ok((along() - start) * (far ? -1 : 1) > layout[0].size);
    busy.clear();
    for (let n = 0; n < 150 && team.from === 0; n++) view = stepField(layout, [team], 1 / 30, busy, 4, view);
    assert.equal(team.from, 1);
    assert.equal(team.restarting, false);
  }
});

it("hands off a net pickup if the collector becomes busy and keeps the ball in the net until someone arrives", () => {
  const { layout, team } = shootingDrill(fields[0], [[.30, 0], [.15, -.14], [.35, .23]]);
  const busy = new Set<number>();
  let view = stepField(layout, [team], 0, busy, 4);
  for (let n = 0; n < 180 && !view.frames[0].inNet; n++) view = stepField(layout, [team], 1 / 60, busy, 4, view);
  for (let n = 0; n < 12; n++) view = stepField(layout, [team], 1 / 60, busy, 4, view);
  assert.equal(team.from, 1);
  const ball = view.frames[0], stopped = view.poses[1];
  assert.ok(ball.inNet);
  for (const i of [0, 1, 2]) busy.add(i);
  for (let n = 0; n < 30; n++) view = stepField(layout, [team], 1 / 60, busy, 4, view);
  busy.delete(0);
  view = stepField(layout, [team], 1 / 60, busy, 4, view);
  busy.delete(2);
  for (let n = 0; n < 420 && !team.retrieval?.collected; n++) {
    assert.equal(team.from, 0);
    assert.equal(view.poses[1].x, stopped.x);
    assert.equal(view.poses[1].y, stopped.y);
    assert.equal(view.frames[0].x, ball.x);
    assert.equal(view.frames[0].y, ball.y);
    view = stepField(layout, [team], 1 / 60, busy, 4, view);
  }
  assert.ok(team.retrieval?.collected);
});

it("varies placement and pace from the same spot, with occasional misses and post rebounds", () => {
  for (const field of fields) for (const hz of [30, 60]) {
    const { pitch } = field;
    const { layout, team } = shootingDrill(field, [[.24, 0], [.55, .2]]);
    const feet = layout.map(p => ({ x: p.x, y: p.y + p.size * .39 }));
    const width = pitch.sideHigh - pitch.sideLow, length = pitch.high - pitch.low;
    const speeds: number[] = [];
    const corners = new Set<number>();
    let goals = 0, wide = 0, posts = 0;
    for (let n = 0; n < 32; n++) {
      // Feed the same shooter a fresh ball after every attempt.
      for (const i of [1, 0]) receive(team, i, pitch, feet[i], feet[i]);
      for (let k = 0; k < 2 * hz && !team.retrieval; k++) stepTeam(layout, team, 1 / hz, free, 4);
      assert.equal(team.retrieval?.shot, "goal");
      const { ball, target } = team.retrieval;
      const offset = pitch.sideLow + target.b * width - pitch.goal;
      speeds.push(Math.hypot(ball.va * length, ball.vb * width));
      const initial = ball.vb;
      for (let k = 0; k < 2 * hz && !ball.rebounds && !ball.inNet; k++) moveBall(pitch, ball, 1 / hz, 4);
      if (ball.inNet) {
        goals++;
        if (Math.abs(offset) > pitch.halfMouth * .45) corners.add(Math.sign(offset));
      } else if (ball.rebounds) {
        if (Math.abs(offset) > pitch.halfMouth + 6) wide++;
        else if (Math.abs(ball.vb - initial) * width > 20) posts++;
      }
    }
    assert.deepEqual(corners, new Set([-1, 1]));
    assert.ok(Math.max(...speeds) > Math.min(...speeds) * 1.2);
    assert.ok(goals > 16 && wide > 0 && posts > 0);
  }
});

it("passes from halfway or a tight angle and lets the receiver finish instead of returning the ball", () => {
  for (const field of fields) for (const passes of [3, 7]) for (const start of [[.49, 0], [.035, .22]]) {
    const { layout, team } = shootingDrill(field, [start, [.23, .12]]);
    team.passes = passes;
    for (let i = 0; i < 100; i++) stepTeam(layout, team, 1 / 60, free, 4);
    assert.equal(team.retrieval, undefined);
    assert.equal(team.to, 1);
    for (let i = 0; i < 180 && !team.retrieval; i++) stepTeam(layout, team, 1 / 60, free, 4);
    assert.equal(team.from, 1);
    assert.equal(team.retrieval?.shot, "goal");
  }
});

it("accounts for a different group in the shooting lane and skips busy finishers", () => {
  const { w, h, pitch } = fields[0];
  const layout = arrange([4, 1], w, h, false, pitch);
  const teams = ballGroups([4, 1]);
  const positions = [[.30, 0], [.48, -.28], [.18, .16], [.12, -.12], [.12, 0]];
  layout.forEach((p, i) => {
    placeAt(p, positions[i][0], positions[i][1]);
    for (const leg of p.route.legs) leg.x = leg.y = leg.dx = leg.dy = 0;
  });
  const busy = new Set([3, 4]);
  let view = stepField(layout, teams, 0, busy, 4);
  for (let i = 0; i < 60 && view.frames[0].kick < 0; i++) {
    view = stepField(layout, teams, 1 / 30, busy, 4, view);
  }
  assert.equal(view.frames[0].kick, 0);
  assert.equal(teams[0].retrieval, undefined);
  assert.equal(teams[0].to, 2);
});

it("takes a controlled touch to the free side of a block before shooting", () => {
  for (const field of fields) for (const side of [-1, 1]) for (const hz of [30, 60]) {
    const { pitch } = field;
    const { layout, team } = shootingDrill(field, [[.24, 0], [.55, .2], [.165, 0], [.24, 0]]);
    const size = layout[0].size;
    placeAt(layout[3], .24, -side * size / (pitch.sideHigh - pitch.sideLow));
    team.finish.placement = 0;
    const busy = new Set([2, 3]);
    let view = stepField(layout, [team], 0, busy, 4);
    const across = () => pitch.vertical ? view.frames[0].x : view.frames[0].y;
    const initial = across();
    let dribbled = false;
    for (let n = 0; n < 5 * hz && !team.retrieval; n++) {
      const previous = across();
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
      if (team.retrieval) break;
      assert.equal(view.frames[0].kick, -1);
      assert.ok(Math.abs(across() - previous) < size * 2.5 / hz);
      if ((across() - initial) * side > size * .45) dribbled = true;
    }
    assert.ok(dribbled);
    assert.equal(team.from, 0);
    assert.equal(team.retrieval?.shot, "goal");
    for (let n = 0; n < hz && !view.frames[0].inNet; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.ok(view.frames[0].inNet);
  }
});

it("opens a pass and starts a separate rebound run during the shooting sidestep", () => {
  for (const field of fields) for (const hz of [30, 60]) {
    const { pitch } = field;
    const { layout, team } = shootingDrill(field, [[.24, 0], [.32, .25], [.51, -.16], [.165, 0]]);
    const size = layout[0].size;
    const busy = new Set([3]);
    team.finish.placement = 0;
    let view = stepField(layout, [team], 0, busy, 4);
    const start = view.poses;
    for (let n = 0; n < hz * .4; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.ok(team.carry && team.sidestep === "moving");
    const along = (p: { x: number; y: number }) => pitch.vertical ? p.y : p.x;
    assert.ok(along(start[1]) - along(view.poses[1]) > size * .4, "run towards the goal before the plant");
    assert.ok(Math.hypot(view.poses[2].x - start[2].x, view.poses[2].y - start[2].y) > size * .2);
    assert.equal(view.poses[3].x, start[3].x);
    assert.equal(view.poses[3].y, start[3].y);
    const outlet = team.runs[2];
    assert.ok(outlet && !outlet.rebound);
    assert.ok(team.runs[1]?.rebound);
    for (let n = 0; n < 4 * hz && !team.retrieval; n++) {
      view = stepField(layout, [team], 1 / hz, busy, 4, view);
      assert.equal(team.runs[2], outlet, "keep the passing option through the swing");
    }
    assert.equal(team.retrieval?.shot, "goal");
    for (let n = 0; n < hz && !view.frames[0].inNet; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
    assert.ok(view.frames[0].inNet);
  }
});

it("uses the open outlet if the new shot is blocked and the rebound runner stops to chat", () => {
  const field = fields[0];
  const { layout, team } = shootingDrill(field, [[.24, 0], [.32, .25], [.51, -.16], [.165, 0]]);
  const busy = new Set([3]);
  team.finish.placement = 0;
  let frame = stepTeam(layout, team, 0, busy, 4);
  assert.ok(team.carry && team.runs[1]?.rebound);
  for (let n = 0; n < 120 && team.carry; n++) frame = stepTeam(layout, team, 1 / 60, busy, 4);
  const stopped = frame.poses[1];
  busy.add(1);
  layout[3].x = field.pitch.goal + (frame.x - field.pitch.goal) * .165 / .24;
  for (let n = 0; n < 180 && frame.kick < 0; n++) {
    frame = stepTeam(layout, team, 1 / 60, busy, 4);
    assert.ok(Math.hypot(frame.poses[1].x - stopped.x, frame.poses[1].y - stopped.y) < .01);
  }
  assert.equal(frame.kick, 0);
  assert.equal(team.to, 2);
  assert.equal(team.retrieval, undefined);
  for (let n = 0; n < 120 && team.from === 0; n++) frame = stepTeam(layout, team, 1 / 60, busy, 4);
  assert.equal(team.from, 2);
});

it("cancels the swing for a late block and passes after a second block instead of shuffling back", () => {
  const field = fields[0], { pitch } = field;
  for (const reblocked of [false, true]) {
    const { layout, team } = shootingDrill(field, [[.24, 0], [.55, .2], [.165, .32]]);
    team.finish.placement = 0;
    const busy = new Set([2]);
    let frame = stepTeam(layout, team, 0, busy, 4);
    for (let n = 0; n < 65; n++) frame = stepTeam(layout, team, 1 / 60, busy, 4);
    assert.ok(team.shooting && !team.carry);
    const start = frame.x;
    placeAt(layout[2], .165, 0);
    for (let n = 0; n < 120; n++) {
      frame = stepTeam(layout, team, 1 / 60, busy, 4);
      assert.equal(frame.kick, -1);
      if (!team.carry) break;
    }
    assert.ok(Math.abs(frame.x - start) > layout[0].size * .45);
    const planted = frame.x;
    if (reblocked) layout[2].x = pitch.goal + (planted - pitch.goal) * .165 / .24;
    for (let n = 0; n < 180 && frame.kick < 0; n++) {
      frame = stepTeam(layout, team, 1 / 60, busy, 4);
      if (frame.kick < 0) assert.ok(Math.abs(frame.x - planted) < .01);
    }
    assert.equal(frame.kick, 0);
    if (reblocked) {
      assert.equal(team.retrieval, undefined);
      assert.equal(team.to, 1);
    } else {
      assert.equal(team.retrieval?.shot, "goal");
    }
  }
});

it("switches a blocked shot to the teammate with a clear finish, even during the wind-up", () => {
  for (const field of fields) for (const late of [false, true]) {
    const { layout, team } = shootingDrill(field, [[.29, 0], [.48, -.28], [.16, .17], [.12, 0]]);
    const busy = new Set([3]);
    const marker = layout[3];
    const position = { x: marker.x, y: marker.y };
    if (late) {
      if (field.pitch.vertical) marker.x += 90;
      else marker.y += 90;
    }
    // The last partner is a repeat option, but has the best shooting lane.
    team.lastTarget[0] = 2;
    for (let n = 0; n < 180; n++) {
      if (late && n === 65) {
        assert.ok(team.shooting);
        Object.assign(marker, position);
      }
      const frame = stepTeam(layout, team, 1 / 60, busy, 4);
      assert.equal(team.retrieval, undefined);
      if (frame.kick === 0) {
        assert.equal(team.to, 2);
        const dx = layout[2].x - layout[0].x, dy = layout[2].y - layout[0].y;
        assert.ok((dx * Math.cos(team.heading!) + dy * Math.sin(team.heading!)) / Math.hypot(dx, dy) > .999,
          "finish turning to face the new receiver before kicking");
        break;
      }
    }
    assert.ok(team.elapsed > team.turn - 1.15);
    assert.equal(team.to, 2);
  }
});

it("draws the ball behind the legs when walking away and in front on the return", () => {
  const layout = arrange([1], 275, 534);
  const [team] = ballGroups([1]);
  const directions = new Set<string>();
  for (let i = 0; i < 1800; i++) {
    const ball = stepTeam(layout, team, 1 / 60, free);
    const { frame } = ball.poses[0];
    if (frame >= 48 && frame < 72) {
      assert.equal(behindPlayer(layout, 0, ball), frame >= 60);
      directions.add(frame >= 60 ? "up" : "down");
    }
  }
  assert.deepEqual(directions, new Set(["up", "down"]));
});

it("uses one small scale for every team, including the isolated author and close-up", () => {
  for (const { w, h, pitch } of fields) {
    const demo = arrange([3, 2, 1, 4], w, h, false, pitch);
    assert.equal(new Set(demo.map(p => p.size)).size, 1);
    assert.ok(demo[0].size <= Math.min(w * .16, 64));
    assert.ok(arrange([1], w, h)[0].size <= Math.min(w * .16, 64));
    for (const count of [1, 2, 3, 5]) {
      const group = arrange([count], w, h, true);
      assert.equal(new Set(group.map(p => p.size)).size, 1);
      assert.ok(group[0].size <= Math.min(w * .19, 96));
    }
  }
});

it("banks off both side boards at the ball radius and comes to rest under friction", () => {
  for (const { pitch } of fields) {
    const { sideLow, sideHigh, vertical, low, high } = pitch;
    for (const sign of [-1, 1]) {
      const middle = (sideLow + sideHigh) / 2;
      const base = (low + high) / 2;
      const start = vertical ? { x: middle, y: base } : { x: base, y: middle };
      const target = vertical ? { x: middle + sign * 100, y: base } : { x: base, y: middle + sign * 100 };
      const ball = releaseBall(pitch, "bank", start, target);
      let hit = false;
      for (let n = 0; n < 500; n++) {
        const before = ball.vb;
        const point = moveBall(pitch, ball, 1 / 120, 6);
        const across = vertical ? point.x : point.y;
        assert.ok(across >= sideLow + 6 - .001 && across <= sideHigh - 6 + .001);
        assert.ok(Math.abs(ball.vb) <= Math.abs(before));
        if (before * ball.vb < 0) {
          hit = true;
          assert.ok(Math.abs(across - (sign > 0 ? sideHigh - 6 : sideLow + 6)) < .001);
          assert.ok(Math.abs(ball.vb) < Math.abs(before) * .6);
        }
      }
      assert.ok(hit);
      assert.equal(ball.vb, 0);
    }
  }
});

it("chooses the goal from the ball even if the support foot is across halfway", () => {
  for (const { pitch } of fields) {
    const { vertical, low, high, goal } = pitch;
    const point = (d: number) => vertical ? { x: goal, y: (low + high) / 2 + d }
      : { x: (low + high) / 2 + d, y: goal };
    for (const d of [-2, 2]) {
      const state = startRetrieval(pitch, "goal", point(-d), point(d));
      assert.equal(Math.sign(state.ball.va), Math.sign(d));
      assert.equal(state.target.a, d < 0 ? 0 : 1);
    }
  }
});

it("walks around a stationary ball before reversing up or down and respects interruptions", () => {
  const { pitch, w, h } = fields[0];
  const layout = arrange([1], w, h, false, pitch);
  const [{ size, route }] = layout;
  const directions = new Set<number>();
  for (const leg of route.legs.filter(l => l.shot === "goal")) {
    const [team] = ballGroups([1]);
    team.clocks[0] = leg.start;
    const start = stepTeam(layout, team, 0, free, size * .095);
    const goal = aim(pitch, "goal", start);
    const sign = Math.sign(goal.y - start.y);
    team.heading = -sign * Math.PI / 2;
    let steps = 0;
    let previous = stepTeam(layout, team, 0, free, size * .095);
    for (let n = 0; n < 180; n++) {
      const frame = stepTeam(layout, team, 1 / 60, free, size * .095);
      const player = frame.poses[0];
      const footY = player.y + size * .39;
      assert.ok(Math.hypot(player.x - previous.poses[0].x, player.y - previous.poses[0].y) < size * .02);
      if (frame.kick === 0) {
        assert.ok(steps > 30);
        assert.ok((start.y - footY) * sign > size * .12);
        assert.equal(player.frame, sign < 0 ? 137 : 169);
        assert.equal(Math.sign(team.retrieval.ball.va), sign);
        directions.add(sign);
        break;
      }
      assert.deepEqual([frame.x, frame.y], [start.x, start.y]);
      assert.ok(Math.hypot(frame.x - player.x, frame.y - footY) > size * .2);
      if (player.pivot && ++steps === 10) {
        const paused = stepTeam(layout, team, .5, new Set([0]), size * .095);
        assert.deepEqual([paused.x, paused.y, paused.poses[0].x, paused.poses[0].y],
          [frame.x, frame.y, player.x, player.y]);
      }
      previous = frame;
    }
  }
  assert.deepEqual(directions, new Set([1, -1]));
});

it("launches passes and shots in front of the planted foot at both refresh rates", () => {
  for (const { pitch, w, h } of fields) for (const hz of [30, 60]) {
    const layout = arrange([3], w, h, false, pitch);
    // Start out wide to exercise a bank, then play into scoring range.
    placeAt(layout[0], .55, .36);
    const [team] = ballGroups([3]);
    const size = layout[0].size;
    let last = stepTeam(layout, team, 0, free);
    const kinds = new Set<string>();
    for (let n = 0; n < hz * 55; n++) {
      const ball = stepTeam(layout, team, 1 / hz, free, size * .095);
      if (ball.kick >= 0 && last.kick < 0) {
        const p = ball.poses[ball.kick];
        const dx = ball.x - last.x;
        const dy = ball.y - last.y;
        const distance = Math.hypot(dx, dy);
        if (distance > .001) {
          const forward = (last.x - p.x) * dx + (last.y - p.y - size * .39) * dy;
          assert.ok(forward > size * .1 * distance);
          kinds.add(team.retrieval?.shot ?? "pass");
        }
      }
      last = ball;
    }
    assert.deepEqual(kinds, new Set(["pass", "bank", "goal"]));
  }
});

it("finishes a post or board rebound at first contact and traps it if the lane closes", () => {
  for (const field of fields) for (const hz of [30, 60]) for (const post of [true, false]) {
    const { pitch } = field;
    const length = pitch.high - pitch.low, width = pitch.sideHigh - pitch.sideLow;
    const offset = post ? pitch.halfMouth / width : .18;
    for (const blocked of [false, true]) {
      const { layout, team } = shootingDrill(field, [[.56, -.2], [.21, offset], [.09, blocked ? .03 : -.3]]);
      const busy = new Set([2]);
      const feet = layout.map(p => ({ x: p.x, y: p.y + p.size * .39 }));
      const start = pitch.vertical ? { x: feet[1].x, y: pitch.low + 12 } : { x: pitch.low + 12, y: feet[1].y };
      const shot = startRetrieval(pitch, "goal", feet[0], start);
      Object.assign(shot.ball, { va: -680 / length, vb: 0, vz: 0 });
      shot.elapsed = .5;
      team.retrieval = shot;
      team.shooting = true;
      let view = stepField(layout, [team], 0, busy, 4);
      for (let n = 0; n < hz && team.retrieval === shot; n++) {
        view = stepField(layout, [team], 1 / hz, busy, 4, view);
      }
      assert.equal(shot.ball.rebounds, 1);
      assert.equal(team.from, 1);
      if (blocked) {
        assert.equal(view.frames[0].kick, -1);
        assert.ok(team.reception && !team.retrieval);
        for (let n = 0; n < 4 * hz && team.from === 1; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
        assert.equal(team.from, 0);
      } else {
        assert.equal(view.frames[0].kick, 1);
        assert.equal(team.reception, undefined);
        assert.equal(team.retrieval?.shot, "goal");
        assert.equal(team.retrieval.target.a, 0);
        assert.ok(team.retrieval.ball.va < 0);
        assert.equal(team.retrieval.ball.rebounds, 0);
        const foot = view.poses[1], ball = view.frames[0];
        assert.ok(Math.hypot(foot.x - ball.x, foot.y + layout[1].size * .39 - ball.y) < layout[1].size * .55);
        for (let n = 0; n < hz && !view.frames[0].inNet; n++) view = stepField(layout, [team], 1 / hz, busy, 4, view);
        assert.ok(view.frames[0].inNet);
      }
    }
  }
});

it("controls a side board rebound that would require shooting through the planted foot", () => {
  const field = fields[0], { pitch } = field;
  const { layout, team } = shootingDrill(field, [[.55, -.25], [.2, .2]]);
  const feet = layout.map(p => ({ x: p.x, y: p.y + p.size * .39 }));
  const start = { x: pitch.sideHigh - 10, y: feet[1].y };
  const shot = startRetrieval(pitch, "bank", feet[0], start);
  Object.assign(shot.ball, { va: 0, vb: 680 / (pitch.sideHigh - pitch.sideLow), vz: 0 });
  shot.elapsed = .6;
  team.retrieval = shot;
  team.shooting = true;
  let view = stepField(layout, [team], 0, free, 4);
  for (let n = 0; n < 60 && team.retrieval === shot; n++) view = stepField(layout, [team], 1 / 60, free, 4, view);
  assert.equal(shot.ball.rebounds, 1);
  assert.equal(team.from, 1);
  assert.ok(view.frames[0].x > view.poses[1].x);
  assert.equal(view.frames[0].kick, -1);
  assert.ok(team.reception && !team.retrieval);
});

it("lets the arriving player finish a rebound that loses speed before the boot reaches it", () => {
  const field = fields[0], { pitch } = field;
  for (const solo of [false, true]) {
    const positions = solo ? [[.26, .18]] : [[.55, -.3], [.26, .18]];
    const { layout, team } = shootingDrill(field, positions);
    const feet = { x: layout[0].x, y: layout[0].y + layout[0].size * .39 };
    const start = { x: layout.at(-1)!.x, y: pitch.low + 10 };
    const state = startRetrieval(pitch, "bank", feet, start, solo ? 1 : undefined);
    Object.assign(state.ball, { va: -370 / (pitch.high - pitch.low), vb: 0, vz: 0 });
    state.elapsed = .6;
    team.retrieval = state;
    team.shooting = true;
    let view = stepField(layout, [team], 0, free, 4);
    for (let n = 0; n < 180 && !state.collected; n++) view = stepField(layout, [team], 1 / 60, free, 4, view);
    assert.ok(state.collected);
    assert.equal(view.frames[0].kick, solo ? 0 : 1);
    assert.equal(team.retrieval?.shot, "goal");
    assert.equal(team.retrieval.nextLeg, state.nextLeg);
    assert.equal(team.reception, undefined);
  }
});

it("deflects off either round post, losing speed and turning with the side of impact", () => {
  for (const { pitch } of fields) for (const far of [false, true]) for (const side of [-1, 1]) {
    const { vertical, low, high, sideLow, sideHigh, goal, halfMouth } = pitch;
    const line = far ? high : low;
    const sign = far ? 1 : -1;
    const post = goal + side * halfMouth;
    for (const offset of [-3, 0, 3]) for (const hz of [30, 60]) {
      const point = (along: number) => vertical ? { x: post + offset, y: along } : { x: along, y: post + offset };
      const ball = releaseBall(pitch, "goal", point(line - sign * 80), point(line));
      const speed = Math.abs(ball.va) * (high - low);
      for (let n = 0; n < hz && !ball.rebounds; n++) moveBall(pitch, ball, 1 / hz, 6);
      assert.equal(ball.rebounds, 1);
      assert.ok(!ball.inNet && sign * ball.va < 0);
      assert.ok(Math.hypot(ball.va * (high - low), ball.vb * (sideHigh - sideLow)) < speed);
      if (offset) assert.ok(ball.vb * offset > 0);
      else assert.ok(Math.abs(ball.vb) < 1e-8);
      moveBall(pitch, ball, .04, 6);
      assert.equal(ball.rebounds, 1);
    }
  }
});

it("can glance inside a post and cross the goal line without hitting an invisible board", () => {
  const { pitch } = fields[0];
  const x = pitch.goal + pitch.halfMouth - 5.9;
  const ball = releaseBall(pitch, "goal", { x, y: pitch.low + 8 }, { x, y: pitch.low });
  ball.va = -80 / (pitch.high - pitch.low);
  moveBall(pitch, ball, .45, 6);
  assert.equal(ball.rebounds, 1);
  assert.ok(ball.inNet);
  assert.ok(pitch.sideLow + ball.b * (pitch.sideHigh - pitch.sideLow) < x);
});

it("absorbs a goal in either net, but reflects an off-target shot", () => {
  for (const { pitch } of fields) {
    const { vertical, low, high, netLow, netHigh, goal, halfMouth } = pitch;
    for (const far of [false, true]) {
      const along = low + (high - low) * (far ? .75 : .25);
      const foot = vertical ? { x: goal + 40, y: along } : { x: along, y: goal + 40 };
      const target = aim(pitch, "goal", foot);
      assert.equal(vertical ? target.y : target.x, far ? high : low);
      const ball = releaseBall(pitch, "goal", foot, target);
      let previous = foot;
      for (let n = 0; n < 240; n++) {
        const point = moveBall(pitch, ball, 1 / 120, 7);
        assert.ok(Math.hypot(point.x - previous.x, point.y - previous.y) < (high - low) * .012);
        if (point.inNet) {
          const depth = vertical ? point.y : point.x;
          assert.ok(far ? depth > high && depth <= netHigh : depth < low && depth >= netLow);
          assert.ok(Math.abs((vertical ? point.x : point.y) - goal) + 7 < halfMouth);
        }
        previous = point;
      }
      assert.ok(ball.inNet);
      assert.deepEqual(moveBall(pitch, ball, 10, 7), previous);
      const miss = releaseBall(pitch, "goal", foot, vertical
        ? { x: goal + halfMouth + 10, y: target.y } : { x: target.x, y: goal + halfMouth + 10 });
      for (let n = 0; n < 120 && (far ? miss.va > 0 : miss.va < 0); n++) {
        moveBall(pitch, miss, 1 / 120, 7);
      }
      assert.ok(!miss.inNet && (far ? miss.va < 0 : miss.va > 0));
    }
  }
});

it("keeps the ball at ground level and the player's boots on the turf at all four goals", () => {
  for (const { pitch, w, h } of fields) {
    const { vertical, low, high, goal, frontLow, frontHigh } = pitch;
    const [{ size }] = arrange([1], w, h, false, pitch);
    const radius = Math.max(4, size * .095);
    for (const far of [false, true]) {
      const along = low + (high - low) * (far ? .75 : .25);
      const home = vertical ? { x: goal, y: along } : { x: along, y: goal };
      const state = startRetrieval(pitch, "goal", home, home);
      let lastDepth = Infinity, touched = false, pulled = false;
      for (let i = 0; i < 1200; i++) {
        const { ball, feet, done } = retrieve(pitch, state, home, size, radius, 1 / 60, false);
        const boot = vertical ? feet.y : feet.x;
        const depth = far ? (vertical ? ball.y : ball.x) - high : low - (vertical ? ball.y : ball.x);
        assert.ok(boot > frontLow && boot < frontHigh);
        assert.ok(depth <= radius * 1.25 + .001);
        if (state.collected && state.pause) {
          assert.ok(depth <= lastDepth + .001 && lastDepth - depth < radius);
          if (ball.inNet) touched = true;
          if (touched && !ball.inNet) pulled = true;
        }
        lastDepth = depth;
        if (done) break;
      }
      assert.ok(touched && pulled);
    }
  }
});

it("runs after a loose ball, walks to the goal and retrieves it before resuming play", () => {
  for (const { pitch, w, h } of fields) {
    for (const count of [1, 3]) {
      const layout = arrange([count], w, h, false, pitch);
      if (count > 1) placeAt(layout[0], .55, .36);
      const [team] = ballGroups([count]);
      const busy = new Set<number>();
      let last = stepTeam(layout, team, 0, busy, 6);
      let walked = false, ran = false, pickedUp = false, resumed = false, held = 0;
      let resting: { x: number; y: number } | undefined;
      for (let i = 1; i <= 80 * 60; i++) {
        const ball = stepTeam(layout, team, 1 / 60, busy, 6);
        const player = ball.poses[team.from];
        const state = team.retrieval;
        assert.ok(Math.hypot(ball.x - last.x, ball.y - last.y) < .05 * Math.max(w, h));
        if (busy.size) {
          assert.equal(player.x, last.poses[team.from].x);
          assert.equal(player.y, last.poses[team.from].y);
          if (++held === 60) busy.clear();
        }
        if (state && !state.collected) {
          if (state.shot === "bank" && player.frame < 36) ran = true;
          if (ball.inNet && !state.ball.va) {
            if (!held) busy.add(team.from);
            if (!resting) resting = { x: ball.x, y: ball.y };
            assert.deepEqual({ x: ball.x, y: ball.y }, resting);
            if (player.frame >= 36 && player.frame < 72) walked = true;
          }
        } else if (state?.collected && ball.inNet) {
          const size = layout[team.from].size;
          const feet = player.y + size * .39;
          const along = pitch.vertical ? feet : player.x;
          assert.ok(along > pitch.frontLow && along < pitch.frontHigh);
          assert.ok(Math.hypot(ball.x - player.x, ball.y - feet) <= size * .65);
          pickedUp = true;
        }
        if (pickedUp && !state) resumed = true;
        if (ran && resumed) break;
        last = ball;
      }
      assert.deepEqual({ walked, ran, pickedUp, resumed, held },
        { walked: true, ran: true, pickedUp: true, resumed: true, held: 60 });
    }
  }
});

it("keeps other groups passing while someone collects a shot on the shared pitch", () => {
  const sizes = [3, 2, 1, 4];
  const layout = arrange(sizes, 275, 534, false, fields[0].pitch);
  const teams = ballGroups(sizes);
  const shooters = new Set<number>();
  let passes = 0;
  for (let i = 0; i < 60 * 65; i++) {
    for (const team of teams) {
      const clear = !teams.some(other => other !== team && other.shooting);
      const ball = stepTeam(layout, team, 1 / 60, free, 4, clear);
      if (team.retrieval) shooters.add(team.first);
      if (!clear && ball.kick >= 0) passes++;
    }
    assert.ok(teams.filter(t => t.retrieval).length <= 1);
  }
  assert.ok(passes > 0);
  assert.ok(shooters.size >= 2);
});

// A cutback from near the goal line. Leave a third player out of the way
// until the final few frames so a late block can be tested independently.
function delivery(field: typeof fields[number], high: boolean, hz: number, behind = false) {
  const { layout, team } = shootingDrill(field, [
    behind ? [.48, 0] : [.035, .22], [.21, high ? -.12 : behind ? 0 : .10], [.38, -.39],
  ]);
  const busy = new Set([2]);
  const size = layout[0].size;
  const radius = size * .095;
  let frame = stepField(layout, [team], 0, busy, radius);
  const step = () => frame = stepField(layout, [team], 1 / hz, busy, radius, frame);
  for (let t = 0; t < 4 * hz && team.elapsed < team.turn - .18; t++) step();
  assert.ok(!team.retrieval && team.to === 1 && team.elapsed >= team.turn - .18);
  return { team, busy, step, size, get frame() { return frame; } };
}

for (const field of fields.slice(0, 2)) for (const hz of [30, 60]) for (const high of [false, true]) {
  it(`strikes a ${high ? "cross on the volley" : "rolling layoff"} without a control touch (${field.w}, ${hz})`, () => {
    const s = delivery(field, high, hz);
    const { team, size, step } = s;
    const windup = s.frame.poses[1].frame;
    assert.ok((windup >= 72 && windup < 81) || (windup >= 128 && windup < 137) || (windup >= 160 && windup < 169));
    let last = s.frame.frames[0];
    for (let t = 0; t < hz * .25 && team.from !== 1; t++) {
      last = s.frame.frames[0];
      step();
    }
    const shot = s.frame.frames[0];
    assert.equal(shot.kick, 1);
    assert.equal(team.retrieval?.shot, "goal");
    assert.ok(team.retrieval.ball.va < 0);
    assert.equal(team.passes, 1);
    assert.ok(Math.hypot(shot.x - last.x, shot.y - last.y) < size * .45);
    if (high) {
      assert.ok(last.lift > size * .12 && shot.lift > size * .1);
      assert.ok(Math.abs(last.lift - shot.lift) < size * .05);
    } else assert.equal(last.lift, 0);
    const next = step().frames[0];
    assert.ok(field.pitch.vertical ? next.y < shot.y : next.x < shot.x);
  });
}

it("cancels a first-time shot when the lane closes during the backswing", () => {
  const s = delivery(fields[1], true, 60);
  const { pitch } = fields[1];
  const end = s.frame.poses[1];
  s.frame.poses[2].x = (pitch.low + end.ballX) / 2;
  s.frame.poses[2].y = (pitch.goal + end.ballY) / 2 - s.size * .39;
  for (let i = 0; i < 15 && s.team.from !== 1; i++) s.step();
  assert.equal(s.team.from, 1);
  assert.ok(!s.team.retrieval && s.frame.frames[0].kick < 0);
});

it("controls a pass from directly behind instead of shooting through the planted leg", () => {
  const s = delivery(fields[1], false, 60, true);
  for (let i = 0; i < 15 && s.team.from !== 1; i++) s.step();
  assert.equal(s.team.from, 1);
  assert.ok(!s.team.retrieval && s.frame.frames[0].kick < 0);
});

it("lets a cross continue if the receiver stops to wave during the wind-up", () => {
  const s = delivery(fields[0], true, 30);
  s.busy.add(1);
  const { x, y } = s.frame.poses[1];
  for (let n = 0; n < 8 && !s.team.retrieval; n++) {
    const frame = s.step();
    assert.equal(frame.poses[1].x, x);
    assert.equal(frame.poses[1].y, y);
    assert.equal(frame.frames[0].kick, -1);
  }
  assert.equal(s.team.retrieval?.shot, "pass");
  assert.ok(s.frame.frames[0].lift > 0);
});

for (const field of fields.slice(0, 2)) for (const hz of [30, 60]) {
  it(`heads a high cross on goal at the top of the jump and lands (${field.w}, ${hz})`, () => {
    const { layout, team } = shootingDrill(field, [[.035, .24], [.21, -.12]]);
    const size = layout[0].size;
    team.passes = 1;
    let view = stepField(layout, [team], 0, free, size * .095);
    let jumped = false, hit = false, landed = false;
    for (let n = 0; n < hz * 5; n++) {
      const last = view.frames[0];
      view = stepField(layout, [team], 1 / hz, free, size * .095, view);
      const ball = view.frames[0], player = view.poses[1];
      if (!hit && player.frame >= 336 && player.frame < 360) jumped = true;
      if (!hit && ball.kick === 1) {
        assert.ok(jumped && last.lift > size && ball.lift > size * .9);
        assert.equal(team.passes, 2);
        assert.equal(team.retrieval?.shot, "goal");
        assert.ok(team.retrieval.ball.va < 0 && team.retrieval.ball.vz < 0);
        assert.equal(player.frame % 8, 4);
        hit = true;
      }
      if (hit && player.frame < 336) {
        assert.ok(player.frame < 72 || (player.frame >= 88 && player.frame < 120));
        landed = true;
        break;
      }
    }
    assert.ok(jumped && hit && landed);
  });
}

function fallingBall(height: number, across = 0) {
  const { pitch } = fields[1];
  const { layout, team } = shootingDrill(fields[1], [[.48, .37], [.23, 0], [.29, -.34], [.115, -.03]]);
  const size = layout[0].size;
  const feet = layout.map(p => ({ x: p.x, y: p.y + p.size * .39 }));
  const pass = startRetrieval(pitch, "pass", feet[0], feet[1]);
  const width = pitch.sideHigh - pitch.sideLow;
  pass.ball.height = height * size / width;
  pass.ball.b += (.84 + across) * size / width;
  pass.ball.vb = -3 * size / width;
  pass.ball.vz = -.04;
  team.retrieval = pass;
  const busy = new Set([0, 3]);
  let field = stepField(layout, [team], 0, busy, size * .095);
  const tick = () => field = stepField(layout, [team], 1 / 60, busy, size * .095, field);
  return { size, pass, team, busy, tick, layout, get field() { return field; } };
}

it("directs a header to the open partner if the shot is blocked", () => {
  const { size, pass, team, tick } = fallingBall(1.45);
  let view = tick();
  for (let n = 0; n < 30 && team.retrieval === pass; n++) view = tick();
  assert.equal(view.frames[0].kick, 1);
  assert.ok(view.frames[0].lift > size * .9);
  assert.equal(team.retrieval?.shot, "pass");
  assert.equal(team.to, 2);
  for (let n = 0; n < 90 && team.retrieval; n++) tick();
  assert.equal(team.from, 2);
  assert.ok(team.reception);
});

it("switches a header back to goal if a defender leaves the lane during the jump", () => {
  const s = fallingBall(1.45);
  for (let n = 0; n < 9; n++) s.tick();
  assert.ok(s.team.jump && !s.team.jump.touched);
  // The marker has moved across to cover the outlet.
  placeAt(s.layout[3], .26, -.18);
  s.field.poses[3].x = s.layout[3].x;
  s.field.poses[3].y = s.layout[3].y;
  for (let n = 0; n < 18 && s.team.retrieval === s.pass; n++) s.tick();
  assert.equal(s.field.frames[0].kick, 1);
  assert.equal(s.team.retrieval?.shot, "goal");
  assert.ok(s.team.retrieval.ball.va < 0);
});

it("does not play a header for someone who starts a gesture before contact", () => {
  const s = fallingBall(1.45);
  for (let n = 0; n < 9; n++) s.tick();
  assert.ok(s.team.jump);
  s.busy.add(1);
  for (let n = 0; n < 15; n++) {
    const frame = s.tick();
    assert.equal(frame.frames[0].kick, -1);
    assert.ok(frame.poses[1].frame < 336);
  }
  assert.equal(s.team.retrieval, s.pass);
});

it("does not force a header when a partner stops or the ball sails overhead", () => {
  for (const [height, across] of [[1.45, 0], [2.3, 0], [1.45, 1.2]]) {
    const { team, tick, busy, pass } = fallingBall(height, across);
    for (let n = 0; n < 24; n++) {
      if (n === 12 && height < 2 && !across) busy.add(2);
      const view = tick();
      assert.equal(view.frames[0].kick, -1);
      if (height > 2 || across) assert.ok(view.poses[1].frame < 336);
    }
    assert.equal(team.retrieval, pass);
  }
});

for (const height of [0, .2, .52]) it(`judges a loose ball at actual contact, up to knee-high (${height})`, () => {
  for (const field of fields.slice(0, 2)) for (const hz of [30, 60]) {
    const { pitch } = field;
    const { layout, team } = shootingDrill(field, [[.48, -.3], [.21, 0]]);
    const size = layout[1].size;
    const feet = layout.map(p => ({ x: p.x, y: p.y + size * .39 }));
    const pass = startRetrieval(pitch, "pass", feet[0], feet[1]);
    const length = pitch.high - pitch.low;
    pass.ball.a -= size * .65 / length;
    pass.ball.va = size * 5 / length;
    pass.ball.height = height * size / (pitch.sideHigh - pitch.sideLow);
    pass.ball.vz = height ? -.02 : 0;
    team.retrieval = pass;
    let view = stepField(layout, [team], 0, free, size * .095);
    for (let n = 0; n < hz * .14 && team.retrieval === pass; n++) {
      view = stepField(layout, [team], 1 / hz, free, size * .095, view);
    }
    if (height > .3) {
      assert.equal(view.frames[0].kick, -1);
      assert.equal(team.retrieval, pass);
    } else {
      assert.equal(view.frames[0].kick, 1);
      assert.equal(team.retrieval?.shot, "goal");
      assert.ok(team.retrieval.ball.va < 0);
      if (height) assert.ok(view.frames[0].lift > size * .1);
    }
  }
});
