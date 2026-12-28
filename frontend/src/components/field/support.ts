import { aim, onScreen, relative, type Finish, type Pitch } from "./shots.ts";

type Point = { x: number; y: number; keeper?: boolean };
type Zone = Point & { w: number; h: number };

export interface Run {
  regroup?: boolean;
  rebound?: boolean;
  outlet?: boolean;
  hold?: number;
  start: number;
  duration: number;
  travel: number;
  origin: Point;
  destination: Point;
  facing: number;
}

// Approach from the runner's side of the shot. Leave space for the ball
// to come back off the frame, even when the aim is outside the post.
export function reboundRun(pitch: Pitch, boots: Point[], player: number, size: number,
  source: Point, target: Point, clearance: number, start: number, seconds: number, allowLateral = false) {
  const origin = boots[player];
  const { vertical, frontLow, frontHigh, goal, halfMouth } = pitch;
  const along = (p: Point) => vertical ? p.y : p.x;
  const across = (p: Point) => vertical ? p.x : p.y;
  const sign = Math.sign(along(target) - along(source));
  const depth = (sign > 0 ? frontHigh : frontLow) - sign * size * 1.15;
  const forward = (depth - along(origin)) * sign;
  // When the shooter changes angle, a partner already near the line can
  // still cut across towards the post without running beyond it.
  if (forward <= 0 || (!allowLateral && forward < size * 1.2)) return;
  const slope = (across(target) - across(source)) / (along(target) - along(source));
  const line = (at: number) => across(source) + slope * (at - along(source));
  const side = Math.sign(across(origin) - line(along(origin))) || 1;
  const margin = (clearance + size * .12) * Math.hypot(1, slope);
  const post = Math.max(halfMouth + clearance, (line(depth) - goal) * side + margin);
  const speed = size * 2;
  for (const offset of [post, post + size * .75, post + size * 1.5]) {
    const lateral = goal + side * offset;
    const distance = Math.hypot(forward, lateral - across(origin));
    if (distance < size * .45) return;
    const travel = Math.min(seconds, distance / speed);
    const fraction = travel * speed / distance;
    const dx = ((vertical ? lateral : depth) - origin.x) * fraction;
    const dy = ((vertical ? depth : lateral) - origin.y) * fraction;
    const end = { x: origin.x + dx, y: origin.y + dy };
    if (across(end) < pitch.sideLow + size * .35 || across(end) > pitch.sideHigh - size * .35 ||
      side * (across(end) - line(along(end))) < margin) continue;
    if (boots.some((p, i) => i !== player && gap(origin, dx, dy, dx * dx + dy * dy, p) <
      Math.min(size * .68, Math.hypot(p.x - origin.x, p.y - origin.y)))) continue;
    // These runs can leave the group cell. Keep them aligned with the
    // same goal when the pitch rotates mid-shot.
    const from = relative(pitch, origin), to = relative(pitch, end);
    const run: Run = {
      rebound: true, start, travel, duration: travel,
      origin: { x: from.a, y: from.b }, destination: { x: to.a, y: to.b },
      facing: Math.atan2(target.y - end.y, target.x - end.x),
    };
    return { side, run, distance };
  }
}

// Stop in place when the shooter switches to a pass. The usual return
// to formation will start from the last completed stride.
export function stopReboundRun(run: Run | undefined, time: number) {
  if (!run?.rebound || time >= run.start + run.travel) return run;
  const duration = Math.max(.001, time - run.start);
  const { origin, destination } = run;
  const t = duration / run.travel;
  return { ...run, duration, travel: duration, destination: {
    x: origin.x + (destination.x - origin.x) * t,
    y: origin.y + (destination.y - origin.y) * t,
  } };
}

// An immediate pass lets the runner skip the wait between the two strides.
// Preserve all movement up to the instant of the kick.
export function leadRun(run: Run | undefined, kick: number) {
  if (!run) return;
  const wait = Math.max(0, kick - run.start - run.travel * .46);
  return wait + run.travel < run.duration ? { ...run, duration: wait + run.travel } : run;
}

// Store both ends relative to the group's playable area. A resize changes
// the route and the predicted meeting point together.
function local(zone: Zone, point: Point) {
  return { x: (point.x - zone.x) / zone.w, y: (point.y - zone.y) / zone.h };
}

