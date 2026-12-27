import { flightTime, longShot, shotFacing, type Pitch, type Shot, type Strike } from "./shots.ts";

// Keep one cell per call, independent of the number of accepted replies.
function cells(count: number, width: number, height: number, columns: number) {
  const rows = Math.ceil(count / columns);
  const w = width / columns;
  const h = height / rows;
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / columns);
    const length = Math.min(count - row * columns, columns);
    return { x: width / 2 + ((i % columns) - (length - 1) / 2) * w, y: (row + 0.5) * h, w, h };
  });
}

// Small groups form a passing circle. The first player always owns the speech bubble.
function formation(count: number, w: number, h: number, close: boolean) {
  if (count <= 4) {
    const limit = [0, 1, 0.52, 0.46, 0.41][count];
    const unit = .87 * Math.min(w * limit, h * (count < 3 ? 0.76 : 0.68), close ? 360 : 108);
    const dx = Math.min((w - unit) * 0.42, w * 0.255, unit * (close ? 1 : 1.7));
    const roomY = Math.max(0, h * .5 - unit * .62);
    const dy = Math.min(roomY * .63, unit * .56);
    const positions = [
      [],
      [[0, 0]],
      [
        [-1, -0.4],
        [1, 0.4],
      ],
      [
        [0, -1],
        [-1, 1],
        [1, 0.85],
      ],
      [
        [-0.54, -1],
        [1, -0.9],
        [-1, 1],
        [0.46, 1],
      ],
    ][count];
    return positions.map(([x, y]) => ({
      x: x * dx,
      y: y * dy,
      size: unit,
      reachX: count === 1
        ? Math.min(Math.max(w * .18, w * .5 - 156), (w - unit) * .46)
        : Math.min(dx * (count === 4 ? .23 : .36), (w - unit) / 2 - Math.abs(x * dx)),
      reachY: count === 1 ? roomY : Math.min(roomY - Math.abs(y * dy), count < 3 ? roomY * .78 : dy * .55),
    }));
  }
  const cols = Math.min(count, Math.ceil(Math.sqrt((count * w) / h)));
  return cells(count, w * 0.92, h, cols)
    .map((spot) => {
      const size = .87 * Math.min(spot.w * 0.82, spot.h * 0.73, close ? 260 : 82);
      return {
        x: spot.x - w * 0.46,
        y: spot.y - h * 0.5,
        size,
        reachX: spot.w * .14,
        reachY: spot.h * .11,
      };
    })
    .sort((a, b) => a.y - b.y || Math.abs(a.x) - Math.abs(b.x));
}

export function arrange(groups: number[], width: number, height: number, close = false, pitch?: Pitch) {
  const columns =
    width < height && groups.length <= 2
      ? 1
      : width / height > 2.4 && groups.length <= 4
        ? groups.length
        : width < height
          ? 2
          : groups.length > 4 || groups.length === 3
            ? 3
            : 2;
  const areas = cells(groups.length, width, height, Math.min(columns, groups.length));
  return areas.flatMap((area, team) => {
    const compact = area.h < 146;
    const multiline = area.h >= 170;
    const headroom = close ? 0 : multiline ? 100 : compact ? 38 : Math.min(74, area.h * 0.28 + 13);
    const spots = formation(groups[team], area.w, Math.max(1, area.h - headroom), close);
    return spots.map(({ x, y, size, reachX, reachY }, i) => {
      const scale = 1 - (close ? .16 : .09) * (1 - (area.y + y) / height);
      return {
        x: area.x + x,
        y: area.y + headroom / 2 + y,
        size: size * scale,
        preview:
          !close && i === 0
            ? {
                // Reserve the full walk on both sides. The bubble moves with the player
                // and only needs an off-centre pointer in a tight formation.
                width: Math.min(300, area.w - 2 * reachX - 6),
                left: area.w / 2 + x - reachX - 3,
                right: area.w / 2 - x - reachX - 3,
                compact,
                multiline,
              }
            : undefined,
        reachX,
        reachY,
        inward: Math.sign(-x) || Math.sign(spots[(i + 1) % spots.length].x - x) || 1,
        pitch,
        solo: spots.length === 1,
        route: route(reachX, reachY, size * scale, spots.length === 1, team * 3 + i, !!pitch),
      };
    });
  });
}

