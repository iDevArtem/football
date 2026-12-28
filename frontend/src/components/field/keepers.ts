import { kickFacing, strideFrame, swing, type arrange, type ballGroups, type stepTeam } from "./movement.ts";
import { contactReach, onScreen, relative, rollingDeceleration, sweep, type Pitch, type Retrieval } from "./shots.ts";
import { passingLane } from "./support.ts";
import { closeDown, lowGloves, type Rush } from "./breakaway.ts";
import type { FieldFrame } from "./contacts.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Frame = ReturnType<typeof stepTeam>;
type Pose = Frame["poses"][number];
type Point = { x: number; y: number };

export interface Keeper {
  sign: number;
  clock: number;
  recovery: number;
  action?: "parry" | "pass" | "clear";
  facing?: number;
  dive?: { elapsed: number; side: number; origin: number; travel: number; parried: boolean };
  returning?: boolean;
  rush?: Rush;
}

function axes(p: Pitch, along: number, across: number) {
  return p.vertical ? { x: across, y: along } : { x: along, y: across };
}

// Each keeper row has two ready poses, four gathering the ball and two blocks.
function keeperRow(vertical: boolean, sign: number) {
  return !vertical ? 192 : sign > 0 ? 176 : 184;
}

// Each 16-frame sequence has a push-off, flight, landing and rise. The
// side-on views need separate poses for coming towards and away from camera.
const landingTime = .42;
const riseTime = .56;
const uprightTime = 1.04;

function divePose(keeper: Keeper, p: Pitch, pose: Pose) {
  const { elapsed, side } = keeper.dive!;
  const view = p.vertical ? (keeper.sign > 0 ? 0 : 1) : side < 0 ? 2 : 3;
  const frame = elapsed < landingTime ? Math.floor(elapsed * 7 / landingTime)
    : elapsed < riseTime ? 7 : 8 + Math.floor((elapsed - riseTime) * 8 / (uprightTime - riseTime));
  pose.frame = 200 + view * 16 + Math.min(15, frame);
  pose.facing = p.vertical ? side * keeper.sign : keeper.sign;
}

// Sweep the moving gloves in the same time interval as boots and other
// balls. The reach follows the arm extension and the descent of the torso.
export function gloveContact(home: Layout[number], before: Point, after: Point,
  start: Point & { lift: number }, end: Point & { lift: number }, dt: number, remaining: number, radius: number) {
  const { keeper, size, ground: p } = home;
  const tackle = keeper.rush?.tackle;
  const { elapsed } = tackle ?? keeper.dive!;
  if (tackle) {
    if (tackle.contact || elapsed > .4) return;
  } else if (keeper.dive!.parried || elapsed < .1 || elapsed > landingTime ||
    keeper.sign * (p.vertical ? end.y - start.y : end.x - start.x) >= 0) return;
  function glove(pose: Point, t: number) {
    if (tackle) {
      const reach = lowGloves(tackle, t, size);
      return { x: pose.x + reach.x, y: pose.y + size * .39 + reach.y, z: reach.z };
    }
    const extension = Math.max(0, Math.min(1, (t - .06) / .21));
    const offset = axes(p, keeper.sign * .17, keeper.dive!.side * (.16 + extension * .23));
    return { x: pose.x + size * offset.x, y: pose.y + size * (.39 + offset.y),
      z: size * Math.max(.04, .34 - t * .83) };
  }
  const a = glove(before, elapsed - dt), b = glove(after, elapsed);
  const dx = end.x - start.x - (b.x - a.x) * remaining;
  const dy = end.y - start.y - (b.y - a.y) * remaining;
  const dz = end.lift - start.lift - (b.z - a.z) * remaining;
  return sweep(end.x - b.x - dx, end.y - b.y - dy, end.lift - b.z - dz, dx, dy, dz, radius + size * .10);
}

