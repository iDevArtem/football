import { type arrange, type ballGroups, passProgress, stepTeam } from "./movement.ts";
import { relative, startRetrieval } from "./shots.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Frame = ReturnType<typeof stepTeam>;
type Pose = Frame["poses"][number];
interface Point { x: number; y: number }

// The footprint is longer in screen Y to leave room for the upper body.
// Approach the route continuously, even when it leads straight through a
// stationary player. Slide along the tangent until the route is clear.
export function separate(poses: Point[], previous: Point[] | undefined, size: number, dt: number,
  busy: Set<number>, arriving: Map<number, number>) {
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
        const share = fixed(i) === fixed(j) ? .5 : fixed(i) ? 0 : 1;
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

// First intersection with a moving player's boots, in relative space.
// Testing the whole segment prevents a fast shot skipping a player between frames.
export function firstContact(start: Point, end: Point, before: Point[], after: Point[], size: number,
  radius: number, owner: number, receiver: number) {
  const reach = size * .15 + radius;
  let hit: { index: number; t: number; nx: number; ny: number } | undefined;
  for (let i = 0; i < after.length; i++) {
    if (i === owner || i === receiver) continue;
    const x = start.x - before[i].x, y = start.y - before[i].y - size * .39;
    const dx = end.x - after[i].x - x, dy = end.y - after[i].y - size * .39 - y;
    const dot = x * dx + y * dy;
    if (dot >= 0) continue;
    const speed2 = dx * dx + dy * dy;
    const disc = dot * dot - speed2 * (x * x + y * y - reach * reach);
    if (disc < 0) continue;
    const t = Math.max(0, (-dot - Math.sqrt(disc)) / speed2);
    if (t > 1 || (hit && hit.t <= t)) continue;
    const length = Math.hypot(x + dx * t, y + dy * t);
    if (!length) continue;
    hit = { index: i, t, nx: (x + dx * t) / length, ny: (y + dy * t) / length };
  }
  return hit;
}

function deflect(layout: Layout, team: Team, frame: Frame, last: Frame, poses: Pose[],
  before: Pose[], dt: number, radius: number, receiver: number) {
  const { size, ground } = layout[team.from];
  const hit = firstContact(last, frame, before, poses, size, radius, team.from, receiver);
  if (!hit) return;
  const { nx, ny, t, index } = hit;
  const dx = frame.x - last.x, dy = frame.y - last.y;
  // Reflect in the moving player's frame. A running boot can also nudge a
  // nearly stationary ball. Keep the ball on the outside of that boot.
  const foot = poses[index];
  const ux = foot.x - before[index].x, uy = foot.y - before[index].y;
  const normal = Math.min(0, (dx - ux) * nx + (dy - uy) * ny);
  const vx = (ux + .68 * (dx - ux) - 1.14 * normal * nx) / dt;
  const vy = (uy + .68 * (dy - uy) - 1.14 * normal * ny) / dt;
  frame.x = foot.x + (size * .15 + radius) * nx;
  frame.y = foot.y + size * .39 + (size * .15 + radius) * ny;
  frame.lift = (last.lift + (frame.lift - last.lift) * t) * .4;
  frame.inNet = false;
  if (!team.retrieval) {
    // A blocked pass is no longer interpolated toward its intended receiver.
    const owner = poses[team.from];
    const feet = { x: owner.x, y: owner.y + size * .39 };
    team.retrieval = startRetrieval(ground, "pass", feet, frame);
  }
  const state = team.retrieval;
  state.deflected = true;
  const width = ground.sideHigh - ground.sideLow;
  const length = ground.high - ground.low;
  Object.assign(state.ball, relative(ground, frame), {
    va: (ground.vertical ? vy : vx) / length, vb: (ground.vertical ? vx : vy) / width,
    height: frame.lift / width, vz: 0, inNet: false,
  });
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
  separate(poses, previous?.poses, size, dt, busy, arriving);
  offsets.forEach((p, i) => {
    p.x = poses[i].x - p.x;
    p.y = poses[i].y - p.y;
  });
  const origins = teams.map((team, i) => {
    const frame = frames[i], last = previous?.frames[i];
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
    if (dt && previous && (progress || (state && !state.collected && !last.inNet))) {
      const receiver = progress && !busy.has(team.to) ? team.to : -1;
      deflect(layout, team, frame, last, poses, previous.poses, dt, radius, receiver);
    }
    return origin;
  });
  return { frames, poses, offsets, origins };
}