export function runStep({ zone, ground }: { zone: Zone; ground: Pitch }, run: Run, time: number) {
  // Break away immediately, check for the ball, then accelerate into the
  // pass. A short route needs a longer wait, not a slow-motion stride.
  const elapsed = Math.max(0, time - run.start);
  const wait = run.duration - run.travel;
  const first = run.travel * .46;
  const paused = elapsed >= first && elapsed < first + wait;
  const t = Math.min(1, (paused ? first : elapsed < first ? elapsed : elapsed - wait) / run.travel);
  if (run.rebound || run.outlet || run.regroup) {
    const from = onScreen(ground, { a: run.origin.x, b: run.origin.y });
    const to = onScreen(ground, { a: run.destination.x, b: run.destination.y });
    const dx = to.x - from.x, dy = to.y - from.y;
    return { x: from.x + dx * t, y: from.y + dy * t, dx, dy, t, moving: t < 1 };
  }
  const dx = (run.destination.x - run.origin.x) * zone.w;
  const dy = (run.destination.y - run.origin.y) * zone.h;
  return {
    x: zone.x + run.origin.x * zone.w + dx * t,
    y: zone.y + run.origin.y * zone.h + dy * t,
    dx, dy, t, moving: !paused && t < 1,
  };
}

function gap(start: Point, dx: number, dy: number, distance2: number, point: Point) {
  const x = point.x - start.x, y = point.y - start.y;
  const t = Math.max(0, Math.min(1, (x * dx + y * dy) / distance2));
  return Math.hypot(x - t * dx, y - t * dy);
}

// Measure the actual line used by the shot physics. A short distance to
// the goal line alone isn't enough when the shooter is out by the corner.
export function goalView(pitch: Pitch, ball: Point, boots: Point[], player: number, clearance: number, finish: Finish) {
  // Judge the position relative to the goal, but check obstacles on the
  // line the ball will actually take.
  const target = aim(pitch, "goal", ball, finish);
  const dx = target.x - ball.x, dy = target.y - ball.y;
  const depth = Math.abs(pitch.vertical ? dy : dx);
  const offset = Math.abs((pitch.vertical ? ball.x : ball.y) - pitch.goal);
  const range = Math.hypot(depth, offset) / (pitch.high - pitch.low);
  const angle = Math.atan2(Math.max(0, offset - pitch.halfMouth * .6), depth);
  const blocked = boots.some((p, i) => i !== player && !p.keeper &&
    gap(ball, dx, dy, dx * dx + dy * dy || 1, p) < clearance);
  const quality = 1 - range * 1.6 - angle * .55;
  const inRange = depth > clearance * .5 && range <= .37 && angle < Math.PI / 4 && quality >= .32;
  // From the opposite half or a tight angle, work towards a central
  // shooting position. Heading straight for the post traps play by the board.
  const approach = !inRange && pitch.soleKeeper ? onScreen(pitch, {
    a: pitch.soleKeeper.sign > 0 ? .22 : .78,
    b: (pitch.goal - pitch.sideLow) / (pitch.sideHigh - pitch.sideLow),
  }) : undefined;
  return { open: inRange && !blocked, inRange, blocked, quality, offset, target, approach };
}

export function gain(from: Point, to: Point, target: Point) {
  return Math.hypot(from.x - target.x, from.y - target.y) - Math.hypot(to.x - target.x, to.y - target.y);
}

// One lateral touch must clear both the runner's path and the shot to
// the intended corner. Leave extra room for a marker to move during it.
export function shootingStep(pitch: Pitch, ball: Point, boots: Point[], player: number,
  size: number, clearance: number, finish: Finish) {
  let best: { end: Point; quality: number } | undefined;
  for (const width of [.55, .8]) for (const side of [-1, 1]) {
    const shift = side * width * size;
    const dx = pitch.vertical ? shift : 0, dy = pitch.vertical ? 0 : shift;
    const end = { x: ball.x + dx, y: ball.y + dy };
    const across = pitch.vertical ? end.x : end.y;
    if (across < pitch.sideLow + size * .5 || across > pitch.sideHigh - size * .5) continue;
    if (boots.some((p, i) => i !== player && gap(ball, dx, dy, shift * shift, p) < size * .75)) continue;
    const view = goalView(pitch, end, boots, player, Math.max(clearance, size * .5), finish);
    // A marginal long shot isn't worth the extra touch.
    if (!view.open || view.quality < .46 || (best && best.quality >= view.quality)) continue;
    best = { end, quality: view.quality };
  }
  return best;
}

