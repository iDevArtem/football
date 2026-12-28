// Coordinates in the centre slices of park-portrait and park-wide (see
// playground.css). The actors' safe area is smaller than the fenced turf.
export function pitchBounds(width: number, height: number, left: number, top: number) {
  const vertical = height > width;
  const x = (px: number) => px * width / (vertical ? 530 : 972) - left;
  const y = (px: number) => px * height / (vertical ? 1060 : 547) - top;
  // Along runs from one goal to the other, across runs between side boards.
  // The painted roofs project over the grass. Separate the visible front
  // edge from the goal line and the back of the pocket at ground level.
  return vertical ? {
    vertical, low: y(153), high: y(874), netLow: y(141), netHigh: y(892),
    frontLow: y(153), frontHigh: y(857),
    sideLow: x(51), sideHigh: x(461), goal: x(253), halfMouth: width * 40 / 530,
  } : {
    vertical, low: x(73), high: x(895), netLow: x(55), netHigh: x(915),
    frontLow: x(82), frontHigh: x(886),
    sideLow: y(74), sideHigh: y(451), goal: y(260), halfMouth: height * 46 / 547,
  };
}

export type Pitch = ReturnType<typeof pitchBounds> & { soleKeeper?: { sign: number } };
export type Shot = "bank" | "goal";

// Two independent phase increments vary aim and pace without drawing
// random numbers per frame. The tails of the spread extend past the posts.
export function finishFor(attempt: number) {
  const lateral = 2 * ((attempt * (Math.sqrt(5) - 1) / 2) % 1) - 1;
  return {
    attempt,
    placement: lateral * .85 + lateral ** 9 * .98,
    power: .86 + (attempt * Math.SQRT2 % 1) * .36,
  };
}

export type Finish = ReturnType<typeof finishFor>;

interface Point { x: number; y: number }

// Store positions in pitch coordinates so turning the phone or opening chat
// also transforms a loose ball, its velocity and the player pursuing it.
export function relative(p: Pitch, point: Point) {
  return {
    a: ((p.vertical ? point.y : point.x) - p.low) / (p.high - p.low),
    b: ((p.vertical ? point.x : point.y) - p.sideLow) / (p.sideHigh - p.sideLow),
  };
}

export function onScreen(p: Pitch, point: { a: number; b: number }) {
  const along = p.low + point.a * (p.high - p.low);
  const across = p.sideLow + point.b * (p.sideHigh - p.sideLow);
  return p.vertical ? { x: across, y: along } : { x: along, y: across };
}

// A lone keeper defines the attacking end even while off the line.
// With two or no keepers use the ball's half, not the support foot.
export function aim(p: Pitch, shot: Shot, ball: Point, finish?: Finish) {
  const { a, b } = relative(p, ball);
  const across = p.goal + (finish?.placement ?? 0) * p.halfMouth;
  const low = p.soleKeeper ? p.soleKeeper.sign > 0 : a < .5;
  const target = shot === "goal"
    ? { a: low ? 0 : 1, b: (across - p.sideLow) / (p.sideHigh - p.sideLow) }
    : { a: a + (a < .5 ? .16 : -.16), b: b < .5 ? 1 : 0 };
  return onScreen(p, target);
}

export function releaseBall(p: Pitch, shot: Shot, start: Point, target: Point, power = 1) {
  const position = relative(p, start);
  const direction = relative(p, target);
  const length = p.high - p.low;
  const width = p.sideHigh - p.sideLow;
  const distance = Math.max(1, Math.hypot(target.x - start.x, target.y - start.y));
  const speed = shot === "goal" ? power * Math.sqrt(length * distance * 1.4) : width * 1.86;
  const scale = speed / distance;
  return {
    ...position,
    va: (direction.a - position.a) * scale,
    vb: (direction.b - position.b) * scale,
    height: 0, vz: .15, inNet: false, rebounds: 0, offBoardOrPost: false,
  };
}

type Ball = ReturnType<typeof releaseBall>;

// Choose time of flight from the desired apex under the same gravity
// used by moveBall. The descending ball reaches turf just inside the line.
export const gravity = 1.3;
export function chip(p: Pitch, state: Retrieval, size: number) {
  const { ball, target } = state;
  state.chipped = true;
  const apex = size * (1.1 + (state.power - .86) * .6) / (p.sideHigh - p.sideLow);
  ball.vz = Math.sqrt(2 * gravity * apex);
  const flight = 2 * ball.vz / gravity;
  ball.va = (target.a - ball.a) * 1.04 / flight;
  ball.vb = (target.b - ball.b) * 1.04 / flight;
}

