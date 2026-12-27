import assert from "node:assert/strict";
import { it } from "node:test";
import { arrange, ballGroups, behindPlayer, stepTeam } from "./movement.ts";
import { aim, moveBall, pitchBounds, releaseBall, retrieve, startRetrieval } from "./shots.ts";

const free = new Set<number>();
const fields = [
  { w: 275, h: 534, pitch: pitchBounds(393, 786, 59, 118) },
  { w: 869, h: 382, pitch: pitchBounds(1060, 597, 95, 96) },
  { w: 390, h: 146, pitch: pitchBounds(476, 268, 43, 60) },
];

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

it("absorbs a goal in either net, but reflects an off-target shot", () => {
  for (const { pitch } of fields) {
    const { vertical, low, high, netLow, netHigh, goal, halfMouth } = pitch;
    for (const far of [false, true]) {
      const along = low + (high - low) * (far ? .25 : .75);
      const foot = vertical ? { x: goal + 40, y: along } : { x: along, y: goal + 40 };
      const target = aim(pitch, "goal", foot);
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
      moveBall(pitch, miss, .9, 7);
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
      const along = low + (high - low) * (far ? .25 : .75);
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