type Layout = ReturnType<typeof arrange>;

// Each leg ends with a planted foot. A solo player walks a longer circuit,
// while teammates alternate short runs and recovery steps in their own space.
const path = [
  [0, 0], [.54, -.12], [.56, -.94], [-.36, -.78], [-.94, -.32],
  [-.92, .84], [.24, .96], [.96, .43], [.08, .36], [-.32, -.21],
];

function route(rx: number, ry: number, size: number, solo: boolean, seed: number, fullPitch: boolean) {
  let duration = 0;
  const mirror = seed % 2 ? -1 : 1;
  const legs = path.map((_, i) => {
    const n = (i + seed * 3) % path.length;
    const [x, y] = path[n];
    const [u, v] = path[(n + 1) % path.length];
    const dx = (u - x) * rx * mirror;
    const dy = (v - y) * ry;
    const length = Math.hypot(dx, dy);
    const run = !solo && n % 3 !== 0 && length > size * .14;
    const shot: Shot | undefined = !fullPitch || !solo ? undefined
      : n === 1 || n === 4 ? "goal" : n === 0 || n === 6 ? "bank" : undefined;
    const travel = Math.max(shot ? flightTime : run ? .34 : .55, length / (size * (run ? 1.16 : .53)));
    const rest = solo ? (n % 3 === 1 ? 1.26 : .84) : .36 + .18 * (n % 4);
    const start = duration;
    duration += rest + travel;
    return {
      x: x * rx * mirror, y: y * ry, dx, dy, length,
      start, rest, travel, run, shot, facing: Math.sign(dx) || 1,
    };
  });
  return { legs, duration };
}

// 12 poses per stride, side / toward the camera / away from the camera.
// Walking starts at 36, shots at 72 (contact at 81), weight shifts at 88.
function strideFrame(cycle: number, dx: number, dy: number, run = true) {
  const direction = Math.abs(dy) > Math.abs(dx) * .9 ? (dy > 0 ? 12 : 24) : 0;
  return (run ? 0 : 36) + direction + Math.floor((cycle % 1) * 12);
}

export function occupied(data: DOMStringMap) {
  return data.speaking === "true" || !!(data.typing || data.greeting || data.running);
}

// The last row keeps the player's feet still while the hands move.
export function actionFrame(data: DOMStringMap, time: number, frame: number) {
  if (data.running) {
    const dy = data.running === "up" ? -1 : data.running === "down" ? 1 : 0;
    return strideFrame(time * 1.45, 1, dy);
  }
  if (data.greeting || data.reaction === "👋") return 100 + Math.floor(time * 7) % 4;
  if (data.typing && !data.reaction) return 96 + Math.floor(time * 6) % 4;
  return frame;
}

function ready(time: number) {
  return 88 + Math.floor((time * 4) % 8);
}