export function rollingDeceleration(p: Pitch) {
  return (p.sideHigh - p.sideLow) * 1.05;
}

export function contactReach(size: number, radius: number) {
  return size * .15 + radius;
}

// Wait only if the ball will actually reach the boots within half a second.
// A short or off-axis roll still needs a player to step out to meet it.
function arrivingAtFeet(p: Pitch, ball: Ball, dx: number, dy: number, reach: number) {
  if (ball.height || ball.vz || ball.inNet) return false;
  const along = ball.va * (p.high - p.low), across = ball.vb * (p.sideHigh - p.sideLow);
  const vx = p.vertical ? across : along, vy = p.vertical ? along : across;
  const speed = Math.hypot(vx, vy);
  if (!speed) return false;
  const toward = -(vx * dx + vy * dy) / speed;
  const acrossPath = (vx * dy - vy * dx) / speed;
  if (toward <= 0 || Math.abs(acrossPath) >= reach) return false;
  const time = Math.min(.5, speed / rollingDeceleration(p));
  const travel = time * (speed - .5 * rollingDeceleration(p) * time);
  return toward - Math.sqrt(reach * reach - acrossPath * acrossPath) < travel;
}

// Find the first contact along the relative path through one frame.
// A separating pair must not receive a second impulse on the next tick.
export function sweep(x: number, y: number, z: number, dx: number, dy: number, dz: number, reach: number) {
  const dot = x * dx + y * dy + z * dz;
  if (dot >= -1e-9) return;
  const speed2 = dx * dx + dy * dy + dz * dz;
  const disc = dot * dot - speed2 * (x * x + y * y + z * z - reach * reach);
  if (disc <= 0) return;
  const t = Math.max(0, (-dot - Math.sqrt(disc)) / speed2);
  if (t > 1) return;
  const length = Math.hypot(x + dx * t, y + dy * t, z + dz * t);
  if (!length) return;
  return { t, nx: (x + dx * t) / length, ny: (y + dy * t) / length, nz: (z + dz * t) / length };
}

// Sweep in turf pixels: the two normalized axes have different scales.
// A round post damps the normal component and preserves most of the
// tangential speed. Use the remaining fraction of the step for the rebound.
function hitPost(p: Pitch, ball: Ball, radius: number, dt: number, length: number, width: number) {
  if (p.halfMouth <= 0 || ball.inNet) return false;
  const line = ball.a < .5 ? 0 : 1;
  const x = (ball.a - line) * length;
  const vx = ball.va * length, vy = ball.vb * width;
  const reach = radius + p.halfMouth * .055;
  if (Math.abs(x) > reach + Math.abs(vx * dt)) return false;
  const across = p.sideLow + ball.b * width;
  const post = p.goal + (across < p.goal ? -p.halfMouth : p.halfMouth);
  const hit = sweep(x, across - post, 0, vx * dt, vy * dt, 0, reach);
  if (!hit) return false;
  const { nx, ny, t } = hit;
  const normal = vx * nx + vy * ny;
  ball.va = (.94 * vx - 1.64 * normal * nx) / length;
  ball.vb = (.94 * vy - 1.64 * normal * ny) / width;
  ball.a = line + nx * reach / length + ball.va * dt * (1 - t);
  ball.b = (post - p.sideLow + ny * reach) / width + ball.vb * dt * (1 - t);
  ball.rebounds++;
  ball.offBoardOrPost = true;
  return true;
}