// Project the actual flight to the keeper line. The keeper needs time to
// react and cannot change the landing point after pushing off.
function attemptDive(home: Layout[number], ball: Retrieval["ball"], distance: number, old: number) {
  const { ground: p, size, keeper } = home;
  const time = distance / (Math.abs(ball.va) * (p.high - p.low));
  if (time > .34 || time <= .08) return;
  const impact = p.sideLow + (ball.b + ball.vb * time) * (p.sideHigh - p.sideLow);
  const corner = Math.abs(impact - p.goal) / p.halfMouth;
  const gap = impact - old;
  if (corner <= .46 || corner >= 1.25 || Math.abs(gap) <= size * .31) return;
  const travel = Math.min(size * .63, Math.max(size * .19, Math.abs(gap) - size * .3));
  keeper.dive = { elapsed: 0, side: Math.sign(gap), origin: old, travel, parried: false };
}

export function guard(layout: Layout, i: number, teams: Team[], frames: Frame[], pose: Pose,
  field: FieldFrame | undefined, dt: number, occupied: Set<number>) {
  const last = field?.poses[i], busy = occupied.has(i);
  const { keeper, size, ground: p } = layout[i];
  const { sign } = keeper;
  const line = sign > 0 ? p.frontLow : p.frontHigh;
  let along = line + sign * size * .24;
  const across = (point: Point) => p.vertical ? point.x : point.y;
  const old = last ? across(last) + (p.vertical ? 0 : size * .39) : p.goal;
  let target = p.goal, speed = .72, nearest = Infinity;
  const holding = teams.some(team => team.retrieval?.hands?.keeper === i);
  const goal = teams.find(team => {
    const ball = team.retrieval?.ball;
    return ball?.inNet && (ball.a < .5 ? 1 : -1) === sign;
  })?.retrieval;
  const fetching = goal && !holding && !keeper.dive && !keeper.recovery;
  if (field && !keeper.dive && !keeper.recovery && (!holding || keeper.rush?.tackle) &&
    closeDown(layout, i, teams, frames, field, pose, occupied, axes(p, along, p.goal), dt, !!goal)) return;
  if (keeper.rush && last) along = p.vertical ? last.y + size * .39 : last.x;
  if (holding) target = old;
  if (fetching) {
    target = across(onScreen(p, goal.ball));
    along = line + sign * size * .06;
    speed = 1.3;
  }
  for (let k = 0; !holding && !goal && !keeper.dive && k < teams.length; k++) {
    const ball = frames[k], state = teams[k].retrieval;
    const distance = sign * ((p.vertical ? ball.y : ball.x) - along);
    // A stopped rebound can fit between the two boots even though the
    // players' footprints prevent the collector from stepping any closer.
    const stopped = state && !state.hands && !state.collected && !state.ball.va && !state.ball.vb;
    const lateral = across(ball) - p.goal;
    if (stopped && Math.hypot(distance / (p.vertical ? .9 : .65), lateral / (p.vertical ? .65 : .9)) < size) {
      target = p.goal - Math.sign(lateral || 1) * (p.halfMouth + size * .46);
      speed = 2;
      break;
    }
    const shooting = state?.shot === "goal" && !state.deflected && !state.ball.rebounds && sign * state.ball.va < 0;
    if (distance < 0 || (!shooting && distance > nearest)) continue;
    if (shooting && !busy && !keeper.recovery && state.elapsed >= .11) {
      attemptDive(layout[i], state.ball, distance, old);
    }
    const reach = p.halfMouth * .32;
    target = p.goal + Math.max(-reach, Math.min(reach, lateral * .2));
    nearest = shooting ? -1 : distance;
  }
  if (!busy) {
    keeper.clock += dt;
    keeper.recovery = Math.max(0, keeper.recovery - dt);
    if (keeper.dive) {
      keeper.dive.elapsed += dt;
      if (keeper.dive.elapsed >= uprightTime) {
        keeper.dive = undefined;
        keeper.returning = true;
      }
    }
  }
  if (keeper.dive) {
    const { origin, elapsed, side, travel } = keeper.dive;
    const u = Math.max(0, Math.min(1, (elapsed - .04) / (landingTime - .04)));
    target = origin + side * travel * u * u * (3 - 2 * u);
    speed = 2.5;
  } else if (keeper.returning && !fetching && !holding && speed < 2) {
    target = p.goal;
    speed = 1.15;
    if (Math.abs(target - old) < size * .05) keeper.returning = false;
  }
  const limit = busy || keeper.recovery ? 0 : dt * size * speed;
  const step = Math.max(-limit, Math.min(limit, target - old));
  const foot = axes(p, along, old + step);
  const view = axes(p, sign, 0);
  pose.x = foot.x;
  pose.y = foot.y - size * .39;
  pose.away = view.y < 0;
  pose.facing = view.x || 1;
  const row = keeperRow(p.vertical, sign);
  pose.frame = Math.abs(step) > dt * size * .2
    ? strideFrame(keeper.clock * 1.4, view.x, view.y, false) : row + Math.floor(keeper.clock * 2) % 2;
  if (keeper.dive) {
    divePose(keeper, p, pose);
  } else if (fetching) {
    const move = axes(p, -sign, Math.sign(step));
    pose.facing = move.x || 1;
    pose.away = move.y < 0;
    pose.frame = strideFrame(keeper.clock * 1.6, move.x, move.y, false);
    if (!busy && dt && Math.abs(target - old) <= size * .06 && !goal.ball.va) {
      goal.hands = { keeper: i, elapsed: 0, fromNet: true };
      goal.ball.inNet = false;
      keeper.returning = true;
    }
  } else if (keeper.recovery) {
    pose.frame = keeper.action === "parry" ? row + (keeper.recovery > .17 ? 7 : 6)
      : swing(.3 - keeper.recovery, keeper.action === "clear", view.x, view.y);
    pose.facing = keeper.facing;
  }
}