export function walk(layout: Layout, i: number, time: number) {
  const home = layout[i];
  const { legs, duration } = home.route;
  const t = time % duration;
  const leg = legs.find(l => t < l.start + l.rest + l.travel) ?? legs[legs.length - 1];
  const { dx, dy, length, facing, run } = leg;
  const elapsed = t - leg.start - leg.rest;
  // Ease into the first step and brake before planting the foot.
  const step = Math.max(0, elapsed / leg.travel);
  const ramp = .08;
  const progress = (step < ramp ? step ** 2 / (2 * ramp)
    : step > 1 - ramp ? 1 - ramp - (1 - step) ** 2 / (2 * ramp)
    : step - ramp / 2) / (1 - ramp);
  const x = home.x + leg.x + dx * progress;
  const y = home.y + leg.y + dy * progress;
  const strides = length / (home.size * (run ? .86 : .48));
  let frame = elapsed < 0 ? ready(time) : strideFrame(strides * progress, dx, dy, run);
  let ballX = x;
  let ballY = y + home.size * .39;
  const away = elapsed >= 0 && dy < -Math.abs(dx) * .9;
  let contact = false;
  let strike: Strike | undefined;
  let turn = elapsed < 0 && !home.solo ? home.inward : facing;
  if (home.solo) {
    // Start the ball before the first step, then let each touch roll ahead
    // and slow down until the foot catches up. End at rest at the next stop.
    const sinceKick = elapsed + .28;
    if (sinceKick >= -.45 && elapsed < 0) frame = 81 + Math.floor(sinceKick * 20);
    if (leg.shot && home.pitch) {
      const start = { x: home.x + leg.x, y: home.y + leg.y + home.size * .39 };
      const end = { x: start.x + dx, y: start.y + dy };
      if (elapsed < 0) turn = shotFacing(home.pitch, leg.shot, start, end) || facing;
      if (sinceKick >= 0) strike = { shot: leg.shot, seconds: sinceKick, start, end };
      contact = sinceKick >= 0 && sinceKick < .1;
    } else {
      const taps = Math.max(1, Math.round(length / (home.size * .54)));
      const phase = Math.max(0, sinceKick / (leg.travel + .28)) * taps;
      const fraction = phase % 1;
      const roll = (Math.floor(phase) + fraction * (1.86 - .86 * fraction)) / taps;
      ballX = home.x + leg.x + dx * roll;
      ballY = home.y + leg.y + dy * roll + home.size * .39;
      // Leave a little of the ball visible beside the far boot on the way up.
      if (away) ballX += facing * home.size * .13 * Math.sin(Math.PI * progress);
      contact = sinceKick >= 0 && fraction < .1;
    }
  }
  return { x, y, facing: turn, frame, ballX, ballY, contact, away, strike };
}

export function ballGroups(sizes: number[]) {
  let first = 0;
  return sizes.map((count, team) => {
    const group = {
      first, count, turn: 2.4 + team * .19, from: first, to: first, elapsed: 0, releasedAt: 0,
      lead: 0, passes: 0, flight: 0,
      spin: { row: 0, phase: 0 },
      clocks: Array.from({ length: count }, (_, i) => i * .73 + team * .4),
    };
    first += count;
    return group;
  });
}

type Team = ReturnType<typeof ballGroups>[number];

// Freeze only the local clocks of occupied players. A pass already in flight
// completes, but a new one waits for a free passer and receiver.
function advance(team: Team, dt: number, busy: Set<number>, shot?: Shot) {
  const { first, count, from } = team;
  const release = team.turn - 1.15;
  const turn = release + (shot ? flightTime : 1.15);
  if (count > 1) {
    if (team.elapsed < release) {
      team.to = from;
      for (let n = 1; n < count; n++) {
        const candidate = first + (from - first + n) % count;
        if (!busy.has(candidate)) {
          team.to = candidate;
          break;
        }
      }
    }
    if (team.elapsed >= release || (!busy.has(from) && team.to !== from)) {
      if (team.elapsed < release) team.releasedAt = team.clocks[from - first];
      team.elapsed += dt;
    }
    if (team.elapsed >= turn) {
      team.elapsed -= turn;
      team.from = team.to;
      team.passes++;
      team.lead = 0;
    }
  }
  team.clocks.forEach((time, j) => {
    const player = first + j;
    const planting = team.from !== team.to && player === team.from && Math.abs(team.elapsed - release) < .46;
    const receiving = player === team.to && team.elapsed > (shot ? release : turn - .26);
    if (!busy.has(player) && !planting && !receiving) team.clocks[j] = time + dt;
  });
}

