import { kickFacing, strideFrame, swing, type arrange, type ballGroups, type stepTeam } from "./movement.ts";
import { contactReach, onScreen, relative, rollingDeceleration, type Pitch } from "./shots.ts";
import { passingLane } from "./support.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Frame = ReturnType<typeof stepTeam>;
type Pose = Frame["poses"][number];
type Point = { x: number; y: number };

function axes(p: Pitch, along: number, across: number) {
  return p.vertical ? { x: across, y: along } : { x: along, y: across };
}

// Each keeper row has two ready poses, four gathering the ball and two blocks.
function keeperRow(p: Pitch, sign: number) {
  return !p.vertical ? 192 : sign > 0 ? 176 : 184;
}

// Stay on the grass. Track the ball across the mouth, with a reaction delay
// and a finite sideways step. Leave the pocket clear for a goal pickup.
export function guard(layout: Layout, i: number, teams: Team[], frames: Frame[], pose: Pose,
  last: Pose | undefined, dt: number, busy: boolean) {
  const { keeper, size, ground: p } = layout[i];
  const { sign } = keeper;
  const along = (sign > 0 ? p.frontLow : p.frontHigh) + sign * size * .24;
  const across = (point: Point) => p.vertical ? point.x : point.y;
  const old = last ? across(last) + (p.vertical ? 0 : size * .39) : p.goal;
  let target = p.goal, speed = .72, nearest = Infinity;
  const holding = teams.some(team => team.retrieval?.hands?.keeper === i);
  if (holding) target = old;
  for (let k = 0; !holding && k < teams.length; k++) {
    const ball = frames[k], state = teams[k].retrieval;
    const distance = sign * ((p.vertical ? ball.y : ball.x) - along);
    // A stopped rebound can fit between the two boots even though the
    // players' footprints prevent the collector from stepping any closer.
    const stopped = state && !state.hands && !state.collected && !state.ball.va && !state.ball.vb;
    if ((ball.inNet && distance < 0) || (stopped && Math.abs(distance) < size &&
      Math.abs(across(ball) - p.goal) < p.halfMouth + size)) {
      target = p.goal - Math.sign(across(ball) - p.goal || 1) * (p.halfMouth + size * .46);
      speed = 2;
      break;
    }
    if (distance < 0 || distance > nearest) continue;
    const shooting = state?.shot === "goal" && !state.deflected && sign * state.ball.va < 0;
    const offset = (shooting && state.elapsed > .16 ? across(onScreen(p, state.target)) : across(ball)) - p.goal;
    const reach = p.halfMouth * (shooting ? .55 : .32);
    target = p.goal + Math.max(-reach, Math.min(reach, offset * (shooting ? .68 : .2)));
    nearest = shooting ? -1 : distance;
  }
  if (!busy) {
    keeper.clock += dt;
    keeper.recovery = Math.max(0, keeper.recovery - dt);
  }
  const limit = busy || keeper.recovery ? 0 : dt * size * speed;
  const step = Math.max(-limit, Math.min(limit, target - old));
  const foot = axes(p, along, old + step);
  const view = axes(p, sign, 0);
  pose.x = foot.x;
  pose.y = foot.y - size * .39;
  pose.away = view.y < 0;
  pose.facing = view.x || 1;
  const row = keeperRow(p, sign);
  pose.frame = Math.abs(step) > dt * size * .2
    ? strideFrame(keeper.clock * 1.4, view.x, view.y, false) : row + Math.floor(keeper.clock * 2) % 2;
  if (keeper.recovery) {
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
  if (speed < (p.high - p.low) * .62 && impact > speed * .75) {
    state.hands = { keeper: i, elapsed: 0 };
    Object.assign(state.ball, relative(p, point), { va: 0, vb: 0, vz: 0, height: 0, inNet: false });
    return;
  }
  // Direct a hard or stretching save out into play, away from the centre.
  keeper.recovery = .3;
  keeper.action = "parry";
  const side = Math.sign((p.vertical ? normal.x : normal.y) || (p.vertical ? velocity.x : velocity.y) || 1);
  keeper.facing = p.vertical ? side * keeper.sign : keeper.sign;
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
  const before = hands.elapsed;
  if (!unavailable) hands.elapsed += dt;
  const t = hands.elapsed;
  const gather = Math.min(1, t / .2);
  const drop = Math.max(0, Math.min(1, (t - .72) / .4));
  const start = onScreen(p, state.ball);
  const reach = size * (p.vertical ? .07 + drop * .2 : .22 + drop * .05);
  frame.x = start.x + (actor.x + view.x * reach - start.x) * gather;
  frame.y = start.y + (actor.y + size * .39 + view.y * reach - start.y) * gather;
  frame.lift = size * .53 * gather * (1 - drop * drop);
  actor.frame = keeperRow(p, keeper.sign) + 2 + Math.floor(3 * gather);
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
  keeper.recovery = .3;
  keeper.action = end ? "pass" : "clear";
  keeper.facing = actor.facing;
  frame.kick = i;
  const distance = Math.hypot(dx, dy) || 1;
  const speed = end ? Math.sqrt(2 * rollingDeceleration(p) * distance + size ** 2)
    : (p.high - p.low) * .72;
  return { x: speed * dx / distance, y: speed * dy / distance, z: end ? 0 : (p.sideHigh - p.sideLow) * .32 };
}
