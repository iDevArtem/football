import assert from "node:assert/strict";
import { it } from "node:test";
import { arrange, ballGroups, behindPlayer, stepTeam } from "./movement.ts";
import { flightTime, longShot, pitchBounds, shotFacing } from "./shots.ts";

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

it("banks off either board at the ball radius, losing speed and reaching the receiving foot", () => {
  for (const { pitch } of fields) {
    const { sideLow, sideHigh, vertical, low, high } = pitch;
    const across = (p: { x: number; y: number }) => vertical ? p.x : p.y;
    for (const sign of [-1, 1]) {
      const middle = (sideLow + sideHigh) / 2;
      const base = (low + high) / 2;
      const start = vertical ? { x: middle, y: base } : { x: base, y: middle };
      const end = { x: start.x + sign * 20, y: start.y + sign * 20 };
      const sample = (n: number) => longShot(pitch, "bank", start, end, flightTime * n / 1000, 8);
      const points = Array.from({ length: 1001 }, (_, n) => across(sample(n)));
      assert.equal(shotFacing(pitch, "bank", start, end), sign);
      const peak = sign > 0 ? Math.max(...points) : Math.min(...points);
      assert.ok(Math.abs(peak - (sign > 0 ? sideHigh - 8 : sideLow + 8)) < 1);
      const i = points.indexOf(peak);
      const before = points[i - 1] - points[i - 2];
      const after = points[i + 2] - points[i + 1];
      assert.ok(before * after < 0 && Math.abs(after) < Math.abs(before));
      assert.ok(Math.hypot(sample(1000).x - end.x, sample(1000).y - end.y) < .001);
    }
  }
});

it("crosses the goal line between the posts, settles in either net and returns without teleporting", () => {
  for (const { pitch } of fields) {
    const { vertical, low, high, netLow, netHigh, goal, halfMouth } = pitch;
    for (const far of [false, true]) {
      const along = low + (high - low) * (far ? .25 : .75);
      const foot = vertical ? { x: goal + 40, y: along } : { x: along, y: goal + 40 };
      let previous = foot;
      let inNet = 0;
      for (let i = 0; i <= 240; i++) {
        const ball = longShot(pitch, "goal", foot, foot, flightTime * i / 240, 8);
        assert.ok(Math.hypot(ball.x - previous.x, ball.y - previous.y) < (high - low) * .02);
        if (ball.inNet) {
          const depth = vertical ? ball.y : ball.x;
          assert.ok(far ? depth > high && depth <= netHigh : depth < low && depth >= netLow);
          assert.ok(Math.abs((vertical ? ball.x : ball.y) - goal) + 8 < halfMouth);
          inNet++;
        }
        previous = ball;
      }
      assert.ok(inNet >= 24);
      assert.ok(Math.hypot(previous.x - foot.x, previous.y - foot.y) < .001);
    }
  }
});

it("mixes longer shots with dribbling and passes, including during local chat interruptions", () => {
  for (const { pitch, w, h } of fields) {
    for (const count of [1, 3]) {
      const layout = arrange([count], w, h, false, pitch);
      const [team] = ballGroups([count]);
      const busy = new Set<number>();
      let last = stepTeam(layout, team, 0, busy, 7);
      let goal = false, bank = false;
      for (let i = 1; i <= 36 * 60; i++) {
        if (i === 49) busy.add(0);
        if (i === 139) busy.clear();
        const ball = stepTeam(layout, team, 1 / 60, busy, 7);
        if (busy.size) {
          assert.equal(ball.poses[0].x, last.poses[0].x);
          assert.equal(ball.poses[0].y, last.poses[0].y);
        }
        assert.ok(Math.hypot(ball.x - last.x, ball.y - last.y) < .05 * Math.max(w, h));
        const cross = pitch.vertical ? ball.x : ball.y;
        goal ||= ball.inNet;
        bank ||= Math.min(cross - pitch.sideLow, pitch.sideHigh - cross) < 12;
        last = ball;
      }
      assert.ok(goal && bank);
    }
  }
});