export function stepTeam(layout: Layout, team: Team, dt: number, busy: Set<number>, radius = 0) {
  const { pitch } = layout[team.first];
  const shot = pitch && team.count > 1 && team.passes % 4 === 3
    ? (team.passes % 8 === 3 ? "goal" : "bank") : undefined;
  advance(team, dt, busy, shot);
  const poses = team.clocks.map((time, j) => {
    const i = team.first + j;
    const pose = walk(layout, i, time);
    if (busy.has(i)) pose.frame = 88;
    return pose;
  });
  const { from, to, count, turn, elapsed } = team;
  const a = poses[from - team.first];
  if (count === 1) {
    const kick = a.contact && !busy.has(from) ? from : -1;
    if (pitch && a.strike) {
      // The player can stop to chat after contact. The ball still travels
      // to the collection point and waits there until the player catches up.
      const { shot, start, end, seconds } = a.strike;
      team.flight = Math.max(seconds, team.flight ? team.flight + dt : 0);
      return { poses, kick, ...longShot(pitch, shot, start, end, team.flight, radius) };
    }
    team.flight = 0;
    return { poses, x: a.ballX, y: a.ballY, kick, lift: 0, inNet: false };
  }
  const b = poses[to - team.first];
  const sinceKick = elapsed - (turn - 1.15);
  // Set the ball on the passing side before the swing. Keep the release
  // point fixed even when the passer starts their next run.
  const side = (pitch && shot ? shotFacing(pitch, shot, a, b) : Math.sign(b.x - a.x)) || layout[from].inward;
  if (from !== to && sinceKick < 0 && !busy.has(from)) {
    const delta = side * .21 - team.lead;
    team.lead += Math.max(-dt * .85, Math.min(dt * .85, delta));
  }
  if (from !== to && !busy.has(from) && sinceKick >= -.45 && sinceKick < .35) {
    a.frame = 81 + Math.floor(sinceKick * 20);
    a.facing = side;
  }
  const origin = sinceKick >= 0 ? walk(layout, from, team.releasedAt) : a;
  const startX = origin.ballX + team.lead * layout[from].size;
  if (pitch && shot && sinceKick >= 0) {
    const start = { x: startX, y: origin.ballY };
    const end = { x: b.ballX, y: b.ballY };
    const ball = longShot(pitch, shot, start, end, sinceKick, radius);
    if (!busy.has(to)) {
      b.frame = ready(elapsed);
      b.facing = Math.sign(ball.x - b.x) || b.facing;
    }
    return { poses, kick: sinceKick < .15 && !busy.has(from) ? from : -1, ...ball };
  }
  if (elapsed > turn - .26 && !busy.has(to)) {
    b.frame = 88 + Math.floor((turn - elapsed) * 12);
    b.facing = Math.sign(a.x - b.x) || b.facing;
  }
  const t = Math.max(0, sinceKick / 1.15);
  const travel = t * (1.38 - .38 * t);
  return {
    poses,
    inNet: false,
    x: startX + (b.ballX - startX) * travel,
    y: origin.ballY + (b.ballY - origin.ballY) * travel,
    kick: sinceKick >= 0 && t < .19 && !busy.has(from) ? from : -1,
    lift: 4 * t * (1 - t) * layout[from].size * (from % 2 ? .23 : .08),
  };
}

// The turf is viewed from above. A ball at the far boot must pass
// underneath the silhouette, even while the actor is turning or speaking.
export function behindPlayer(layout: Layout, first: number, ball: ReturnType<typeof stepTeam>) {
  return ball.poses.some((pose, j) => {
    const size = layout[first + j].size;
    return Math.abs(pose.x - ball.x) < size * .45 &&
      ball.y <= pose.y + size * (pose.away ? .48 : .32);
  });
}

// The sheet has eight rolling axes. Traverse the same row backwards on
// return passes. Ground distance, not screen height during a lob, drives spin.
export function rollBall(spin: { phase: number; row: number }, dx: number, dy: number, diameter: number) {
  const distance = Math.hypot(dx, dy);
  if (distance > .001) {
    const axis = Math.round(Math.atan2(dy, dx) * 8 / Math.PI);
    spin.row = (axis + 8) % 8;
    const sign = axis === spin.row ? 1 : -1;
    spin.phase = (spin.phase + sign * distance / (Math.PI * diameter)) % 1;
  }
  return spin.row * 32 + Math.round((spin.phase + 1) * 32) % 32;
}
