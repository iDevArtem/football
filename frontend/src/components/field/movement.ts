import { aim, approachAngle, chip, contactReach, finishFor, onScreen, relative, retrieve, stance, startRetrieval, turnBy, type Finish, type Pitch, type Shot, type Retrieval } from "./shots.ts";
import { carryTarget, findRun, gain, goalView, leadRun, passingLane, reboundRun, runStep, shootingStep, stopReboundRun, type Run } from "./support.ts";
import type { Keeper } from "./keepers.ts";
import { practice } from "./practice.ts";
import { counter, openFinish, squareTime, type Counter, type Outlet } from "./attack.ts";
import { crossLift, crossSlope, headerTarget, type Jump } from "./headers.ts";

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

export function arrange(groups: number[], width: number, height: number, close = false, pitch?: Pitch,
  keepers: number[] = [], bubbles = !close) {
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
    const headroom = !bubbles ? 0 : multiline ? 100 : compact ? 38 : Math.min(74, area.h * 0.28 + 13);
    const spots = formation(groups[team], area.w, Math.max(1, area.h - headroom), close);
    return { area, spots, compact, multiline, headroom };
  });
  const size = Math.min(close ? 96 : 64, width * (close ? .19 : .16), height * (close ? .29 : .21),
    ...formations.map(({ spots }) => spots[0].size));
  const layout = formations.flatMap(({ area, spots, compact, multiline, headroom }, team) => {
    // Keep support runs below the invitation and clear of both goal frames.
    const left = Math.max(area.x - area.w / 2, ground.vertical ? ground.sideLow : ground.frontLow) + size * .36;
    const right = Math.min(area.x + area.w / 2, ground.vertical ? ground.sideHigh : ground.frontHigh) - size * .36;
    const top = area.y - area.h / 2 + headroom + size * .89;
    const bottom = Math.min(area.y + area.h / 2, ground.vertical ? ground.frontHigh : ground.sideHigh) - size * .19;
    const zone = { x: left, y: top, w: Math.max(1, right - left), h: Math.max(1, bottom - top) };
    return spots.map(({ x, y, reachX, reachY }, i) => {
      return {
        x: area.x + x,
        y: area.y + headroom / 2 + y,
        size,
        preview:
          bubbles && i === 0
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
        pitch, ground, zone,
        keeper: undefined as Keeper,
        solo: spots.length === 1,
        route: route(reachX, reachY, size, spots.length === 1, team * 3 + i, !!pitch),
      };
    });
  });
  if (pitch && !close && keepers.length) {
    const depth = (i: number) => relative(pitch, { x: layout[i].x, y: layout[i].y + size * .39 }).a;
    const slots = [...keepers].sort((a, b) => depth(a) - depth(b));
    slots.forEach((i, j) => {
      const sign = (slots.length === 1 ? depth(i) < .5 : j === 0) ? 1 : -1;
      layout[i].keeper = { sign, clock: 0, recovery: 0 };
    });
    if (slots.length === 1) {
      const field = { ...pitch, soleKeeper: layout[slots[0]].keeper };
      for (const home of layout) home.pitch = home.ground = field;
    }
  }
  return layout;
}

type Layout = ReturnType<typeof arrange>;

export type Box = { left: number; top: number; right: number; bottom: number; keeper?: boolean };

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
  // In a crowd, keep the save visible even if two labels have to overlap.
  return fits.find(b => !occupied.some(a => a.keeper && overlaps(b, a)))
    ?? fits[0] ?? (y < height / 2 ? below : above);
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

export function swing(seconds: number, strong: boolean, dx: number, dy: number) {
  const vertical = Math.abs(dy) > Math.abs(dx) * .9;
  if (!strong) {
    const contact = !vertical ? 124 : dy < 0 ? 148 : 156;
    return contact + Math.max(-4, Math.min(3, Math.floor(seconds * 10)));
  }
  const contact = !vertical ? 81 : dy < 0 ? 137 : 169;
  return contact + Math.max(-9, Math.min(6, Math.floor(seconds * 20)));
}

// The kicking foot is on opposite sides in the front and rear views.
export function kickFacing(dx: number, dy: number) {
  return Math.abs(dy) > Math.abs(dx) * .9
    ? Math.sign((dx - dy * .52) * dy) || -1
    : Math.sign(dx) || 1;
}