export function save(layout: Layout, i: number, team: Team, point: Point & { lift: number }, velocity: Point,
  normal: Point) {
  const { size, ground: p, keeper } = layout[i];
  const speed = Math.hypot(velocity.x, velocity.y);
  const impact = -(normal.x * velocity.x + normal.y * velocity.y);
  const state = team.retrieval!;
  if (keeper.rush) {
    keeper.rush.retreat = true;
    if (keeper.rush.tackle) keeper.rush.tackle.contact = true;
  }
  if (keeper.dive) {
    keeper.dive.parried = true;
    return axes(p, speed * .46 * keeper.sign, speed * .44 * keeper.dive.side);
  }
  if (speed < (p.high - p.low) * .62 && (keeper.rush?.tackle || impact > speed * .75)) {
    state.hands = { keeper: i, elapsed: 0 };
    Object.assign(state.ball, relative(p, point), { va: 0, vb: 0, vz: 0, height: 0, inNet: false });
    return;
  }
  // Direct a hard or stretching save out into play, away from the centre.
  const side = Math.sign((p.vertical ? normal.x : normal.y) || (p.vertical ? velocity.x : velocity.y) || 1);
  if (!keeper.rush?.tackle) {
    keeper.recovery = .3;
    keeper.action = "parry";
    keeper.facing = p.vertical ? side * keeper.sign : keeper.sign;
  }
  return axes(p, speed * .48 * keeper.sign, speed * .3 * side);
}

function outlet(layout: Layout, team: Team, poses: Pose[], busy: Set<number>, radius: number,
  keeper: number, source: Point) {
  const { size, ground: p } = layout[keeper];
  const boots = poses.map(actor => ({ x: actor.x, y: actor.y + size * .39 }));
  // A crowded goalmouth calls for a clearance even if a distant lane is open.
  if (boots.some((b, j) => j !== keeper && Math.hypot(b.x - source.x, b.y - source.y) < size * 1.35)) return;
  const lane = passingLane(boots, size, contactReach(size, radius) + size * .08, keeper, source);
  let best = -Infinity, target: Point | undefined;
  // Every group keeps its own ball, even when another group's keeper saves it.
  for (let j = team.first; j < team.first + team.count; j++) {
    if (busy.has(j)) continue;
    const end = boots[j];
    const ahead = layout[keeper].keeper.sign * (p.vertical ? end.y - source.y : end.x - source.x);
    if (ahead < size * .7 || ahead > (p.high - p.low) * .52) continue;
    const score = lane(j, end);
    if (score > best) {
      best = score;
      target = end;
    }
  }
  return target && relative(p, target);
}

