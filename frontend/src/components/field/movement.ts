import { aim, approachAngle, onScreen, relative, retrieve, stance, startRetrieval, turnBy, type Pitch, type Shot, type Retrieval } from "./shots.ts";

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
  // The close-up has no goals. A deflected pass still needs ground friction
  // and a playable boundary while its owner runs to pick it up.
  const ground = pitch ?? {
    vertical: false, low: 0, high: width, sideLow: 0, sideHigh: height,
    frontLow: 0, frontHigh: width, netLow: 0, netHigh: width, goal: 0, halfMouth: -1,
  };
  // Choose one scale for the scene, including lone authors. A crowded
  // formation may reduce this limit for everyone, never enlarge a player.
  const formations = areas.map((area, team) => {
    const compact = area.h < 146;
    const multiline = area.h >= 170;
    const headroom = close ? 0 : multiline ? 100 : compact ? 38 : Math.min(74, area.h * 0.28 + 13);
    const spots = formation(groups[team], area.w, Math.max(1, area.h - headroom), close);
    return { area, spots, compact, multiline, headroom };
  });
  const size = Math.min(close ? 96 : 64, width * (close ? .19 : .16), height * (close ? .29 : .21),
    ...formations.map(({ spots }) => spots[0].size));
  return formations.flatMap(({ area, spots, compact, multiline, headroom }, team) => {
    return spots.map(({ x, y, reachX, reachY }, i) => {
      return {
        x: area.x + x,
        y: area.y + headroom / 2 + y,
        size,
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
        pitch, ground,
        solo: spots.length === 1,
        route: route(reachX, reachY, size, spots.length === 1, team * 3 + i, !!pitch),
      };
    });
  });
}

type Layout = ReturnType<typeof arrange>;

export type Box = { left: number; top: number; right: number; bottom: number };

// Work in the same local coordinates as the player. Only the bubble moves
// to make room at an edge, its pointer always aims back at the author.
export function placePreview(home: Layout[number], x: number, y: number, w: number, h: number,
  width: number, height: number, occupied: Box[] = []) {
  const gap = home.size / 2 + 10;
  const sideGap = home.size * .34 + 12;
  const { left, right } = home.preview!;
  const anchor = Math.max(w - right, Math.min(w / 2, left));
  const clamp = (n: number, max: number) => Math.max(0, Math.min(max, n));
  const column = clamp(x - anchor, width - w);
  const row = clamp(y - h / 2, height - h);
  function box(side: "above" | "below" | "left" | "right", left: number, top: number) {
    return { side, left, top, right: left + w, bottom: top + h };
  }
  const above = box("above", column, y - gap - h);
  const below = box("below", column, y + gap + 4);
  const east = box("right", x + sideGap, row);
  const west = box("left", x - sideGap - w, row);
  const sides = x < width / 2 ? [east, west] : [west, east];
  const nearSide = x - anchor < 0 || x - anchor + w > width;
  const options = nearSide ? [...sides, above, below] : [above, below, ...sides];
  const fits = options.filter(b => b.left >= 0 && b.right <= width && b.top >= 0 && b.bottom <= height);
  const overlaps = (b: Box, a: Box) => b.right + 3 > a.left && b.left < a.right + 3 &&
    b.bottom + 3 > a.top && b.top < a.bottom + 3;
  for (const b of fits) {
    const obstacle = occupied.find(a => overlaps(b, a));
    if (!obstacle) return b;
    // Slide a little before flipping, keeping the pointer on the straight
    // part of the edge. This leaves room for a player passing between calls.
    const horizontal = b.side === "above" || b.side === "below";
    const span = horizontal ? w : h;
    const pointer = horizontal ? x : y;
    const min = horizontal ? obstacle.left : obstacle.top;
    const max = horizontal ? obstacle.right : obstacle.bottom;
    const start = pointer < min ? min - 3 - span : max + 3;
    if (start < 0 || start + span > (horizontal ? width : height) ||
      pointer < start + 16 || pointer > start + span - 16) continue;
    const shifted = horizontal ? box(b.side, start, b.top) : box(b.side, b.left, start);
    if (!occupied.some(a => overlaps(shifted, a))) return shifted;
  }
  return fits[0] ?? (y < height / 2 ? below : above);
}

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
      : n === 1 || n === 3 ? "goal" : n === 0 || n === 6 ? "bank" : undefined;
    const travel = Math.max(run ? .34 : .55, length / (size * (run ? 1.16 : .53)));
    const rest = solo ? (n % 3 === 1 ? 1.26 : .84) + 1.2 : .36 + .18 * (n % 4);
    const start = duration;
    duration += rest + travel;
    return {
      x: x * rx * mirror, y: y * ry, dx, dy, length,
      start, rest, travel, run, shot, index: i, nextLeg: (i + 1) % path.length, facing: Math.sign(dx) || 1,
    };
  });
  return { legs, duration };
}