// Use short substeps even on a slow frame. Friction works on ground speed,
// while boards reverse the normal component and dissipate some energy.
export function moveBall(p: Pitch, ball: Ball, dt: number, radius: number) {
  const length = p.high - p.low;
  const width = p.sideHigh - p.sideLow;
  const edge = radius / width;
  const line = radius / length;
  for (let left = dt; left > 0; left -= 1 / 120) {
    const h = Math.min(left, 1 / 120);
    if (!ball.height && !ball.va && !ball.vb && !ball.vz) break;
    const speed = Math.hypot(ball.va * length, ball.vb * width);
    if (!ball.height && speed) {
      const factor = Math.max(0, 1 - rollingDeceleration(p) * h / speed);
      ball.va = factor ? ball.va * factor : 0;
      ball.vb = factor ? ball.vb * factor : 0;
    }
    if (!hitPost(p, ball, radius, h, length, width)) {
      ball.a += ball.va * h;
      ball.b += ball.vb * h;
    }
    ball.vz -= gravity * h;
    ball.height += ball.vz * h;
    if (ball.height <= 0) {
      ball.height = 0;
      ball.vz = ball.vz < -.09 ? -ball.vz * .36 : 0;
    }
    if (ball.b < edge || ball.b > 1 - edge) {
      ball.rebounds++;
      ball.offBoardOrPost = true;
      ball.b = ball.b < edge ? edge : 1 - edge;
      ball.vb *= -.56;
      ball.va *= .87;
    }
    // The flat board stops at the post axis. The rounded inside edge
    // already accounts for the ball radius in hitPost.
    const mouth = Math.abs(p.sideLow + ball.b * width - p.goal) < p.halfMouth;
    if (!mouth && !ball.inNet && ((ball.a < line && ball.va < 0) || (ball.a > 1 - line && ball.va > 0))) {
      ball.rebounds++;
      ball.offBoardOrPost = true;
      ball.a = ball.a < line ? line : 1 - line;
      ball.va *= -.56;
      ball.vb *= .87;
    } else if ((mouth || ball.inNet) && (ball.a < 0 || ball.a > 1)) {
      // The net absorbs the shot. Only a player can move the ball again.
      const depth = ball.a < 0 ? p.low - p.netLow : p.netHigh - p.high;
      const inset = Math.min(depth / 2, Math.max(1, radius * 1.25)) / length;
      if (!ball.inNet) {
        ball.inNet = true;
        ball.va *= .4;
        ball.vb = ball.vz = ball.height = 0;
      }
      if (ball.a <= -inset || ball.a >= 1 + inset) {
        ball.a = ball.a < 0 ? -inset : 1 + inset;
        ball.va = 0;
      }
    }
  }
  return { ...onScreen(p, ball), lift: ball.height * width, inNet: ball.inNet };
}

const bootReach = .21;
const bootAngle = .48;

export function approachAngle(feet: Point, ball: Point) {
  return Math.atan2(ball.y - feet.y, ball.x - feet.x) - bootAngle;
}

// The route describes the contact point. Keep the support foot behind it,
// slightly off the line of the shot. Interpolate angles, never a chord
// through the ball, even on a full reversal.
export function turnBy(from: number, to: number) {
  return Math.atan2(Math.sin(to - from), Math.cos(to - from));
}

export function stance(actor: Point, size: number, heading: number, weight = 1, side = 1) {
  const reach = size * bootReach * weight;
  actor.x -= Math.cos(heading + side * bootAngle) * reach;
  actor.y -= Math.sin(heading + side * bootAngle) * reach;
}

export function startRetrieval(p: Pitch, shot: Shot | "pass", feet: Point, start: Point, nextLeg?: number, finish?: Finish) {
  const target = shot === "pass" ? start : aim(p, shot, start, finish);
  const power = shot === "goal" ? finish?.power ?? 1 : 1;
  return {
    ball: shot === "pass" ? { ...relative(p, start), va: 0, vb: 0, height: 0, vz: 0, inNet: false, rebounds: 0, offBoardOrPost: false }
      : releaseBall(p, shot, start, target, power),
    feet: relative(p, feet), nextLeg, shot, power, chipped: false,
    restart: undefined as ReturnType<typeof relative> | undefined,
    target: relative(p, target),
    // A blocked pass has already left the boot. Skip the shot follow-through.
    elapsed: shot === "pass" ? .35 : 0, strides: 0, collected: false, pause: 0, returnAngle: 0, arc: 0,
    deflected: false, pursuedRebound: -1, reacted: false, parried: false, shooter: undefined as number | undefined,
    outletRebound: undefined as number | undefined,
    hands: undefined as { keeper: number; elapsed: number; fromNet?: boolean; opened?: boolean;
      target?: { a: number; b: number; receiver?: number } },
  };
}

export type Retrieval = ReturnType<typeof startRetrieval>;

// Approach from the turf. At the far goal stand slightly to one side so
// the player can reach the ball without obscuring it with their torso.
function pickupSpot(p: Pitch, point: Point, size: number) {
  if (p.vertical) {
    return point.y < p.low
      ? { x: point.x + size * .23, y: p.frontLow + size * .23 }
      : { x: point.x, y: p.frontHigh - size * .1 };
  }
  return { x: point.x < p.low ? p.frontLow + size * .16 : p.frontHigh - size * .16, y: point.y };
}