export function walk(layout: Layout, i: number, time: number, canShoot = true, arrival?: number, finish?: Finish) {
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
    const positionOnPitch = { x, y: ballY };
    shotWindow = !!leg.shot && (!home.pitch?.soleKeeper || (leg.shot === "goal" &&
      goalView(home.pitch, positionOnPitch, [], i, home.size * .3, finish).inRange));
    const target = canShoot && shotWindow && home.pitch ? aim(home.pitch, leg.shot, positionOnPitch, finish) : undefined;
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
      const power = leg.shot === "goal" && target ? finish?.power ?? 1 : 1;
      frame = swing(sinceKick * power, !!target, aimX, aimY);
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

export function ballGroups(sizes: number[], roster?: { key: string }[]) {
  let first = 0;
  return sizes.map((count, team) => {
    const group = {
      practice: practice(first, count, roster),
      first, count, turn: 2.4 + team * .19, from: first, to: first, elapsed: 0, releasedAt: 0,
      meetAt: 0, scanIn: 0, lastPasser: -1, covered: 0,
      lastTarget: Array<number>(count).fill(-1),
      runs: Array<Run | undefined>(count).fill(undefined),
      loft: false, jump: undefined as Jump | undefined,
      redirect: undefined as { kind: "pass"; to: number; angle: number } |
        { kind: "shot"; angle: number; side: number; volley: boolean } | undefined,
      quick: false, restarting: false, finish: finishFor(2 + team * 7),
      counter: undefined as Counter | undefined,
      restartTouch: undefined as ReturnType<typeof relative> | undefined,
      sidestep: undefined as "moving" | "tried" | undefined,
      lastStrike: undefined as ReturnType<typeof relative> | undefined,
      carry: undefined as { start: ReturnType<typeof relative>; end: ReturnType<typeof relative>; progress: number } | undefined,
      heading: undefined as number | undefined, incoming: undefined as number | undefined,
      reception: undefined as ReturnType<typeof relative> | undefined,
      passes: 0, shooting: undefined as boolean | undefined, supportingShot: false, retrieval: undefined as Retrieval | undefined,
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
const windup = .5;
const settleTime = .26;
const readTime = .4;
const volleyHeight = .15;
const touchTime = .64;

// Keep the release point on the same clock for a quick square pass.
function flight(team: Team) {
  return team.counter?.kind === "square" ? squareTime : flightTime;
}
type Point = { x: number; y: number };

// If the pass went elsewhere, rejoin the formation after a short wait.
// Aim at a fixed point on the normal route so the player never snaps back.
function rejoin(home: Layout[number], run: Run) {
  const start = run.start + run.duration + (run.hold ?? 1);
  const end = runStep(home, run, start);
  const distance = Math.hypot(end.x - home.x, end.y - home.y - home.size * .39);
  return { start, end, resume: start + .65 + distance / (home.size * 1.25) };
}

function teamPose(layout: Layout, team: Team, i: number, time: number) {
  const run = team.runs[i - team.first];
  if (!run) return walk(layout, i, time);
  const { size } = layout[i];
  let step = runStep(layout[i], run, time);
  if (time > run.start + run.duration) {
    const { start, end, resume } = rejoin(layout[i], run);
    if (time >= resume) return walk(layout, i, time);
    if (time > start) {
      const pose = walk(layout, i, resume);
      const dx = pose.ballX - end.x, dy = pose.ballY - end.y;
      const t = (time - start) / (resume - start);
      step = { x: end.x + dx * t, y: end.y + dy * t, dx, dy, t, moving: true };
    }
  }
  const { x, y, dx, dy, t, moving } = step;
  const direction = moving ? Math.atan2(dy, dx) : run.facing;
  const strides = t * Math.hypot(dx, dy) / (size * .86);
  return {
    x, y: y - size * .39, ballX: x, ballY: y, direction,
    facing: Math.sign(Math.cos(direction)) || 1, away: Math.sin(direction) < -.66,
    frame: moving ? strideFrame(strides, dx, dy) : ready(time, Math.cos(direction), Math.sin(direction)),
    contact: false, strike: undefined, shotWindow: false, pivot: false,
  };
}

// Follow the receiver's route through the wind-up and the flight. A runner
// can finish their current run, but should not turn back before the catch.
function meetingTime(layout: Layout, team: Team, index: number, delay: number, durationInAir = flight(team)) {
  const lead = durationInAir - settleTime;
  const { legs, duration } = layout[index].route;
  const kick = team.clocks[index - team.first] + delay;
  const run = team.runs[index - team.first];
  if (run) {
    const { start, resume } = rejoin(layout[index], run);
    if (kick < start) return Math.max(kick, Math.min(kick + lead, run.start + run.duration));
    if (kick < resume) return Math.min(resume, kick + lead);
  }
  const local = kick % duration;
  const leg = legs.find((_, j) => local < (legs[j + 1]?.start ?? duration))!;
  const stop = leg.start + leg.rest + leg.travel;
  const runTime = local >= leg.start + leg.rest ? Math.max(0, stop - local) : Infinity;
  return kick + Math.min(lead, runTime);
}

function bootsOnField(layout: Layout, team: Team, field?: Point[]) {
  if (field) return field.map((p, i) => ({ x: p.x, y: p.y + layout[i].size * .39, keeper: !!layout[i].keeper }));
  return layout.map((p, i) => i >= team.first && i < team.first + team.count
    ? routePoint(layout, team, i, team.clocks[i - team.first]) : { x: p.x, y: p.y + p.size * .39 });
}

function groupShot(layout: Layout, team: Team, busy: Set<number>, radius: number, ball?: Point,
  field?: Point[]): Shot | { start: Point; end: Point } | undefined {
  const { from, first, lastStrike } = team;
  const { pitch, size } = layout[from];
  if (!pitch || team.carry) return;
  const point = ball ?? (team.reception ? onScreen(pitch, team.reception)
    : routePoint(layout, team, from, team.clocks[from - first]));
  // After fetching a shot, don't repeat it from exactly the same spot.
  if (lastStrike) {
    const last = onScreen(pitch, lastStrike);
    if (Math.hypot(point.x - last.x, point.y - last.y) < size * .7) return;
  }
  const boots = bootsOnField(layout, team, field);
  const clearance = contactReach(size, radius) + size * .08;
  const view = goalView(pitch, point, boots, from, clearance, team.finish);
  if (team.restarting && !team.sidestep) {
    // Walking out of the net isn't a chance to score straight back into it.
    // Judge the last controlled touch, not a pivot towards a possible pass.
    if (!team.restartTouch) return;
    const start = onScreen(pitch, team.restartTouch);
    const dx = point.x - start.x, dy = point.y - start.y;
    const forward = dx * (view.target.x - point.x) + dy * (view.target.y - point.y);
    if (forward < 0) return;
  }
  if (view.open) {
    if (team.practice.styles[from - first] === "playmaker" && view.quality < .6 &&
        !team.shooting && !team.sidestep && !team.restarting) {
      // Look for a clearly better finish on the existing pass scan clock.
      if (team.to !== from && team.scanIn > 0) return;
      const delay = team.turn - flightTime - team.elapsed;
      if (chooseReceiver(layout, team, busy, delay, radius, point, field) !== from) return;
    }
    return "goal";
  }
  if (view.blocked && view.inRange && !team.sidestep && (team.shooting || team.scanIn <= 0)) {
    const step = shootingStep(pitch, point, boots, from, size, clearance, team.finish);
    if (step) {
      // Prefer an open partner if the extra touch gains little. Include
      // time to plant again when the block arrives during the swing.
      const delay = Math.max(.46, team.turn - flightTime - team.elapsed);
      const lane = passingLane(boots, size, clearance, from, point);
      for (let i = first; i < first + team.count; i++) {
        if (i === from || busy.has(i)) continue;
        const end = routePoint(layout, team, i, meetingTime(layout, team, i, delay));
        if (!Number.isFinite(lane(i, end))) continue;
        const alternative = goalView(pitch, end, boots, i, clearance, team.finish);
        if (alternative.open && alternative.quality + .05 >= step.quality) return;
      }
      return { start: point, end: step.end };
    }
  }
  if (team.restarting || team.sidestep || pitch.soleKeeper) return;
  // A wide player can play off the board when the angle is poor. Never
  // use the board to force a shot through a crowded goal lane.
  if (!view.blocked && view.offset > (pitch.sideHigh - pitch.sideLow) * .26) {
    const lane = passingLane(boots, size, clearance, from, point);
    if (Number.isFinite(lane(-1, aim(pitch, "bank", point)))) return "bank";
  }
}

function reboundOptions(layout: Layout, team: Team, busy: Set<number>, radius: number,
  source: Point, target: Point, boots: Point[], seconds: number) {
  const { first, from, clocks } = team;
  const { ground, size } = layout[from];
  const clearance = contactReach(size, radius) + size * .08;
  const options = clocks.flatMap((start, j) => {
    const i = first + j;
    if (i === from || busy.has(i)) return [];
    const option = reboundRun(ground, boots, i, size, source, target, clearance, start, seconds,
      team.sidestep === "moving");
    return option ? [{ ...option, j }] : [];
  });
  return options.sort((a, b) => a.distance - b.distance);
}

// Reserve at most one runner per side. Everyone else stays available for
// a pass if the shot is cancelled or the rebound needs controlling.
function attackRebound(layout: Layout, team: Team, busy: Set<number>, radius: number,
  source: Point, target: Point, boots: Point[], delay: number) {
  const taken = new Set<number>();
  for (const { j, side, run } of reboundOptions(layout, team, busy, radius, source, target, boots, delay + .45)) {
    if (taken.has(side)) continue;
    team.runs[j] = run;
    taken.add(side);
  }
}

// The carrier can still pass from the new angle. Pair a run to the post
// with a separate outlet, keeping both paths clear of the moving ball.
function supportSidestep(layout: Layout, team: Team, busy: Set<number>, radius: number, source: Point, field?: Point[]) {
  const { first, from, clocks, runs } = team;
  const { ground, size, zone } = layout[from];
  const boots = bootsOnField(layout, team, field);
  const target = aim(ground, "goal", source, team.finish);
  const clearance = contactReach(size, radius) + size * .08;
  const delay = touchTime + team.turn - flightTime;
  const options = reboundOptions(layout, team, busy, radius, source, target, [...boots, source], delay + .45);
  const origin = boots[from];
  boots[from] = source;
  // Try the closest runner first, then swap roles if their path blocks
  // the pass. With one available teammate, prefer the passing option.
  for (const runner of [...options, undefined]) {
    const occupied = boots.slice();
    if (runner) {
      const { run, j } = runner;
      occupied.push(runStep(layout[first + j], run, run.start + run.travel / 2),
        runStep(layout[first + j], run, run.start + run.travel));
    }
    const lane = passingLane(occupied, size, clearance, from, source);
    const obstacles = [...occupied, origin];
    let best: { j: number; run: Run; score: number } | undefined;
    for (let j = 0; j < clocks.length; j++) {
      const i = first + j;
      if (i === from || j === runner?.j || busy.has(i)) continue;
      const run = findRun(obstacles, size, zone, i, source, lane, clocks[j], delay, target);
      if (!run) continue;
      const score = lane(i, runStep(layout[i], run, run.start + run.duration));
      if (!best || score > best.score) best = { j, run, score };
    }
    if (!best) continue;
    runs[best.j] = { ...best.run, duration: best.run.travel, hold: team.turn };
    if (runner) runs[runner.j] = { ...runner.run, hold: team.turn };
    return;
  }
  if (options.length) runs[options[0].j] = { ...options[0].run, hold: team.turn };
}

function chooseReceiver(layout: Layout, team: Team, busy: Set<number>, delay: number, radius: number,
  ball?: Point, field?: Point[], incoming?: number) {
  const { first, from, count } = team;
  const { size, ground, pitch } = layout[from];
  const start = ball ?? (team.reception ? onScreen(ground, team.reception) : routePoint(layout, team, from, team.clocks[from - first]));
  const boots = bootsOnField(layout, team, field);
  const clearance = contactReach(size, radius) + size * .08;
  const lane = passingLane(boots, size, clearance, from, start);
  const current = pitch && goalView(pitch, start, boots, from, clearance, team.finish);
  const blocked = current?.blocked;
  const style = team.practice.styles[from - first];
  const dribble = style === "dribbler" && team.practice.dribbled !== team.passes && !team.restarting &&
    !team.sidestep && !current?.inRange && team.covered < 1.15;
  let best = -Infinity;
  let chosen = from;
  for (let j = 0; j < count; j++) {
    const i = first + j;
    if (i === from || busy.has(i)) continue;
    const at = meetingTime(layout, team, i, delay);
    const end = routePoint(layout, team, i, at);
    const space = lane(i, end);
    if (!Number.isFinite(space)) continue;
    const atKick = teamPose(layout, team, i, team.clocks[j] + delay);
    const running = atKick.frame < 36 && at > team.clocks[j] + delay + .1;
    let canRedirect = true;
    if (incoming !== undefined) {
      // Don't play through the standing leg or force a blind backheel.
      const angle = Math.atan2(end.y - start.y, end.x - start.x);
      canRedirect = Math.abs(turnBy(incoming, angle)) <= Math.PI / 2 &&
        Math.hypot(end.x - atKick.ballX, end.y - atKick.ballY) >= size * .16;
      if (!canRedirect && !blocked) continue;
    }
    const view = pitch && goalView(pitch, end, boots, i, clearance, team.finish);
    if (style === "playmaker" && current?.open && (!view.open || view.quality < current.quality + .12)) continue;
    if (dribble && !view?.open) continue;
    const progress = current?.approach ? gain(start, end, current.approach) / size : 0;
    // A sideways return pass that gains no angle just repeats the same
    // combination. Take a touch infield while the partner moves forward.
    if (current?.approach && !view.open && progress < .25) continue;
    if (i === team.to && delay <= .45 && !blocked) return i;
    // Among similarly open options favour a run or a new combination.
    const run = team.runs[j];
    const offering = run && team.clocks[j] + delay < run.start + run.duration;
    const lead = style === "playmaker" ? .65 : .32;
    const combination = space + progress * .3 + (running ? lead : 0) - (i === team.lastPasser && !offering ? .16 : 0)
      - (i === team.lastTarget[from - first] ? .48 : 0) + (i === team.to ? .08 : 0);
    // Compare the view from the receiving point, not from the start of
    // the run. An open finish takes priority over rotating the passer.
    const score = !view ? combination : blocked
      ? (view.open ? 3 : view.blocked ? -1 : 0) + view.quality + combination * .15
      : combination + (view.open ? .65 : 0);
    if (score > best) {
      // Trap and turn if the best outlet needs a controlled pass.
      chosen = canRedirect ? i : from;
      best = score;
    }
  }
  return chosen;
}

// Look up before the ball arrives. Project a new possession without
// changing the current flight, then recheck the same lane at contact.
function firstTouch(layout: Layout, team: Team, busy: Set<number>, delay: number, radius: number, field?: Point[], clear = false) {
  const { first, from, to, clocks } = team;
  if (busy.has(to)) return;
  const point = routePoint(layout, team, to, team.meetAt);
  const { pitch, size } = layout[to];
  const origin = team.reception ? onScreen(layout[from].ground, team.reception)
    : routePoint(layout, team, from, team.releasedAt);
  const incoming = Math.atan2(origin.y - point.y, origin.x - point.x);
  if (pitch) {
    const boots = bootsOnField(layout, team, field);
    const view = goalView(pitch, point, boots, to, contactReach(size, radius) + size * .08, team.finish);
    if (view.open) {
      const angle = Math.atan2(view.target.y - point.y, view.target.x - point.x);
      const arc = turnBy(angle, incoming);
      // Open the hips towards a cutback. A pass from behind the standing
      // leg needs a control touch before the player can turn and shoot.
      if (clear && field && Math.cos(arc) > -.55) {
        return { kind: "shot" as const, angle, side: Math.sign(arc) || 1,
          volley: isCross(pitch, point.x - origin.x, point.y - origin.y, size) };
      }
      return;
    }
  }
  const runs = team.runs.map((run, j) => leadRun(run, clocks[j] + delay));
  const next = { ...team, runs, from: to, to: team.redirect?.kind === "pass" ? team.redirect.to : to, lastPasser: from };
  const player = chooseReceiver(layout, next, busy, delay, radius, point, field, incoming);
  if (player === to) return;
  const at = meetingTime(layout, next, player, delay);
  const end = routePoint(layout, next, player, at);
  const angle = Math.atan2(end.y - point.y, end.x - point.x);
  return { kind: "pass" as const, to: player, angle, at, run: runs[player - first] };
}

function isCross(pitch: Pitch, dx: number, dy: number, size: number) {
  return Math.abs(pitch.vertical ? dx : dy) > size * 2;
}

function routePoint(layout: Layout, team: Team, player: number, time: number) {
  const pose = teamPose(layout, team, player, time);
  return { x: pose.ballX, y: pose.ballY };
}

// Run off the next ball holder. The passer goes first, then a teammate
// with a poor passing angle can open a second option in a different lane.
function offerSupport(layout: Layout, team: Team, busy: Set<number>, radius: number, source: Point,
  afterKick: boolean, field?: Point[]) {
  const { first, from, to, clocks, runs } = team;
  const { zone, ground, size, pitch } = layout[from];
  const boots = bootsOnField(layout, team, field);
  boots[to] = source;
  const clearance = contactReach(size, radius) + size * .08;
  const lane = passingLane(boots, size, clearance, to, source);
  const view = pitch && (afterKick || pitch.soleKeeper) ? goalView(pitch, source, boots, to, clearance, team.finish) : undefined;
  const goal = afterKick && view?.open ? view.target : undefined;
  const duration = afterKick ? team.turn - .4 + flightTime - settleTime : team.turn - settleTime;
  if (afterKick && !busy.has(from)) {
    const j = from - first;
    // Replacing the old route must preserve the exact release point even
    // while the support foot is still returning from its planted stance.
    boots[from] = team.reception ? onScreen(ground, team.reception) : routePoint(layout, team, from, team.releasedAt);
    const run = findRun(boots, size, zone, from, source, lane, clocks[j], duration, goal, view?.approach);
    if (run) {
      runs[j] = run;
      // Reserve the return lane's endpoint during this planning step.
      boots.push(runStep(layout[from], run, run.start + duration));
    }
  }
  const options: { i: number; score: number }[] = [];
  for (let j = 0; j < clocks.length; j++) {
    const i = first + j;
    const run = runs[j];
    if (i === to || i === from || busy.has(i) || (run && clocks[j] < run.start + run.duration)) continue;
    options.push({ i, score: lane(i, boots[i]) });
  }
  options.sort((a, b) => a.score - b.score);
  for (const { i } of options.slice(0, 3)) {
    const j = i - first;
    const run = findRun(boots, size, zone, i, source, lane, clocks[j], duration, goal, view?.approach);
    if (!run) continue;
    runs[j] = run;
    break;
  }
}

// Walk the ball just clear of the goal. Plan all outlets from that spot,
// reserving each destination before looking for the next one.
export function prepareRestart(layout: Layout, team: Team, ball: Point, poses: Point[], busy: Set<number>, radius: number) {
  const { ground, size } = layout[team.from];
  const { vertical, low, high, frontLow, frontHigh } = ground;
  const near = (vertical ? ball.y : ball.x) < (low + high) / 2;
  const depth = near ? frontLow + size * 1.15 : frontHigh - size * 1.15;
  const source = vertical ? { x: ball.x, y: depth } : { x: depth, y: ball.y };
  team.retrieval!.restart = relative(ground, source);
  team.runs = team.runs.map((run, j) => stopReboundRun(run, team.clocks[j]));
  openForRestart(layout, team, source, busy, radius, poses);
}

function openForRestart(layout: Layout, team: Team, source: Point, busy: Set<number>, radius: number, field?: Point[]) {
  const { from, first, clocks, runs } = team;
  const { zone, size } = layout[from];
  const boots = bootsOnField(layout, team, field);
  const lane = passingLane(boots, size, contactReach(size, radius) + size * .08, from, source);
  clocks.forEach((time, j) => {
    const player = first + j;
    if (player === from || busy.has(player)) return;
    // Keep a useful run in progress, but leave a marked position as
    // soon as the next touch offers a different passing angle.
    const current = runs[j];
    if (team.restarting && current && time < current.start + current.duration) {
      const end = runStep(layout[player], current, current.start + current.duration);
      if (Number.isFinite(lane(player, end))) {
        boots.push(end);
        return;
      }
    }
    const run = findRun(boots, size, zone, player, source, lane, time, 2);
    if (!run) return;
    run.duration = run.travel;
    run.hold = team.turn;
    runs[j] = run;
    boots.push(runStep(layout[player], run, time + run.duration));
  });
}

// Trap first, pivot around the stationary ball, then take a short touch.
// The ball rolls ahead of the boot and slows until the next step catches it.
function makeSpace(layout: Layout, team: Team, dt: number, field?: Point[]) {
  const { first, from } = team;
  const { size, ground, zone } = layout[from];
  if (!team.carry) {
    const ball = team.reception ? onScreen(ground, team.reception)
      : routePoint(layout, team, from, team.clocks[from - first]);
    const boots = bootsOnField(layout, team, field);
    const approach = ground.soleKeeper && goalView(ground, ball, boots, from, size * .3, team.finish).approach;
    const end = carryTarget(boots, size, zone, from, ball, team.heading,
      team.restarting || approach ? ground : undefined, approach);
    if (!end) return;
    // A late block cancels the old swing. Leave time to plant again.
    team.elapsed = 0;
    team.carry = { start: relative(ground, ball), end: relative(ground, end), progress: 0 };
  }
  const touch = team.carry;
  const start = onScreen(ground, touch.start), end = onScreen(ground, touch.end);
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  team.heading ??= angle;
  const arc = turnBy(team.heading, angle);
  const rounding = team.counter?.kind === "round";
  const pivot = dt * (rounding ? 7 : 4.6);
  team.heading += Math.sign(arc) * Math.min(Math.abs(arc), pivot);
  if (Math.abs(arc) > pivot) return;
  const duration = rounding ? Math.hypot(end.x - start.x, end.y - start.y) / (size * 2.4) : touchTime;
  touch.progress = Math.min(1, touch.progress + dt / duration);
  const roll = touch.progress * (1.65 - .65 * touch.progress);
  team.reception = {
    a: touch.start.a + (touch.end.a - touch.start.a) * roll,
    b: touch.start.b + (touch.end.b - touch.start.b) * roll,
  };
  if (touch.progress === 1) {
    team.practice.dribbled = team.passes;
    if (team.counter?.kind === "round") {
      if (touch.end === team.counter.via) {
        team.carry = { start: touch.end, end: team.counter.end, progress: 0 };
        return;
      }
      team.elapsed = team.turn - flightTime - windup;
    }
    if (team.sidestep === "moving") team.sidestep = "tried";
    if (team.restarting) team.restartTouch = touch.start;
    team.carry = undefined;
    team.scanIn = 0;
  }
}

// Plant at the actual point of interception. The next pass starts here,
// even if the receiver has run a long way from their usual route.
export function receive(team: Team, player: number, ground: Pitch, feet: { x: number; y: number },
  ball: { x: number; y: number }) {
  team.counter = undefined;
  team.reception = relative(ground, ball);
  team.restarting = !!team.retrieval?.restart;
  team.sidestep = undefined;
  team.restartTouch = undefined;
  if (team.from !== player) team.lastStrike = undefined;
  team.carry = undefined;
  team.redirect = undefined;
  team.loft = false;
  team.quick = false;
  if (!team.retrieval || team.retrieval.pursuedRebound < 0) team.lastPasser = team.from;
  team.scanIn = 0;
  team.covered = 0;
  team.from = team.to = player;
  team.heading = approachAngle(feet, ball);
  team.footing[player - team.first] = { angle: team.heading, weight: 1 };
  team.retrieval = undefined;
  team.shooting = undefined;
  team.elapsed = 0;
  team.passes++;
}

export function passProgress(team: Team) {
  const t = Math.max(0, (team.elapsed - (team.turn - flightTime)) / flight(team));
  return t * (1.38 - .38 * t);
}

// A pass can miss if the receiver stops to chat or has to dodge someone.
// Continue rolling at the final speed of the pass instead of assigning the
// ball to a distant player when the flight timer runs out.
function checkArrival(layout: Layout, team: Team, busy: Set<number>, last: Point & { poses: Point[]; lift?: number }) {
  const { from, to, first } = team;
  const { ground, size } = layout[from];
  const receiver = last.poses[to - first];
  const end = routePoint(layout, team, to, team.meetAt);
  if (!team.loft && !busy.has(to) && Math.hypot(end.x - receiver.x, end.y - receiver.y - size * .39) < size * .36) return;
  const owner = last.poses[from - first];
  const feet = { x: owner.x, y: owner.y + size * .39 };
  const state = startRetrieval(ground, "pass", feet, last);
  const start = team.reception ?? relative(ground, routePoint(layout, team, from, team.releasedAt));
  const target = relative(ground, end);
  state.ball.va = (target.a - start.a) * .62 / flight(team);
  state.ball.vb = (target.b - start.b) * .62 / flight(team);
  state.ball.height = (last.lift ?? 0) / (ground.sideHigh - ground.sideLow);
  if (team.loft) state.ball.vz = crossSlope * size / flight(team) / (ground.sideHigh - ground.sideLow);
  team.retrieval = state;
  team.reception = undefined;
}

// Freeze only the local clocks of occupied players. A pass already in flight
// completes, but a new one waits for a free passer and receiver.
function advance(layout: Layout, team: Team, dt: number, busy: Set<number>, shot: Shot | undefined,
  radius: number, clear: boolean, ball?: Point, field?: Point[]) {
  const { first, count, from } = team;
  const release = team.turn - flightTime;
  const turn = release + flight(team);
  const square = team.counter?.kind === "square";
  if (count > 1 || team.counter) {
    if (team.elapsed < release && !busy.has(from)) {
      const previous = team.to;
      const delay = release - team.elapsed;
      team.scanIn -= dt;
      if (!shot && !square && !team.carry && (busy.has(previous) || team.scanIn <= 0 || delay <= dt)) {
        const candidate = chooseReceiver(layout, team, busy, delay, radius, ball, field);
        if (candidate !== previous) team.elapsed = Math.min(team.elapsed, Math.max(0, release - .46 - dt));
        team.to = candidate;
        team.scanIn = .12;
      }
      const blocked = !shot && team.to === from && (team.carry || team.passes > 0 ||
        team.clocks.some((_, j) => first + j !== from && (!busy.has(first + j) || layout[first + j].keeper)));
      team.covered = blocked ? team.covered + dt : 0;
      const wait = team.passes ? .15 : .45;
      if (team.sidestep === "moving") {
        makeSpace(layout, team, dt, field);
      } else if (team.covered > wait) {
        const scan = (team.covered - wait) % 1.2 < dt;
        if (!team.restarting && scan) {
          const start = team.reception ? onScreen(layout[from].ground, team.reception)
            : routePoint(layout, team, from, team.clocks[from - first]);
          offerSupport(layout, team, busy, radius, ball ?? start, false, field);
        }
        const previousTouch = team.carry;
        makeSpace(layout, team, dt, field);
        if (team.restarting && !previousTouch) {
          const next = team.carry?.end ?? (scan ? team.reception : undefined);
          if (next) openForRestart(layout, team, onScreen(layout[from].ground, next), busy, radius, field);
        }
      }
      if (!shot && team.to !== from) {
        team.meetAt = meetingTime(layout, team, team.to, release - team.elapsed);
      }
    }
    if (team.elapsed >= release || (!busy.has(from) && (shot || team.to !== from))) {
      if (team.elapsed < release) {
        team.releasedAt = team.clocks[from - first];
        if (!shot && team.elapsed + dt >= release) team.lastTarget[from - first] = team.to;
      }
      if (!shot && team.to !== from && team.elapsed < release + .4 && team.elapsed + dt >= release + .4) {
        offerSupport(layout, team, busy, radius, routePoint(layout, team, team.to, team.meetAt), true, field);
      }
      if (!shot && !square && !team.loft && team.elapsed < turn - readTime && team.elapsed + dt >= turn - readTime) {
        team.redirect = firstTouch(layout, team, busy, turn - team.elapsed, radius, field, clear);
      }
      team.elapsed += dt;
    }
    if (team.elapsed >= turn) {
      const plan = team.redirect;
      const pass = plan?.kind === "pass" ? firstTouch(layout, team, busy, 0, radius, field) : undefined;
      team.redirect = undefined;
      team.elapsed -= turn;
      team.counter = undefined;
      team.reception = undefined;
      team.lastPasser = from;
      team.scanIn = 0;
      team.covered = 0;
      team.from = team.to;
      team.sidestep = undefined;
      team.restarting = false;
      team.restartTouch = undefined;
      team.lastStrike = undefined;
      team.passes++;
      team.heading = team.incoming;
      team.quick = false;
      if (plan?.kind === "pass" && pass?.kind === "pass" && pass.to === plan.to &&
        Math.abs(turnBy(plan.angle, pass.angle)) < .2) {
        team.quick = true;
        team.heading = pass.angle;
        team.releasedAt = team.clocks[team.from - first];
        team.to = team.lastTarget[team.from - first] = pass.to;
        team.runs[pass.to - first] = pass.run;
        team.meetAt = pass.at;
        team.elapsed = release;
      }
    }
  }
  team.clocks.forEach((time, j) => {
    const player = first + j;
    const planting = (count > 1 || !!team.counter) && player === team.from && team.elapsed < release + .4;
    if (!busy.has(player) && !planting) {
      const receiving = !shot && team.from !== team.to && player === team.to && team.elapsed >= release;
      team.clocks[j] = receiving ? Math.min(time + dt, team.meetAt) : time + dt;
    }
  });
}

function shotPower(team: Team, player = team.from) {
  return team.practice.styles[player - team.first] === "finisher"
    ? Math.min(1.22, team.finish.power * 1.09) : team.finish.power;
}

function launchShot(team: Team, pitch: Pitch, kind: Shot, feet: Point, ball: Point, nextLeg?: number) {
  team.sidestep = undefined;
  team.restarting = false;
  team.restartTouch = undefined;
  team.supportingShot = false;
  const finish = kind === "goal" ? { ...team.finish, power: shotPower(team) } : team.finish;
  team.retrieval = startRetrieval(pitch, kind, feet, ball, nextLeg, finish);
  if (kind === "goal") team.finish = finishFor(team.finish.attempt + 1);
  team.lastStrike = relative(pitch, ball);
  team.reception = undefined;
  team.shooting = true;
}

function strikePose(actor: ReturnType<typeof walk>, feet: Point, target: Point, phase: number) {
  const dx = target.x - feet.x, dy = target.y - feet.y;
  actor.frame = swing(phase, true, dx, dy);
  actor.facing = kickFacing(dx, dy);
  actor.away = dy < -Math.abs(dx) * .9;
}

export function headBall(layout: Layout, team: Team, poses: Point[], point: Point & { lift: number },
  radius: number, busy: Set<number>, clear: boolean) {
  const jump = team.jump;
  const { player } = jump;
  const { pitch, size } = layout[player];
  const play = headerTarget(layout, team, player, poses, busy, point, radius, clear);
  if (!play) return false;
  const { target, to, boots } = play;
  const shot = player === to;
  if (jump.fromPass) team.passes++;
  team.loft = false;
  team.from = team.to = to;
  team.quick = false;
  team.redirect = team.reception = undefined;
  jump.angle = Math.atan2(target.y - point.y, target.x - point.x);
  jump.time = 0;
  if (shot) {
    attackRebound(layout, team, busy, radius, point, target, boots, 0);
    launchShot(team, pitch, "goal", boots[player], point, team.retrieval?.nextLeg);
    team.retrieval.shooter = player;
  } else {
    team.lastPasser = player;
    team.shooting = false;
    const pass = startRetrieval(pitch, "pass", boots[to], point);
    const end = relative(pitch, target);
    const distance = Math.hypot(target.x - point.x, target.y - point.y);
    const duration = Math.min(.92, .46 + distance / (size * 13));
    pass.ball.va = (end.a - pass.ball.a) / duration;
    pass.ball.vb = (end.b - pass.ball.b) / duration;
    pass.outletRebound = pass.ball.rebounds;
    team.retrieval = pass;
  }
  const { ball } = team.retrieval;
  ball.height = point.lift / (pitch.sideHigh - pitch.sideLow);
  ball.vz = -ball.height * (shot ? 1.7 : .85);
  return true;
}

// Check the actual planted foot and the shot lane again at contact. A
// defender or a late change of stride can still force a control touch.
function finishAtContact(layout: Layout, team: Team, player: number, poses: Point[],
  point: Point, radius: number, busy: Set<number>, lift: number) {
  const { pitch, size } = layout[player];
  if (!pitch || busy.has(player)) return;
  const boots = bootsOnField(layout, team, poses);
  const feet = boots[player];
  const reach = contactReach(size, radius);
  const { open, target } = goalView(pitch, point, boots, player, reach + size * .08, team.finish);
  if (!open) return;
  const dx = point.x - feet.x, dy = point.y - feet.y;
  const length = Math.hypot(dx, dy);
  const sx = target.x - point.x, sy = target.y - point.y;
  if (length < size * .06 || length > reach + size * .1 || dx * sx + dy * sy <= .4 * length * Math.hypot(sx, sy)) return;
  team.from = team.to = player;
  attackRebound(layout, team, busy, radius, point, target, boots, 0);
  launchShot(team, pitch, "goal", feet, point, team.retrieval?.nextLeg);
  if (lift > 0) {
    const ball = team.retrieval.ball;
    ball.height = lift / (pitch.sideHigh - pitch.sideLow);
    ball.vz *= .5;
  }
  return { feet, target };
}

export function followUp(layout: Layout, team: Team, player: number, poses: ReturnType<typeof walk>[],
  point: Point & { lift: number }, radius: number, busy: Set<number>) {
  const state = team.retrieval;
  if (!state || state.ball.inNet) return false;
  const { ball } = state;
  // A keeper's short restart is a deliberate pass to control. A later
  // deflection puts it back in play for a first-time finish.
  const loose = state.outletRebound !== ball.rebounds && (state.shot === "pass" || state.deflected) && (ball.va || ball.vb);
  if (!ball.offBoardOrPost && !loose) return false;
  const shot = finishAtContact(layout, team, player, poses, point, radius, busy, point.lift);
  if (!shot) return false;
  strikePose(poses[player], shot.feet, shot.target, 0);
  return true;
}

// Only the player pursuing the loose ball leaves their route.
export function guardedGoal(layout: Layout, state: Retrieval) {
  return state.ball.inNet && layout.some(home => home.keeper?.sign === (state.ball.a < .5 ? 1 : -1));
}

function chase(layout: Layout, team: Team, p: Pitch, poses: ReturnType<typeof walk>[],
  dt: number, busy: Set<number>, radius: number) {
  const state = team.retrieval!;
  const home = layout[team.from];
  const actor = poses[team.from - team.first];
  const next = state.nextLeg === undefined ? undefined : home.route.legs[state.nextLeg];
  const destination = state.restart ? onScreen(p, state.restart) : next
    ? { x: home.x + next.x, y: home.y + next.y + home.size * .39 }
    : { x: actor.x, y: actor.y + home.size * .39 };
  const held = busy.has(team.from) || !!state.hands || guardedGoal(layout, state);
  const { feet, ball, dx, dy, running, moving, done } =
    retrieve(p, state, destination, home.size, radius, dt, held);
  // The former shooter can offer a pass just like any other teammate.
  if (state.hands && team.runs[team.from - team.first]?.outlet) return { poses, kick: -1, ...ball };
  actor.x = feet.x;
  actor.y = feet.y - home.size * .39;
  actor.away = dy < -Math.abs(dx) * .9;
  actor.facing = Math.sign(dx) || actor.facing;
  if (held) actor.frame = 88;
  else if (state.collected && state.ball.inNet && state.pause > 0) {
    actor.facing = kickFacing(dx, dy);
    actor.frame = swing(.16 - state.pause, false, dx, dy);
  } else if (state.elapsed < .35) {
    strikePose(actor, feet, onScreen(p, state.target), state.elapsed * state.power);
  } else {
    actor.frame = moving ? strideFrame(state.strides, dx, dy, running) : ready(state.elapsed, dx, dy);
  }
  if (done && state.restart) {
    receive(team, team.from, p, feet, ball);
  } else if (done) {
    team.heading = state.returnAngle;
    if (next) team.clocks[0] = next.start;
    team.retrieval = undefined;
    team.shooting = undefined;
    team.elapsed = 0;
    team.to = team.from;
    team.passes++;
  }
  return { poses, kick: !held && state.elapsed > 1e-8 && state.elapsed < .1 ? team.from : -1, ...ball };
}

function readKeeper(layout: Layout, team: Team, busy: Set<number>, radius: number, ball: Point, field: Point[]) {
  const { from, first } = team;
  const k = layout.findIndex(({ keeper }) => keeper?.rush?.carrier === from &&
    !keeper.rush.retreat && !keeper.rush.tackle);
  if (k < 0 || busy.has(from)) return;
  const { pitch, size } = layout[from];
  const boots = bootsOnField(layout, team, field);
  const options: Outlet[] = team.clocks.flatMap((_, j) => {
    const to = first + j;
    if (to === from || busy.has(to)) return [];
    const at = meetingTime(layout, team, to, windup, squareTime);
    return [{ to, point: routePoint(layout, team, to, at) }];
  });
  // A partner starting further back can reach the far post while the
  // carrier plants and the pass travels. Only commit the chosen runner.
  if (options.length) {
    const target = aim(pitch, "goal", ball, team.finish);
    const seconds = windup + squareTime - settleTime;
    for (const { j, run } of reboundOptions(layout, team, busy, radius, ball, target, boots, seconds)) {
      const to = first + j;
      options.push({ to, run, point: runStep(layout[to], run, run.start + run.duration) });
    }
  }
  const play = counter(pitch, boots, from, k, layout[k].keeper.sign, ball, size, radius, team.finish, options);
  if (!play) return;
  team.counter = play;
  team.sidestep = undefined;
  team.heading ??= approachAngle(boots[from], ball);
  team.footing[from - first] = { angle: team.heading, weight: 1 };
  team.reception = relative(pitch, ball);
  team.carry = undefined;
  team.to = play.kind === "square" ? play.to : from;
  if (play.kind === "square") {
    team.supportingShot = false;
    if (play.run) team.runs[play.to - first] = play.run;
  }
  team.elapsed = team.turn - flightTime - windup;
  if (play.kind === "round") {
    team.elapsed = 0;
    team.sidestep = "moving";
    team.carry = { start: team.reception, end: play.via, progress: 0 };
    supportSidestep(layout, team, busy, radius, onScreen(pitch, play.end), field);
    team.supportingShot = true;
  }
}

export function stepTeam(layout: Layout, team: Team, dt: number, busy: Set<number>, radius = 0, clear = true,
  last?: Point & { poses: Point[]; lift?: number }, field?: Point[]) {
  const { pitch } = layout[team.first];
  if (team.retrieval) team.counter = undefined;
  const delay = team.turn - flightTime - team.elapsed;
  if (team.counter?.kind === "square" && delay > 0 && last && field) {
    const { to, from, finish } = team;
    const { size } = layout[to];
    const boots = bootsOnField(layout, team, field);
    const point = routePoint(layout, team, to, meetingTime(layout, team, to, delay));
    const clearance = contactReach(size, radius) + size * .08;
    if (busy.has(to) || !Number.isFinite(passingLane(boots, size, clearance, from, last)(to, point)) ||
      !openFinish(pitch, boots, to, point, size, clearance, finish)) {
      team.counter = undefined;
      team.to = from;
      team.elapsed = 0;
      team.scanIn = 0;
    }
  }
  if (pitch && last && field && clear && !team.retrieval && !team.counter &&
    team.turn - flightTime - team.elapsed > .3) readKeeper(layout, team, busy, radius, last, field);
  const canShoot = team.shooting ?? clear;
  const untilKick = team.turn - flightTime - team.elapsed;
  const preparingShot = pitch && team.count > 1 && !team.retrieval && untilKick > 0 &&
    clear && !busy.has(team.from) && (untilKick > .45 || team.shooting);
  const square = team.counter?.kind === "square";
  const plan = team.counter ? (team.carry || square ? undefined : "goal")
    : preparingShot ? groupShot(layout, team, busy, radius, last, field) : undefined;
  const shot = typeof plan === "string" ? plan : undefined;
  const attacking = !!plan || (team.sidestep === "moving" && clear && !busy.has(team.from));
  if (typeof plan === "object") {
    team.sidestep = "moving";
    team.reception = relative(pitch, plan.start);
    team.carry = { start: team.reception, end: relative(pitch, plan.end), progress: 0 };
    team.elapsed = 0;
    team.to = team.from;
    team.runs = team.runs.map((run, j) => stopReboundRun(run, team.clocks[j]));
    supportSidestep(layout, team, busy, radius, plan.end, field);
    team.supportingShot = true;
  } else if (shot === "goal" && untilKick <= .85 && !team.supportingShot) {
    team.supportingShot = true;
    const boots = bootsOnField(layout, team, field);
    const point = last ?? (team.reception ? onScreen(pitch, team.reception) : boots[team.from]);
    attackRebound(layout, team, busy, radius, point, aim(pitch, shot, point, team.finish), boots, untilKick);
  } else if ((!attacking || shot === "bank") && team.supportingShot) {
    team.supportingShot = false;
    team.runs = team.runs.map((run, j) => stopReboundRun(run, team.clocks[j]));
  }
  if (!team.retrieval && !square && team.count > 1 && attacking !== !!team.shooting) {
    // A late blocker cancels the swing. Leave time to turn toward a teammate.
    team.elapsed = Math.min(team.elapsed, team.turn - flightTime - .46 - dt);
    team.scanIn = 0;
    team.to = team.from;
  }
  const arrival = team.turn - flightTime + flight(team);
  let afterContact: number | undefined;
  if (last && !team.retrieval && team.from !== team.to && team.elapsed + dt >= arrival) {
    checkArrival(layout, team, busy, last);
    if (square && !team.retrieval && clear && field) {
      const boots = bootsOnField(layout, team, field);
      const { to, finish } = team;
      const clearance = contactReach(layout[to].size, radius) + layout[to].size * .08;
      const open = openFinish(pitch, boots, to, last, layout[to].size, clearance, finish);
      if (open) {
        team.from = to;
        team.passes++;
        team.counter = undefined;
        team.finish = { ...finish, placement: open.placement };
        launchShot(team, pitch, "goal", boots[to], last);
      }
    } else if (team.redirect?.kind === "shot" && !team.retrieval && clear && field) {
      const point = routePoint(layout, team, team.to, team.meetAt);
      const lift = team.redirect.volley ? layout[team.to].size * volleyHeight : 0;
      if (finishAtContact(layout, team, team.to, field, point, radius, busy, lift)) {
        team.passes++;
        afterContact = team.elapsed + dt - arrival;
      }
    }
  }
  if (team.retrieval) {
    team.loft = false;
    team.redirect = undefined;
    team.sidestep = undefined;
    team.quick = false;
    team.carry = undefined;
    team.clocks.forEach((time, j) => {
      const i = team.first + j;
      const run = team.runs[j];
      const opening = team.retrieval.hands && run?.outlet;
      if ((i === team.from && !opening) || busy.has(i)) return;
      // Hold the opening while the collector is still walking to the net.
      const end = run && run.start + run.duration;
      team.clocks[j] = (opening || team.retrieval.restart) && run?.hold && time <= end ? Math.min(time + dt, end) : time + dt;
    });
  } else advance(layout, team, dt, busy, shot, radius, clear, last, field);
  const poses = team.clocks.map((time, j) => {
    const i = team.first + j;
    const pose = team.count === 1 && !team.retrieval?.hands ? walk(layout, i, time, canShoot, team.heading, team.finish) : teamPose(layout, team, i, time);
    if (busy.has(i)) pose.frame = 88;
    return pose;
  });
  const { from, to, count, turn, elapsed } = team;
  if (team.retrieval) {
    const frame = chase(layout, team, layout[team.first].ground, poses, afterContact ?? dt, busy, radius);
    if (afterContact !== undefined) frame.kick = from;
    return frame;
  }
  const a = poses[from - team.first];
  // A sidestep can shift the release point. Start at the actual ball and
  // boots from the last planted frame, including when aiming across halfway.
  function strikeBall(kind: Shot, x: number, y: number, nextLeg?: number) {
    const owner = last?.poses[from - team.first] ?? a;
    const feet = { x: owner.x, y: owner.y + layout[from].size * .39 };
    if (team.counter && count === 1) {
      const { legs, duration } = layout[from].route;
      const time = team.clocks[0] % duration;
      nextLeg = legs.find(leg => time < leg.start + leg.rest + leg.travel)!.nextLeg;
    }
    launchShot(team, pitch, kind, feet, last ?? { x, y }, nextLeg);
    if (team.counter?.kind === "chip") chip(pitch, team.retrieval, layout[from].size);
    team.counter = undefined;
  }
  const release = turn - flightTime;
  const sinceKick = elapsed - release;
  team.shooting = count === 1 && !team.counter ? (a.shotWindow ? canShoot : undefined) : attacking;
  if (count === 1 && !team.counter) {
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
  const origin = sinceKick >= 0 ? teamPose(layout, team, from, team.releasedAt) : a;
  const start = team.reception ? onScreen(layout[from].ground, team.reception) : { x: origin.ballX, y: origin.ballY };
  if (team.reception && sinceKick < .4) {
    a.x = a.ballX = start.x;
    a.ballY = start.y;
    a.y = start.y - layout[from].size * .39;
    if (team.carry) {
      const origin = onScreen(layout[from].ground, team.carry.start);
      const end = onScreen(layout[from].ground, team.carry.end);
      a.x = origin.x + (end.x - origin.x) * team.carry.progress;
      a.y = origin.y + (end.y - origin.y) * team.carry.progress - layout[from].size * .39;
    }
  }
  const meeting = !shot && from !== to ? teamPose(layout, team, to, team.meetAt) : b;
  const target = pitch && shot ? aim(pitch, shot, start, team.finish) : { x: meeting.ballX, y: meeting.ballY };
  const dx = target.x - start.x;
  const dy = target.y - start.y;
  const heading = Math.atan2(dy, dx);
  const size = layout[from].size;
  if (pitch && !square && !team.quick && !team.restarting && !shot && sinceKick >= 0 && sinceKick < dt) {
    const width = Math.abs(pitch.vertical ? dx : dy);
    team.loft = isCross(pitch, dx, dy, size) && (width > size * 3.6 || (team.passes + from) % 3 === 1);
  }
  team.heading ??= a.direction;
  if ((shot || from !== to) && !busy.has(from) && sinceKick < -.45 && (!team.reception || elapsed > .15)) {
    const arc = turnBy(team.heading, heading);
    const step = Math.min(Math.abs(arc), dt * 4.6);
    team.heading += Math.sign(arc) * step;
    a.pivot = Math.abs(arc) - step > .001;
    // A receiver can change while the passer is turning. Delay the swing
    // until the plant foot is on the right side of the new passing lane.
    if (a.pivot) team.elapsed = Math.min(elapsed, release - .46 - dt);
  }
  const angle = team.heading;
  const receiving = !shot && from !== to && elapsed > arrival - .45;
  const strike = team.redirect?.kind === "shot" ? team.redirect : undefined;
  if (receiving && team.counter?.kind === "square") {
    const goal = aim(pitch, "goal", target, { ...team.finish, placement: team.counter.placement });
    team.incoming = Math.atan2(goal.y - target.y, goal.x - target.x);
  } else if (receiving) team.incoming = team.jump?.angle ?? team.redirect?.angle ?? Math.atan2(-dy, -dx);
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
    if (foot.weight && foot.angle !== undefined) {
      const weight = i === to && team.loft ? foot.weight * .6 : foot.weight;
      stance(poses[j], layout[i].size, foot.angle, weight, i === to ? strike?.side : undefined);
    }
  });
  if (!busy.has(from) && sinceKick < .35) {
    a.facing = Math.sign(Math.cos(angle)) || layout[from].inward;
    a.away = Math.sin(angle) < -.66;
    if (a.pivot) a.frame = strideFrame(elapsed * 1.9, Math.cos(angle), Math.sin(angle), false);
    else if ((shot || from !== to) && sinceKick >= -.45) {
      a.facing = kickFacing(Math.cos(angle), Math.sin(angle));
      const power = shot === "goal" ? shotPower(team) : 1;
      a.frame = swing(sinceKick * power, !!shot || (!team.quick && Math.hypot(dx, dy) > size * 2), Math.cos(angle), Math.sin(angle));
    } else if (team.carry) {
      const sprint = team.counter?.kind === "round";
      a.frame = strideFrame(team.covered * (sprint ? 2.7 : 1.6), Math.cos(angle), Math.sin(angle), sprint);
    } else a.frame = ready(elapsed, Math.cos(angle), Math.sin(angle));
  }
  if (pitch && shot && sinceKick >= 0) {
    strikeBall(shot, start.x, start.y);
    return chase(layout, team, pitch, poses, sinceKick, busy, radius);
  }
  if (receiving && !busy.has(to) && elapsed > arrival - (strike ? readTime : settleTime)) {
    const x = Math.cos(team.incoming), y = Math.sin(team.incoming);
    const phase = (elapsed - arrival) * (strike ? shotPower(team, to) : 1);
    b.frame = team.redirect || square ? swing(phase, !!strike, x, y) : ready(elapsed, x, y);
    b.facing = team.redirect ? kickFacing(x, y) : Math.sign(x) || b.facing;
    b.away = y < -.66;
  }
  const t = Math.max(0, sinceKick / flight(team));
  const travel = passProgress(team);
  let lift = 4 * t * (1 - t) * size * (from % 2 ? .23 : .08);
  if (team.loft) {
    // Cross head height just before the meeting point. If nobody reaches
    // it, checkArrival continues the descent with the same velocity.
    lift = size * crossLift(t);
  } else if (pitch && !square && t > 0) {
    // A low layoff rolls along the turf. Meet a falling cross at shin
    // height, blending into the strike without snapping down to the turf.
    const cross = strike?.volley ?? isCross(pitch, dx, dy, size);
    const lead = strike ? 1 - (arrival - elapsed) / readTime : 0;
    lift = cross ? size * (4 * t * (1 - t) * .28 + volleyHeight * lead * lead) : 0;
  }
  return {
    poses,
    inNet: false,
    x: start.x + dx * travel,
    y: start.y + dy * travel,
    kick: sinceKick > 1e-8 && t < .19 && !busy.has(from) ? from : -1,
    lift,
  };
}

// The turf is viewed from above. A ball at the far boot must pass
// underneath the silhouette, even while the actor is turning or speaking.
export function behindPlayer(layout: Layout, first: number, ball: ReturnType<typeof stepTeam>, poses = ball.poses) {
  if (ball.lift > layout[first].size * .94) return false;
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