// Look beyond the next touch so the carrier can turn before reaching a
// board or another player's feet. Prefer a side lane when facing traffic.
export function carryTarget(boots: Point[], size: number, zone: Zone, owner: number, ball: Point, heading: number,
  restart?: Pitch, approach?: Point) {
  // The goal can be well outside the group's home area. Allow a short
  // sidestep on the turf before trying to return through a crowded lane.
  const bounds = restart ? {
    x: (restart.vertical ? restart.sideLow : restart.frontLow) + size * .6,
    y: (restart.vertical ? restart.frontLow : restart.sideLow) + size * .6,
    w: (restart.vertical ? restart.sideHigh - restart.sideLow : restart.frontHigh - restart.frontLow) - size * 1.2,
    h: (restart.vertical ? restart.frontHigh - restart.frontLow : restart.sideHigh - restart.sideLow) - size * 1.2,
  } : zone;
  const home = restart ? Math.atan2(zone.y + zone.h / 2 - ball.y, zone.x + zone.w / 2 - ball.x) : 0;
  let best = -Infinity;
  let target: Point | undefined;
  for (let i = 0; i < 16; i++) {
    const angle = i * Math.PI / 8;
    const x = Math.max(bounds.x, Math.min(bounds.x + bounds.w, ball.x + size * 1.45 * Math.cos(angle)));
    const y = Math.max(bounds.y, Math.min(bounds.y + bounds.h, ball.y + size * 1.45 * Math.sin(angle)));
    const dx = x - ball.x, dy = y - ball.y;
    const distance = Math.hypot(dx, dy);
    if (distance < size * .52) continue;
    let space = size * 2;
    for (let j = 0; j < boots.length; j++) {
      if (j === owner) continue;
      const p = boots[j];
      const room = gap(ball, dx, dy, distance * distance, p);
      if (room < Math.min(size * .75, Math.hypot(p.x - ball.x, p.y - ball.y))) {
        space = 0;
        break;
      }
      space = Math.min(space, Math.hypot(p.x - x, p.y - y));
    }
    if (space < size * .8) continue;
    const direction = Math.atan2(dy, dx);
    const progress = approach ? 1.6 * gain(ball, { x, y }, approach) / size : restart ? .65 * Math.cos(direction - home) : 0;
    const score = (distance + space) / size + .35 * Math.cos(direction - (heading ?? direction)) + progress;
    if (score <= best) continue;
    best = score;
    const touch = size * .52 / distance;
    target = { x: ball.x + dx * touch, y: ball.y + dy * touch };
  }
  return target;
}

// Evaluate a proposed opening and an actual pass with the same clearance.
// All coordinates here refer to the ground at the players' feet.
export function passingLane(boots: Point[], size: number, clearance: number, from: number, start: Point, minRoom = size * .5) {
  return (to: number, end: Point) => {
    const dx = end.x - start.x, dy = end.y - start.y;
    const distance2 = dx * dx + dy * dy;
    if (distance2 < (size * .45) ** 2) return -Infinity;
    let lane = size, room = size * 1.55;
    for (let k = 0; k < boots.length; k++) {
      if (k === from || k === to) continue;
      lane = Math.min(lane, gap(start, dx, dy, distance2, boots[k]));
      room = Math.min(room, Math.hypot(boots[k].x - end.x, boots[k].y - end.y));
      if (lane < clearance || room < minRoom) return -Infinity;
    }
    return (lane + room * .55 - Math.sqrt(distance2) * .055) / size;
  };
}

// Leave space to turn after receiving a ball facing the keeper.
export const outletRoom = .86;