export function retrieve(p: Pitch, state: Retrieval, home: Point, size: number, radius: number,
  dt: number, busy: boolean) {
  const { ball } = state;
  const loose = moveBall(p, ball, dt, radius);
  let feet = onScreen(p, state.feet);
  const target = state.collected ? { ...home } : loose.inNet ? pickupSpot(p, loose, size) : loose;
  if (state.collected) stance(target, size, state.returnAngle);
  const dx = target.x - feet.x;
  const dy = target.y - feet.y;
  const gap = Math.hypot(dx, dy);
  const distance = !state.collected && !ball.inNet ? Math.max(0, gap - size * bootReach) : gap;
  if (!busy && !state.collected && arrivingAtFeet(p, ball, dx, dy, contactReach(size, radius))) {
    state.elapsed = Math.max(.35, state.elapsed + dt);
    return { feet, ball: loose, dx, dy, running: false, moving: false, done: false };
  }
  const running = (ball.rebounds || state.shot !== "goal") && !ball.inNet && !state.collected && distance > size * .95;
  const speed = running ? 2.15 : state.collected ? 1.12 : 1;
  let done = false;
  const moving = !busy && state.elapsed + dt > .35 && state.pause <= 0 && distance > 0;
  if (!busy) {
    state.elapsed += dt;
    if (state.elapsed > .35 && state.pause <= 0) {
      const travel = Math.min(distance, size * speed * dt);
      if (travel > 0) {
        feet.x += dx * travel / gap;
        feet.y += dy * travel / gap;
        state.feet = relative(p, feet);
        feet = onScreen(p, state.feet);
        state.strides += travel / (size * (running ? 1.06 : .63));
      }
      if (distance <= travel && loose.lift <= radius && !ball.va && !ball.vb) {
        if (state.collected) done = true;
        else {
          state.collected = true;
          state.returnAngle = Math.atan2(home.y - loose.y, home.x - loose.x);
          const approach = approachAngle(feet, loose);
          state.arc = turnBy(approach, state.returnAngle);
          state.pause = ball.inNet ? .36 : Math.abs(state.arc) / 4 + .12;
        }
      }
    } else state.pause = Math.max(0, state.pause - dt);
  }
  if (!state.collected) return { feet, ball: loose, dx, dy, running, moving, done };
  if (!ball.inNet && state.pause > 0) {
    // Circle the resting ball before dribbling back. The player turns,
    // the ball does not follow the pivot or cut across the support leg.
    const remaining = Math.max(0, state.pause - .12) * 4;
    const angle = state.returnAngle - Math.sign(state.arc) * remaining;
    feet = { x: loose.x, y: loose.y };
    stance(feet, size, angle);
    state.feet = relative(p, feet);
    state.strides = (Math.abs(state.arc) - remaining) * .42;
    return { feet, ball: loose, dx: Math.cos(angle), dy: Math.sin(angle),
      running: false, moving: remaining > 0 && !busy, done };
  }
  const atFeet = { ...feet, lift: 0, inNet: false };
  stance(atFeet, size, state.returnAngle, -1);
  // At the net, hook the ball around the planted foot from the turf side.
  if (ball.inNet && state.pause > 0) {
    const t = Math.min(1, state.pause / .32);
    const pull = t * t * (3 - 2 * t);
    const side = (p.vertical ? loose.x - feet.x : loose.y - feet.y) || 1;
    const hook = Math.sign(side) * size * .21 * Math.sin(pull * Math.PI);
    const x = atFeet.x + (loose.x - atFeet.x) * pull + (p.vertical ? hook : 0);
    const y = atFeet.y + (loose.y - atFeet.y) * pull + (p.vertical ? 0 : hook);
    const along = p.vertical ? y : x;
    return { feet, ball: { x, y, lift: 0, inNet: along < p.low || along > p.high },
      dx: loose.x - feet.x, dy: loose.y - feet.y, running, moving: false, done };
  }
  if (distance > 0 && !done) {
    // Short controlled touches as the player walks the ball out.
    const lead = Math.min(Math.hypot(home.x - atFeet.x, home.y - atFeet.y), size * .15 * Math.sin(state.strides * Math.PI) ** 2);
    atFeet.x += dx * lead / distance;
    atFeet.y += dy * lead / distance;
  }
  return { feet, ball: atFeet, dx, dy, running, moving, done };
}
