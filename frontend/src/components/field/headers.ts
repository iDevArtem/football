import type { arrange, ballGroups, stepTeam } from "./movement.ts";
import { aim, contactReach, gravity, onScreen } from "./shots.ts";
import { goalView, passingLane } from "./support.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Pose = ReturnType<typeof stepTeam>["poses"][number];
type Point = { x: number; y: number };

export interface Jump {
  player: number;
  time: number;
  angle: number;
  touched: boolean;
  fromPass: boolean;
}

// Heights are fractions of a player sprite, measured from the turf.
export const forehead = 1.04;
const arrivalHeight = forehead - .02;
const arc = 3.2;
export const crossSlope = arrivalHeight - arc;
export function crossLift(t: number) {
  return t * (arrivalHeight + arc * (1 - t));
}

const takeoff = .28;
const landing = .36;
const lift = [0, 0, .065, .164, .195, .138, .02, 0];

export function headerLift(frame: number) {
  return lift[frame % 8];
}

// For free balls, project only the descending crossing of head height.
// A cross already has a receiver and a clock, so needs no player search.
export function trackHeader(layout: Layout, team: Team, poses: Pose[], busy: Set<number>, dt: number,
  radius: number, clear: boolean) {
  const { first, retrieval: state } = team;
  const { pitch, size } = layout[first];
  const jump = team.jump;
  if (jump) {
    jump.time += dt;
    if (busy.has(jump.player) || jump.time >= landing) team.jump = undefined;
    return;
  }
  if (!pitch) return;
  let time: number, player: number, point: Point;
  if (team.loft && !state) {
    time = team.turn - team.elapsed;
    if (time > takeoff || time < .12) return;
    player = team.to;
    const pose = poses[player];
    point = { x: pose.ballX, y: pose.ballY };
  } else {
    if (!state || state.hands || state.collected || state.ball.inNet ||
      (state.shot !== "pass" && !state.deflected && !state.ball.rebounds)) return;
    const { ball } = state;
    const above = ball.height - forehead * size / (pitch.sideHigh - pitch.sideLow);
    if (above <= 0 || ball.vz >= 0) return;
    time = (ball.vz + Math.sqrt(ball.vz ** 2 + 2 * gravity * above)) / gravity;
    if (time > takeoff || time < .12) return;
    point = onScreen(pitch, { a: ball.a + time * ball.va, b: ball.b + time * ball.vb });
    let best = size * .31;
    for (let i = first; i < first + team.count; i++) {
      if (busy.has(i)) continue;
      const gap = Math.hypot(point.x - poses[i].x, point.y - poses[i].y - size * .39);
      if (gap < best) { player = i; best = gap; }
    }
  }
  if (player === undefined || busy.has(player)) return;
  const play = headerTarget(layout, team, player, poses, busy, point, radius, clear);
  const target = play?.target ?? aim(pitch, "goal", point, team.finish);
  const angle = Math.atan2(target.y - point.y, target.x - point.x);
  team.jump = { player, time: -time, angle, touched: false, fromPass: team.loft };
}

// Interpolate both positions at the same fraction of the remaining step.
// A player jumping nearby cannot redirect a ball going over their head.
export function headerContact(jump: Jump, before: Point, pose: Point, start: Point & { lift: number },
  end: Point & { lift: number }, size: number, radius: number, remaining: number) {
  const high = forehead * size;
  if (jump.touched || Math.abs(jump.time) >= .085 || start.lift < high || end.lift >= high) return;
  const t = (start.lift - high) / (start.lift - end.lift);
  const x = pose.x - (pose.x - before.x) * remaining * (1 - t);
  const y = pose.y - (pose.y - before.y) * remaining * (1 - t) + size * .39;
  const dx = start.x + (end.x - start.x) * t - x;
  const dy = start.y + (end.y - start.y) * t - y;
  if (Math.hypot(dx, dy) <= radius + size * .17) return t;
}

export function jumpingPose(jump: Jump, pose: Pose) {
  const x = Math.cos(jump.angle), y = Math.sin(jump.angle);
  const row = Math.abs(x) > Math.abs(y) ? 352 : y < 0 ? 344 : 336;
  // Start the nod just before impact so the contact pose is visible at 30 Hz.
  const stage = jump.time < 0 ? Math.floor((jump.time + takeoff) * 4 / (takeoff - .04))
    : 4 + Math.floor(jump.time * 4 / landing);
  pose.frame = row + Math.max(0, Math.min(7, stage));
  pose.facing = Math.sign(x) || 1;
  pose.away = row === 344;
}

// Decide at contact: a runner can open up, or a defender can step in,
// between take-off and the forehead meeting the ball.
export function headerTarget(layout: Layout, team: Team, player: number, poses: Point[], busy: Set<number>,
  point: Point, radius: number, clear: boolean) {
  const { pitch, size } = layout[player];
  const boots = poses.map((pose, i) => ({ x: pose.x, y: pose.y + size * .39, keeper: !!layout[i].keeper }));
  const clearance = contactReach(size, radius) + size * .08;
  const goal = goalView(pitch, point, boots, player, clearance, team.finish);
  if (clear && goal.open) return { target: goal.target, to: player, boots };
  const lane = passingLane(boots, size, clearance, player, point, size * .78);
  let best = -Infinity, to = -1;
  for (let i = team.first; i < team.first + team.count; i++) {
    if (busy.has(i) || i === player) continue;
    const target = boots[i];
    const space = lane(i, target);
    if (!Number.isFinite(space)) continue;
    const view = goalView(pitch, target, boots, i, clearance, team.finish);
    const score = space + (view.open ? 1 : 0) + view.quality;
    if (score > best) { best = score; to = i; }
  }
  if (to >= 0) return { to, target: boots[to], boots };
}