// 12 poses per stride, side / toward the camera / away from the camera.
// Walking starts at 36, shots at 72 (contact at 81), weight shifts at 88.
export function strideFrame(cycle: number, dx: number, dy: number, run = true) {
  const direction = Math.abs(dy) > Math.abs(dx) * .9 ? (dy > 0 ? 12 : 24) : 0;
  return (run ? 0 : 36) + direction + Math.floor((cycle % 1) * 12);
}

export function occupied(data: DOMStringMap) {
  return data.speaking === "true" || !!(data.typing || data.greeting || data.running);
}

// The phone and greeting poses keep both feet planted.
export function actionFrame(data: DOMStringMap, time: number, frame: number) {
  if (data.running) {
    const dy = data.running === "up" ? -1 : data.running === "down" ? 1 : 0;
    return strideFrame(time * 1.45, 1, dy);
  }
  if (data.greeting || data.reaction === "👋") return 100 + Math.floor(time * 7) % 4;
  if (data.typing && !data.reaction) return 96 + Math.floor(time * 6) % 4;
  return frame;
}

// Idle rows have planted boots and a subtle weight shift in each view.
function ready(time: number, dx: number, dy: number) {
  const first = Math.abs(dx) > Math.abs(dy) * 1.2 ? 104 : dy < 0 ? 112 : 88;
  return first + Math.floor((time * 4) % 8);
}

function swing(seconds: number, strong: boolean, dx: number, dy: number) {
  const vertical = Math.abs(dy) > Math.abs(dx) * .9;
  if (!strong) {
    const contact = !vertical ? 124 : dy < 0 ? 148 : 156;
    return contact + Math.max(-4, Math.min(3, Math.floor(seconds * 10)));
  }
  const contact = !vertical ? 81 : dy < 0 ? 137 : 169;
  return contact + Math.max(-9, Math.min(6, Math.floor(seconds * 20)));
}

// The kicking foot is on opposite sides in the front and rear views.
function kickFacing(dx: number, dy: number) {
  return Math.abs(dy) > Math.abs(dx) * .9
    ? Math.sign((dx - dy * .52) * dy) || -1
    : Math.sign(dx) || 1;
}

export function walk(layout: Layout, i: number, time: number, canShoot = true, arrival?: number) {
  const home = layout[i];
  const { legs, duration } = home.route;
  const t = time % duration;
  const leg = legs.find((_, j) => t < (legs[j + 1]?.start ?? duration))!;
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
  let frame = elapsed < 0 ? ready(time, dx, dy) : strideFrame(strides * progress, dx, dy, run);
  let ballX = x;
  let ballY = y + home.size * .39;
  let away = dy < -Math.abs(dx) * .9;
  let contact = false;
  let shotWindow = false;
  let strike: { shot: Shot; seconds: number; nextLeg: number } | undefined;
  let turn = elapsed < 0 && !home.solo ? home.inward : facing;
  const position = { x, y };
  let pivot = false;
  if (home.solo) {
    // Start the ball before the first step, then let each touch roll ahead
    // and slow down until the foot catches up. End at rest at the next stop.
    const sinceKick = elapsed + .28;
    shotWindow = !!leg.shot;
    const target = canShoot && leg.shot && home.pitch ? aim(home.pitch, leg.shot, { x, y: ballY }) : undefined;
    const previous = legs[(leg.index + legs.length - 1) % legs.length];
    const incoming = arrival ?? Math.atan2(previous.dy, previous.dx);
    const aimX = target ? target.x - x : dx;
    const aimY = target ? target.y - ballY : dy;
    const heading = Math.atan2(aimY, aimX);
    const arc = turnBy(incoming, heading);
    const remaining = Math.max(0, -sinceKick - .46) * Math.PI / 1.2;
    const angle = heading - Math.sign(arc) * Math.min(Math.abs(arc), remaining);
    stance(position, home.size, angle);
    if (elapsed < 0) {
      pivot = remaining > 0 && remaining < Math.abs(arc);
      turn = Math.sign(Math.cos(angle)) || facing;
      away = Math.sin(angle) < -.66;
      frame = pivot ? strideFrame((Math.abs(arc) - remaining) * .42, Math.cos(angle), Math.sin(angle), false)
        : ready(time, Math.cos(angle), Math.sin(angle));
    }
    if (sinceKick >= -.4 && elapsed < 0) {
      turn = kickFacing(aimX, aimY);
      frame = swing(sinceKick, !!target, aimX, aimY);
    }
    if (leg.shot && target) {
      if (sinceKick >= 0) strike = { shot: leg.shot, seconds: sinceKick, nextLeg: leg.nextLeg };
      contact = sinceKick >= 0 && sinceKick < .1;
    } else {
      const taps = Math.max(1, Math.round(length / (home.size * .54)));
      // Account for easing at both ends of the stride. The foot must
      // never overtake a light touch while the player brakes.
      const headStart = Math.max(0, Math.min(.28, sinceKick)) / (leg.travel + .28);
      const phase = (progress + (1 - progress) * headStart) * taps;
      const fraction = phase % 1;
      const roll = (Math.floor(phase) + fraction * (1.86 - .86 * fraction)) / taps;
      ballX = home.x + leg.x + dx * roll;
      ballY = home.y + leg.y + dy * roll + home.size * .39;
      contact = sinceKick >= 0 && fraction < .1;
    }
  }
  return { ...position, facing: turn, frame, ballX, ballY, contact, away, strike, shotWindow, pivot,
    direction: Math.atan2(dy, dx) };
}