// Split by current lateral order so the runners don't swap sides through
// each other. Reserve each endpoint before choosing the next opening.
export function openForKeeper(p: Pitch, boots: Point[], size: number, clearance: number,
  keeper: number, sign: number, busy: Set<number>,
  { first, clocks, runs }: { first: number; clocks: number[]; runs: (Run | undefined)[] }) {
  const source = boots[keeper];
  const along = (point: Point) => p.vertical ? point.y : point.x;
  const across = (point: Point) => p.vertical ? point.x : point.y;
  const lane = passingLane(boots, size, clearance, keeper, source, size * outletRoom);
  const players = clocks.map((_, j) => first + j).filter(j => !busy.has(j));
  players.sort((a, b) => across(boots[a]) - across(boots[b]));
  players.forEach((i, rank) => {
    const origin = boots[i];
    const side = Math.sign(rank - (players.length - 1) / 2) || Math.sign(across(origin) - p.goal) || 1;
    const depth = sign * (along(origin) - along(source));
    const forward = depth > (p.high - p.low) * .42 ? -1 : 1;
    let best = -Infinity, end = origin;
    for (const [push, spread] of [[.65, 1.25], [1.15, .75], [1.35, 0], [.15, 1.2], [1, -.7]]) {
      const a = along(origin) + sign * forward * push * size;
      const b = across(origin) + side * spread * size;
      if (a < p.frontLow + size * .45 || a > p.frontHigh - size * .45 ||
          b < p.sideLow + size * .45 || b > p.sideHigh - size * .45) continue;
      const point = p.vertical ? { x: b, y: a } : { x: a, y: b };
      const dx = point.x - origin.x, dy = point.y - origin.y;
      if (boots.some((other, k) => k !== i && gap(origin, dx, dy, dx * dx + dy * dy, other) <
        Math.min(size * .72, Math.hypot(origin.x - other.x, origin.y - other.y)))) continue;
      const score = lane(i, point) + spread * .8;
      if (score > best) {
        best = score;
        end = point;
      }
    }
    const from = relative(p, origin), to = relative(p, end);
    const travel = Math.max(.01, Math.hypot(end.x - origin.x, end.y - origin.y) / (size * 2.25));
    const j = i - first;
    runs[j] = {
      outlet: true, start: clocks[j], travel, duration: travel, hold: 2,
      origin: { x: from.a, y: from.b }, destination: { x: to.a, y: to.b },
      facing: Math.atan2(source.y - end.y, source.x - end.x),
    };
    boots[i] = end;
  });
}

export function findRun(boots: Point[], size: number, zone: Zone, player: number, source: Point,
  lane: ReturnType<typeof passingLane>, start: number, duration: number, goal?: Point, approach?: Point): Run | undefined {
  const origin = boots[player];
  const axis = Math.atan2(source.y - origin.y, source.x - origin.x);
  // Keep a run in front of the receiver on its own side of an open
  // shooting lane. Behind the ball a player can switch sides freely.
  function cutsAcrossShot(x: number, y: number) {
    if (!goal) return false;
    const dx = goal.x - source.x, dy = goal.y - source.y;
    const ox = origin.x - source.x, oy = origin.y - source.y;
    const ex = x - source.x, ey = y - source.y;
    if (Math.max(ox * dx + oy * dy, ex * dx + ey * dy) <= 0) return false;
    const side = Math.sign(ox * dy - oy * dx);
    return side * (ex * dy - ey * dx) < size * .4 * Math.hypot(dx, dy);
  }
  let best = -Infinity;
  let destination: Point | undefined;
  // Prefer a new passing angle, with room for the first touch. A shorter
  // diagonal is useful near a board or in a crowded formation.
  for (let i = 0; i < 12; i++) {
    const angle = i * Math.PI / 6;
    for (const length of [1.95, 1.05]) {
      const x = Math.min(zone.x + zone.w, Math.max(zone.x, origin.x + size * length * Math.cos(angle)));
      const y = Math.min(zone.y + zone.h, Math.max(zone.y, origin.y + size * length * Math.sin(angle)));
      const dx = x - origin.x, dy = y - origin.y;
      const distance = Math.hypot(dx, dy);
      if (distance < size * .5 || distance > size * 2.05 || Math.hypot(x - source.x, y - source.y) < size) continue;
      if (cutsAcrossShot(x, y)) continue;
      const lateral = Math.abs(dx * Math.sin(axis) - dy * Math.cos(axis));
      const progress = approach ? gain(origin, { x, y }, approach) : 0;
      const score = lane(player, { x, y }) + (.45 * lateral + .14 * distance + progress) / size;
      if (score <= best) continue;
      // Two players may already be shoulder to shoulder. Allow a step
      // away, but reject a route that takes them any closer together.
      if (boots.some((p, k) => k !== player && gap(origin, dx, dy, distance * distance, p) <
        Math.min(size * .62, Math.hypot(p.x - origin.x, p.y - origin.y)))) continue;
      destination = { x, y };
      best = score;
    }
  }
  if (!destination) return;
  return {
    start, duration, travel: Math.min(duration, Math.hypot(destination.x - origin.x, destination.y - origin.y) / size),
    origin: local(zone, origin), destination: local(zone, destination),
    facing: Math.atan2(source.y - destination.y, source.x - destination.x),
  };
}
