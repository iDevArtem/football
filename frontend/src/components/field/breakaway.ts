import { passProgress, strideFrame, type arrange, type ballGroups, type stepTeam } from "./movement.ts";
import type { FieldFrame } from "./contacts.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Frame = ReturnType<typeof stepTeam>;
type Point = { x: number; y: number };

export interface Rush {
  team: number;
  carrier: number;
  retreat: boolean;
  tackle?: { elapsed: number; direction: Point; travel: number; contact: boolean };
}

const stretch = .3;
const rise = .8;

// The gloves extend in front of the planted boots, then pull back under
// the chest. The direction is locked at take-off so a sidestep can beat it.
export function lowGloves(tackle: NonNullable<Rush["tackle"]>, time: number, size: number) {
  const reach = Math.max(0, Math.min(1, time / stretch, (rise - time) / .4));
  const distance = size * (.14 + reach * .31);
  return { x: tackle.direction.x * distance, y: tackle.direction.y * distance, z: size * (.32 - reach * .25) };
}

function openLane(field: FieldFrame, start: Point, ball: Point, keeper: number, carrier: number, size: number) {
  const dx = ball.x - start.x, dy = ball.y - start.y;
  const length = dx * dx + dy * dy;
  return !field.poses.some((actor, j) => {
    if (j === keeper || j === carrier) return false;
    const x = actor.x - start.x, y = actor.y + size * .39 - start.y;
    const t = (x * dx + y * dy) / length;
    return t > 0 && t < 1 && Math.hypot(x - dx * t, y - dy * t) < size * .56;
  });
}

// Each group owns a separate ball. Pick the nearest clear approach and
// stay with that carrier until the duel ends, even when a second group moves.
export function closeDown(layout: Layout, i: number, teams: Team[], frames: Frame[], field: FieldFrame,
  pose: Frame["poses"][number], busy: Set<number>, home: Point, dt: number, fetching: boolean) {
  const { keeper, size, ground: p } = layout[i];
  const last = field.poses[i];
  const foot = { x: last.x, y: last.y + size * .39 };
  const depth = (point: Point) => keeper.sign * (p.vertical ? point.y - home.y : point.x - home.x);
  const across = (point: Point) => p.vertical ? point.x - home.x : point.y - home.y;
  const advanced = depth(foot);
  if (!keeper.rush && !fetching && !busy.has(i) && !keeper.returning) {
    let nearest = Math.min(size * 3.4, (p.high - p.low) * .29);
    for (let k = 0; k < teams.length; k++) {
      const team = teams[k], ball = frames[k], owner = field.poses[team.from];
      if (team.retrieval || team.restarting || passProgress(team) || busy.has(team.from)) continue;
      const distance = depth(ball);
      if (distance < size * .64 || distance > nearest ||
        Math.abs(across(ball)) > p.halfMouth + distance * .45) continue;
      const feet = { x: owner.x, y: owner.y + size * .39 };
      if (depth(feet) < distance - size * .06 || Math.hypot(feet.x - ball.x, feet.y - ball.y) > size * .54) continue;
      const approaching = depth(field.frames[k]) - distance > size * dt * .12;
      if (!approaching && !(team.shooting && depth(feet) > distance)) continue;
      if (!openLane(field, home, ball, i, team.from, size)) continue;
      nearest = distance;
      keeper.rush = { team: k, carrier: team.from, retreat: false };
    }
  }
  const rush = keeper.rush;
  if (!rush) return false;
  const team = teams[rush.team], ball = frames[rush.team];
  const state = team.retrieval;
  const dx = ball.x - foot.x, dy = ball.y - foot.y;
  const gap = Math.hypot(dx, dy);
  const ahead = depth(ball) - advanced;
  const crossing = team.counter?.kind === "round" && !!team.carry;
  if (!rush.tackle && !rush.retreat) {
    // Stay square to an incoming shot at the new depth. The normal shot
    // and corner-dive logic still decides the save.
    if (!fetching && state?.shot === "goal" && !state.deflected && !state.ball.rebounds &&
      keeper.sign * state.ball.va < 0 && ahead > 0) return false;
    // Test the last resolved positions, including detours around other players.
    const owner = field.poses[rush.carrier], previous = field.frames[rush.team];
    const shielded = (owner.x - previous.x) * dx + (owner.y + size * .39 - previous.y) * dy < -size * .06 * gap;
    if (fetching || state || (shielded && !crossing) || team.from !== rush.carrier || passProgress(team) || busy.has(rush.carrier) ||
      ahead < size * .1 || Math.abs(across(ball)) > p.halfMouth + depth(ball) * .65 ||
      depth(ball) > size * 3.8 || !openLane(field, foot, ball, i, rush.carrier, size)) {
      rush.retreat = true;
    } else if (!shielded && !busy.has(i) && gap < size * 1.06 && ahead > gap * .58) {
      rush.tackle = { elapsed: 0, direction: { x: dx / gap, y: dy / gap },
        travel: Math.min(size * .52, Math.max(0, gap - size * .56)), contact: false };
    }
  }
  const delta = busy.has(i) ? 0 : dt;
  keeper.clock += delta;
  pose.x = last.x;
  pose.y = last.y;
  if (rush.tackle) {
    const tackle = rush.tackle, dir = tackle.direction;
    const advance = Math.min(delta, Math.max(0, stretch - tackle.elapsed)) / stretch;
    pose.x += dir.x * tackle.travel * advance;
    pose.y += dir.y * tackle.travel * advance;
    tackle.elapsed += delta;
    pose.away = dir.y < -Math.abs(dir.x) * .9;
    pose.facing = Math.sign(dir.x) || 1;
    const view = Math.abs(dir.y) < Math.abs(dir.x) * .9 ? 2 : pose.away ? 1 : 0;
    pose.frame = 264 + view * 16 + Math.min(15, Math.floor(tackle.elapsed * 16 / rise));
    if (tackle.elapsed >= rise) {
      rush.tackle = undefined;
      rush.retreat = true;
    }
    return true;
  }

  // Run along the angle between the ball and goal centre. Leave room for
  // a last stride and the reach of the gloves, without pushing the striker.
  const fraction = rush.retreat ? 0 : Math.min(.74, size * 2.1 / depth(ball));
  const x = home.x + (ball.x - home.x) * fraction - foot.x;
  const y = home.y + (ball.y - home.y) * fraction - foot.y;
  const distance = Math.hypot(x, y);
  const speed = rush.retreat ? 2.5 : 1.94;
  const step = Math.min(distance, size * speed * delta);
  if (distance > 0) {
    pose.x += x * step / distance;
    pose.y += y * step / distance;
  }
  pose.facing = Math.sign(x) || last.facing;
  pose.away = y < -Math.abs(x) * .9;
  pose.frame = step > size * dt * .2 ? strideFrame(keeper.clock * 2.6, x, y)
    : !p.vertical ? 192 : keeper.sign > 0 ? 176 : 184;
  if (rush.retreat && distance <= step) keeper.rush = undefined;
  return true;
}