export function ballGroups(sizes: number[]) {
  let first = 0;
  return sizes.map((count, team) => {
    const group = {
      first, count, turn: 2.4 + team * .19, from: first, to: first, elapsed: 0, releasedAt: 0,
      heading: undefined as number | undefined, incoming: undefined as number | undefined,
      reception: undefined as ReturnType<typeof relative> | undefined,
      passes: 0, shooting: undefined as boolean | undefined, retrieval: undefined as Retrieval | undefined,
      spin: { row: 0, phase: 0 },
      footing: Array.from({ length: count }, (_, i) => ({ angle: undefined as number | undefined, weight: i ? 0 : 1 })),
      clocks: Array.from({ length: count }, (_, i) => i * .73 + team * .4),
    };
    first += count;
    return group;
  });
}

type Team = ReturnType<typeof ballGroups>[number];
const flightTime = 1.15;

// Plant at the actual point of interception. The next pass starts here,
// even if the receiver has run a long way from their usual route.
export function receive(team: Team, player: number, ground: Pitch, feet: { x: number; y: number },
  ball: { x: number; y: number }) {
  team.reception = relative(ground, ball);
  team.from = team.to = player;
  team.heading = approachAngle(feet, ball);
  team.footing[player - team.first] = { angle: team.heading, weight: 1 };
  team.retrieval = undefined;
  team.shooting = undefined;
  team.elapsed = 0;
  team.passes++;
}

export function passProgress(team: Team) {
  const t = Math.max(0, (team.elapsed - (team.turn - flightTime)) / flightTime);
  return t * (1.38 - .38 * t);
}

// Freeze only the local clocks of occupied players. A pass already in flight
// completes, but a new one waits for a free passer and receiver.
function advance(team: Team, dt: number, busy: Set<number>, shot?: Shot) {
  const { first, count, from, turn } = team;
  const release = turn - flightTime;
  if (count > 1) {
    if (team.elapsed < release) {
      const previous = team.to;
      team.to = from;
      for (let n = 1; n < count; n++) {
        const candidate = first + (from - first + n) % count;
        if (!busy.has(candidate)) {
          team.to = candidate;
          break;
        }
      }
      if (!shot && previous !== team.to) team.elapsed = Math.min(team.elapsed, release - .46);
    }
    if (team.elapsed >= release || (!busy.has(from) && team.to !== from)) {
      if (team.elapsed < release) team.releasedAt = team.clocks[from - first];
      team.elapsed += dt;
    }
    if (team.elapsed >= turn) {
      team.elapsed -= turn;
      team.reception = undefined;
      team.from = team.to;
      team.passes++;
      team.heading = team.incoming;
    }
  }
  team.clocks.forEach((time, j) => {
    const player = first + j;
    const planting = count > 1 && player === team.from && team.elapsed < release + .4;
    const receiving = !shot && player === team.to && team.elapsed > turn - .26;
    if (!busy.has(player) && !planting && !receiving) team.clocks[j] = time + dt;
  });
}

