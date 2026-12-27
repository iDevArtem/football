import { type arrange, type ballGroups, passProgress, stepTeam } from "./movement.ts";
import { moveBall, relative, startRetrieval } from "./shots.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Frame = ReturnType<typeof stepTeam>;
type Pose = Frame["poses"][number];
interface Point { x: number; y: number }

// The footprint is longer in screen Y to leave room for the upper body.
// Approach the route continuously, even when it leads straight through a
// stationary player. Slide along the tangent until the route is clear.
export function separate(poses: Point[], previous: Point[] | undefined, size: number, dt: number,
  busy: Set<number>, arriving: Map<number, number>, collecting = new Set<number>()) {
  const width = size * .5, height = size * .78;
  const fixed = (i: number) => busy.has(i) && !arriving.has(i);
  if (previous) poses.forEach((p, i) => {
    const last = previous[i];
    const dx = p.x - last.x, dy = p.y - last.y;
    const limit = fixed(i) ? 0 : dt * Math.min(size * 6, arriving.get(i) ?? size * 2.55);
    const distance = Math.hypot(dx, dy);
    if (distance > limit) {
      p.x = last.x + dx * limit / distance;
      p.y = last.y + dy * limit / distance;
    }
  });
  if (previous && !dt) return;
  const order = poses.map((_, i) => i);
  for (let pass = 0; pass < 6; pass++) {
    order.sort((a, b) => poses[a].x - poses[b].x);
    let changed = false;
    for (let k = 0; k < order.length; k++) {
      const i = order[k], a = poses[i];
      for (let l = k + 1; l < order.length; l++) {
        const j = order[l], b = poses[j];
        if (b.x - a.x >= width) break;
        const x = (b.x - a.x) / width, y = (b.y - a.y) / height;
        const d = Math.hypot(x, y);
        if (d >= .99999 || (previous && fixed(i) && fixed(j))) continue;
        const nx = d ? x / d : 1, ny = d ? y / d : 0;
        let slide = 0;
        if (previous && !pass) {
          const vx = x - (previous[j].x - previous[i].x) / width;
          const vy = y - (previous[j].y - previous[i].y) / height;
          slide = Math.sign(nx * vy - ny * vx || 1) * Math.min(1 - d, dt * 2);
        }
        const dx = (nx * (1 - d) - ny * slide) * width;
        const dy = (ny * (1 - d) + nx * slide) * height;
        // Give a player reaching a loose ball room to take the final step.
        const share = fixed(i) !== fixed(j) ? (fixed(i) ? 0 : 1)
          : collecting.has(i) === collecting.has(j) ? .5 : collecting.has(i) ? 0 : 1;
        a.x -= dx * share;
        a.y -= dy * share;
        b.x += dx * (1 - share);
        b.y += dy * (1 - share);
        changed = true;
      }
    }
    if (!changed) break;
  }
}

// Find the first contact along the relative path through one frame.
// A separating pair must not receive a second impulse on the next tick.
function sweep(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number) {
  const dot = x * dx + y * dy + z * dz;
  if (dot >= 0) return;
  const speed2 = dx * dx + dy * dy + dz * dz;
  const disc = dot * dot - speed2 * (x * x + y * y + z * z - reach * reach);
  if (disc <= 0) return;
  const t = Math.max(0, (-dot - Math.sqrt(disc)) / speed2);
  if (t > 1) return;
  const length = Math.hypot(x + dx * t, y + dy * t, z + dz * t);
  if (!length) return;
  return { t, nx: (x + dx * t) / length, ny: (y + dy * t) / length, nz: (z + dz * t) / length };
}

export function firstContact(start: Point, end: Point, before: Point[], after: Point[], size: number,
  radius: number, owner: number, receiver: number, remaining = 1) {
  let hit: { index: number; t: number; nx: number; ny: number } | undefined;
  for (let i = 0; i < after.length; i++) {
    if (i === owner || i === receiver) continue;
    const dx = end.x - start.x - (after[i].x - before[i].x) * remaining;
    const dy = end.y - start.y - (after[i].y - before[i].y) * remaining;
    const contact = sweep(end.x - after[i].x - dx, end.y - after[i].y - size * .39 - dy,
      0, dx, dy, 0, size * .15 + radius);
    if (contact && (!hit || contact.t < hit.t)) hit = { index: i, ...contact };
  }
  return hit;
}