// Gather, hold at chest height, then drop to the kicking foot. Commit to
// an open passing lane during the wind-up, otherwise clear upfield.
export function distribute(layout: Layout, team: Team, frame: Frame, poses: Pose[], busy: Set<number>,
  unavailable: boolean, radius: number, dt: number) {
  const state = team.retrieval!;
  const hands = state.hands!;
  const i = hands.keeper;
  const { size, ground: p, keeper } = layout[i];
  const actor = poses[i], view = axes(p, keeper.sign, 0);
  const tackle = keeper.rush?.tackle;
  if (tackle) {
    const reach = lowGloves(tackle, tackle.elapsed, size);
    frame.x = actor.x + reach.x;
    frame.y = actor.y + size * .39 + reach.y;
    frame.lift = reach.z;
    frame.inNet = false;
    hands.elapsed = .15;
    return;
  }
  const before = hands.elapsed;
  if (!unavailable) hands.elapsed += dt;
  const t = hands.elapsed;
  const gather = Math.min(1, t / (hands.fromNet ? .4 : .2));
  const drop = Math.max(0, Math.min(1, (t - .72) / .4));
  const start = onScreen(p, state.ball);
  const reach = size * (p.vertical ? .07 + drop * .2 : .22 + drop * .05);
  frame.x = start.x + (actor.x + view.x * reach - start.x) * gather;
  frame.y = start.y + (actor.y + size * .39 + view.y * reach - start.y) * gather;
  frame.lift = size * .53 * gather * (1 - drop * drop);
  if (hands.fromNet && gather < .33) {
    actor.facing = p.vertical ? 1 : -keeper.sign;
    actor.away = p.vertical && keeper.sign > 0;
    actor.frame = keeperRow(p.vertical, -keeper.sign) + 2;
  } else if (hands.fromNet && gather < 1) {
    // Turn through profile with the ball at arm's length, then tuck it
    // against the chest. Never draw the ball straight through the back.
    const turn = (gather - .33) / .67;
    const side = Math.sign(p.goal - (p.vertical ? start.x : start.y)) || 1;
    const arc = Math.sin(turn * Math.PI) * size * .26 * side;
    if (p.vertical) {
      frame.x += arc;
      actor.facing = side;
      actor.away = keeper.sign < 0 && turn > .8;
    } else {
      frame.y += arc;
      actor.facing = 1;
      actor.away = side < 0;
    }
    actor.frame = keeperRow(!p.vertical, side) + 3 + Math.floor(turn * 3);
  } else {
    actor.frame = keeperRow(p.vertical, keeper.sign) + 2 + Math.floor(3 * gather);
  }
  frame.inNet = false;
  if (before < .67 && t >= .67) hands.target = outlet(layout, team, poses, busy, radius, i, frame);
  const end = hands.target && onScreen(p, hands.target);
  const dx = end ? end.x - frame.x : view.x, dy = end ? end.y - frame.y : view.y;
  if (t >= .67) {
    actor.frame = swing(t - 1.12, !end, dx, dy);
    actor.facing = kickFacing(dx, dy);
  }
  if (t < 1.12) return;
  state.hands = undefined;
  // A point-blank goal can stop the shooter's clock mid-swing. Don't
  // replay the rest of that kick when the keeper puts the ball back in play.
  state.elapsed = Math.max(state.elapsed, .35);
  keeper.recovery = .3;
  keeper.action = end ? "pass" : "clear";
  keeper.facing = actor.facing;
  frame.kick = i;
  const distance = Math.hypot(dx, dy) || 1;
  const speed = end ? Math.sqrt(2 * rollingDeceleration(p) * distance + size ** 2)
    : (p.high - p.low) * .72;
  return { x: speed * dx / distance, y: speed * dy / distance, z: end ? 0 : (p.sideHigh - p.sideLow) * .32 };
}