// Only the player pursuing the loose ball leaves their route.
function chase(layout: Layout, team: Team, p: Pitch, poses: ReturnType<typeof walk>[],
  dt: number, busy: Set<number>, radius: number) {
  const state = team.retrieval!;
  const home = layout[team.from];
  const actor = poses[team.from - team.first];
  const next = state.nextLeg === undefined ? undefined : home.route.legs[state.nextLeg];
  const destination = next
    ? { x: home.x + next.x, y: home.y + next.y + home.size * .39 }
    : { x: actor.x, y: actor.y + home.size * .39 };
  const held = busy.has(team.from);
  const { feet, ball, dx, dy, running, moving, done } =
    retrieve(p, state, destination, home.size, radius, dt, held);
  actor.x = feet.x;
  actor.y = feet.y - home.size * .39;
  actor.away = dy < -Math.abs(dx) * .9;
  actor.facing = Math.sign(dx) || actor.facing;
  if (held) actor.frame = 88;
  else if (state.collected && state.ball.inNet && state.pause > 0) {
    actor.facing = kickFacing(dx, dy);
    actor.frame = swing(.16 - state.pause, false, dx, dy);
  } else if (state.elapsed < .35) {
    const target = onScreen(p, state.target);
    actor.frame = swing(state.elapsed, true, target.x - feet.x, target.y - feet.y);
    actor.facing = kickFacing(target.x - feet.x, target.y - feet.y);
  } else {
    actor.frame = moving ? strideFrame(state.strides, dx, dy, running) : ready(state.elapsed, dx, dy);
  }
  if (done) {
    team.heading = state.returnAngle;
    if (next) team.clocks[0] = next.start;
    team.retrieval = undefined;
    team.shooting = undefined;
    team.elapsed = 0;
    team.to = team.from;
    team.passes++;
  }
  return { poses, kick: !held && state.elapsed < .1 ? team.from : -1, ...ball };
}