interface Position extends Point { lift: number }

function release(layout: Layout, team: Team, frame: Frame, point: Position,
  vx: number, vy: number, vz: number, seconds: number, radius: number) {
  const { size, ground, solo, route } = layout[team.from];
  // A collision can knock a ball out of a dribble or interrupt a pickup.
  // Keep the original team's destination so both groups can resume play.
  if (!team.retrieval || team.retrieval.collected) {
    const owner = frame.poses[team.from - team.first];
    const feet = { x: owner.x, y: owner.y + size * .39 };
    let next = team.retrieval?.nextLeg;
    if (solo && next === undefined) {
      const time = team.clocks[0] % route.duration;
      const leg = route.legs.find(l => time < l.start + l.rest + l.travel)!;
      next = time < leg.start + leg.rest ? leg.index : leg.nextLeg;
    }
    team.retrieval = startRetrieval(ground, "pass", feet, point, next);
  }
  const state = team.retrieval;
  state.deflected = true;
  const width = ground.sideHigh - ground.sideLow;
  const length = ground.high - ground.low;
  Object.assign(state.ball, relative(ground, point), {
    va: (ground.vertical ? vy : vx) / length, vb: (ground.vertical ? vx : vy) / width,
    height: point.lift / width, vz: vz / width, inNet: false,
  });
  Object.assign(frame, moveBall(ground, state.ball, seconds, radius));
}

function resolveContacts(layout: Layout, teams: Team[], frames: Frame[], poses: Pose[],
  previous: FieldFrame, busy: Set<number>, dt: number, radius: number) {
  const { size } = layout[0];
  const starts = previous.frames.map(({ x, y, lift }) => ({ x, y, lift }));
  const blockers: number[] = [];
  let remaining = 1;
  // Resolve events in time order. A boot can block a ball before it reaches
  // another ball, and a rebound can reach a third ball in the same frame.
  for (let n = 0; n < teams.length * 4 && remaining > 1e-6; n++) {
    let hit: { i: number; other: number; player: boolean; t: number; nx: number; ny: number; nz: number } | undefined;
    for (let i = 0; i < frames.length; i++) {
      if (previous.frames[i].inNet) continue;
      const team = teams[i], state = team.retrieval;
      const a = starts[i], end = frames[i];
      if (state ? !state.collected : team.count > 1 && passProgress(team) > 0) {
        // A boot can push a ball for the entire tick. Do not keep resolving
        // the same resting contact at t=0 and starve a later ball impact.
        const receiver = blockers[i] ?? (!state && !busy.has(team.to) ? team.to : -1);
        const foot = firstContact(a, end, previous.poses, poses, size, radius, team.from, receiver, remaining);
        if (foot && (!hit || foot.t < hit.t)) hit = { i, other: foot.index, player: true, nz: 0, ...foot };
      }
      for (let j = i + 1; j < frames.length; j++) {
        if (previous.frames[j].inNet) continue;
        const b = starts[j], x = a.x - b.x, y = a.y - b.y, z = a.lift - b.lift;
        const contact = sweep(x, y, z, end.x - frames[j].x - x, end.y - frames[j].y - y,
          end.lift - frames[j].lift - z, 2 * radius);
        if (contact && (!hit || contact.t < hit.t)) hit = { i, other: j, player: false, ...contact };
      }
    }
    if (!hit) return;
    const { i, other, t, nx, ny, nz } = hit;
    const seconds = dt * remaining;
    const velocity = (k: number) => ({
      x: (frames[k].x - starts[k].x) / seconds,
      y: (frames[k].y - starts[k].y) / seconds,
      z: (frames[k].lift - starts[k].lift) / seconds,
    });
    const a = velocity(i), b = hit.player ? undefined : velocity(other);
    starts.forEach((p, k) => {
      p.x += (frames[k].x - p.x) * t;
      p.y += (frames[k].y - p.y) * t;
      p.lift += (frames[k].lift - p.lift) * t;
    });
    remaining *= 1 - t;
    const rebound = (k: number, vx: number, vy: number, vz: number) =>
      release(layout, teams[k], frames[k], starts[k], vx, vy, vz, dt * remaining, radius);
    if (hit.player) {
      blockers[i] = other;
      const foot = poses[other];
      const ux = (foot.x - previous.poses[other].x) / dt, uy = (foot.y - previous.poses[other].y) / dt;
      const normal = (a.x - ux) * nx + (a.y - uy) * ny;
      starts[i].x = foot.x - ux * dt * remaining + (size * .15 + radius) * nx;
      starts[i].y = foot.y - uy * dt * remaining + size * .39 + (size * .15 + radius) * ny;
      starts[i].lift *= .4;
      rebound(i, ux + .68 * (a.x - ux) - 1.14 * normal * nx, uy + .68 * (a.y - uy) - 1.14 * normal * ny, 0);
    } else {
      // Equal masses, restitution 0.78. Exchange momentum along the line
      // of centres only. A glancing hit retains both tangential velocities.
      const normal = (a.x - b.x) * nx + (a.y - b.y) * ny + (a.z - b.z) * nz;
      const impulse = -(1 + .78) * normal / 2;
      const p = starts[i], q = starts[other];
      const overlap = radius - Math.hypot(p.x - q.x, p.y - q.y, p.lift - q.lift) / 2;
      if (overlap > 0) {
        p.x += overlap * nx;
        p.y += overlap * ny;
        q.x -= overlap * nx;
        q.y -= overlap * ny;
        p.lift = Math.max(0, p.lift + overlap * nz);
        q.lift = Math.max(0, q.lift - overlap * nz);
      }
      rebound(i, a.x + impulse * nx, a.y + impulse * ny, a.z + impulse * nz);
      rebound(other, b.x - impulse * nx, b.y - impulse * ny, b.z - impulse * nz);
    }
  }
}