export function stepTeam(layout: Layout, team: Team, dt: number, busy: Set<number>, radius = 0, clear = true,
  last?: { x: number; y: number; poses: { x: number; y: number }[] }) {
  const { pitch } = layout[team.first];
  // Commit to a short or long kick before winding up. A team that
  // missed its window completes a normal touch, even if the net clears.
  const canShoot = team.shooting ?? clear;
  const scheduled = pitch && !team.reception && team.count > 1 && team.passes % 4 === 3;
  const shot = canShoot && scheduled
    ? (team.passes % 8 === 3 ? "goal" : "bank") : undefined;
  if (team.retrieval) {
    team.clocks.forEach((time, j) => {
      const i = team.first + j;
      if (i !== team.from && !busy.has(i)) team.clocks[j] = time + dt;
    });
  } else advance(team, dt, busy, shot);
  const poses = team.clocks.map((time, j) => {
    const i = team.first + j;
    const pose = walk(layout, i, time, canShoot, team.count === 1 ? team.heading : undefined);
    if (busy.has(i)) pose.frame = 88;
    return pose;
  });
  const { from, to, count, turn, elapsed } = team;
  if (team.retrieval) return chase(layout, team, layout[team.first].ground, poses, dt, busy, radius);
  const a = poses[from - team.first];
  // A sidestep can shift the release point. Start at the actual ball and
  // boots from the last planted frame, including when aiming across halfway.
  function strikeBall(kind: Shot, x: number, y: number, nextLeg?: number) {
    const owner = last?.poses[from - team.first] ?? a;
    const feet = { x: owner.x, y: owner.y + layout[from].size * .39 };
    team.retrieval = startRetrieval(pitch, kind, feet, last ?? { x, y }, nextLeg);
  }
  const release = turn - flightTime;
  const sinceKick = elapsed - release;
  const preparing = count === 1 ? a.shotWindow : scheduled;
  team.shooting = preparing ? canShoot : undefined;
  if (count === 1) {
    if (a.contact) team.heading = undefined;
    const kick = a.contact && !busy.has(from) ? from : -1;
    if (pitch && a.strike) {
      strikeBall(a.strike.shot, a.ballX, a.ballY, a.strike.nextLeg);
      return chase(layout, team, pitch, poses, a.strike.seconds, busy, radius);
    }
    return { poses, x: a.ballX, y: a.ballY, kick, lift: 0, inNet: false };
  }
  const b = poses[to - team.first];
  // Keep the release point fixed even when the passer starts their next run.
  const origin = sinceKick >= 0 ? walk(layout, from, team.releasedAt) : a;
  const start = team.reception ? onScreen(layout[from].ground, team.reception) : { x: origin.ballX, y: origin.ballY };
  if (team.reception && sinceKick < .4) {
    a.x = a.ballX = start.x;
    a.ballY = start.y;
    a.y = start.y - layout[from].size * .39;
  }
  const target = pitch && shot ? aim(pitch, shot, start) : { x: b.ballX, y: b.ballY };
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const heading = Math.atan2(dy, dx);
  const size = layout[from].size;
  team.heading ??= a.direction;
  if (from !== to && !busy.has(from) && sinceKick < -.45 && (!team.reception || elapsed > .15)) {
    const arc = turnBy(team.heading, heading);
    const step = Math.min(Math.abs(arc), dt * 4.6);
    team.heading += Math.sign(arc) * step;
    a.pivot = Math.abs(arc) - step > .001;
    // A receiver can change while the passer is turning. Delay the swing
    // until the plant foot is on the right side of the new passing lane.
    if (a.pivot) team.elapsed = Math.min(elapsed, release - .46);
  }
  const angle = team.heading;
  const receiving = !shot && elapsed > turn - .45;
  if (receiving) team.incoming = Math.atan2(-dy, -dx);
  // The pass clock keeps running through a gesture. Freeze each player's
  // support step independently and let it finish when they are free again.
  team.footing.forEach((foot, j) => {
    const i = team.first + j;
    const targetAngle = i === from && sinceKick < .4 ? angle : i === to && receiving ? team.incoming : undefined;
    if (!busy.has(i)) {
      if (targetAngle !== undefined) {
        foot.angle = targetAngle;
        foot.weight = Math.min(1, foot.weight + dt / .3);
      } else foot.weight = Math.max(0, foot.weight - dt / .4);
    } else if (foot.weight && foot.angle === undefined) foot.angle = angle;
    if (foot.weight && foot.angle !== undefined) stance(poses[j], layout[i].size, foot.angle, foot.weight);
  });
  if (!busy.has(from) && sinceKick < .35) {
    a.facing = Math.sign(Math.cos(angle)) || layout[from].inward;
    a.away = Math.sin(angle) < -.66;
    if (a.pivot) a.frame = strideFrame(elapsed * 1.9, Math.cos(angle), Math.sin(angle), false);
    else if (from !== to && sinceKick >= -.45) {
      a.facing = kickFacing(Math.cos(angle), Math.sin(angle));
      a.frame = swing(sinceKick, !!shot || Math.hypot(dx, dy) > size * 2, Math.cos(angle), Math.sin(angle));
    } else a.frame = ready(elapsed, Math.cos(angle), Math.sin(angle));
  }
  if (pitch && shot && sinceKick >= 0) {
    strikeBall(shot, start.x, start.y);
    return chase(layout, team, pitch, poses, sinceKick, busy, radius);
  }
  if (receiving && !busy.has(to) && elapsed > turn - .26) {
    b.frame = ready(elapsed, -dx, -dy);
    b.facing = Math.sign(-dx) || b.facing;
    b.away = -dy < -Math.abs(dx) * .9;
  }
  const t = Math.max(0, sinceKick / flightTime);
  const travel = passProgress(team);
  return {
    poses,
    inNet: false,
    x: start.x + (b.ballX - start.x) * travel,
    y: start.y + (b.ballY - start.y) * travel,
    kick: sinceKick >= 0 && t < .19 && !busy.has(from) ? from : -1,
    lift: 4 * t * (1 - t) * layout[from].size * (from % 2 ? .23 : .08),
  };
}

// The turf is viewed from above. A ball at the far boot must pass
// underneath the silhouette, even while the actor is turning or speaking.
export function behindPlayer(layout: Layout, first: number, ball: ReturnType<typeof stepTeam>, poses = ball.poses) {
  return poses.some((pose, j) => {
    const size = layout[first + j].size;
    return Math.abs(pose.x - ball.x) < size * .45 && ball.y > pose.y - size * .55 &&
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