export interface FieldFrame {
  frames: Frame[];
  poses: Pose[];
  offsets: Point[];
  origins: Point[];
}

// Resolve the entire pitch before painting a single group. All groups share
// physical space, but retain their own ball, formation and possession clock.
export function stepField(layout: Layout, teams: Team[], dt: number, busy: Set<number>, radius: number,
  previous?: FieldFrame, arriving = new Map<number, number>()): FieldFrame {
  const { size, ground } = layout[0];
  // Bound player travel as well as ball travel on delayed mobile frames.
  if (dt > (arriving.size ? 1 / 60 : 1 / 30)) {
    const mid = stepField(layout, teams, dt / 2, busy, radius, previous, arriving);
    return stepField(layout, teams, dt / 2, busy, radius, mid, arriving);
  }
  const frames = teams.map((team, i) => {
    const clear = !teams.some(other => other !== team && other.shooting);
    return stepTeam(layout, team, dt, busy, radius, clear, previous?.frames[i]);
  });
  const poses = frames.flatMap(frame => frame.poses);
  const offsets = poses.map(({ x, y }) => ({ x, y }));
  const collecting = new Set<number>();
  teams.forEach((team, i) => {
    const actor = poses[team.from], ball = frames[i];
    if (team.retrieval && !team.retrieval.collected &&
      Math.hypot(actor.x - ball.x, actor.y + size * .39 - ball.y) < size * .8) collecting.add(team.from);
  });
  separate(poses, previous?.poses, size, dt, busy, arriving, collecting);
  offsets.forEach((p, i) => {
    p.x = poses[i].x - p.x;
    p.y = poses[i].y - p.y;
  });
  const origins = teams.map((team, i) => {
    const frame = frames[i];
    const state = team.retrieval;
    const progress = !state && team.count > 1 ? passProgress(team) : 0;
    const origin = progress && previous ? previous.origins[i] : offsets[team.from];
    if (!state) {
      frame.x += origin.x + (offsets[team.to].x - origin.x) * progress;
      frame.y += origin.y + (offsets[team.to].y - origin.y) * progress;
    } else if (!state.collected) {
      // Continue the pursuit from the detour, never from inside the obstacle.
      const actor = poses[team.from];
      state.feet = relative(ground, { x: actor.x, y: actor.y + size * .39 });
    } else if (!frame.inNet) {
      const weight = Math.max(0, 1 - state.pause / .12);
      frame.x += origin.x * weight;
      frame.y += origin.y * weight;
    }
    return origin;
  });
  if (dt && previous) resolveContacts(layout, teams, frames, poses, previous, busy, dt, radius);
  return { frames, poses, offsets, origins };
}
