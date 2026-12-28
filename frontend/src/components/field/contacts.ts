import { type arrange, type ballGroups, followUp, guardedGoal, headBall, passProgress, prepareRestart, receive, stepTeam, strideFrame } from "./movement.ts";
import { headerContact, jumpingPose, trackHeader } from "./headers.ts";
import { contactReach, moveBall, relative, startRetrieval, sweep } from "./shots.ts";
import { distribute, gloveContact, guard, save } from "./keepers.ts";
import { activity, assignDefender, changeEnds, defend, gesture, regroup } from "./practice.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Frame = ReturnType<typeof stepTeam>;
type Pose = Frame["poses"][number];
interface Point { x: number; y: number }

function canShoot(teams: Team[], team: Team) {
  return !teams.some(other => other !== team && other.shooting);
}

// The footprint is longer in screen Y to leave room for the upper body.
// Approach the route continuously, even when it leads straight through a
// stationary player. Slide along the tangent until the route is clear.
export function separate(poses: Point[], previous: Point[] | undefined, size: number, dt: number,
  busy: Set<number>, arriving: Map<number, number>, collecting = new Set<number>(), anchored = busy) {
  const width = size * .5, height = size * .78;
  const fixed = (i: number) => anchored.has(i) && !arriving.has(i);
  if (previous) poses.forEach((p, i) => {
    const last = previous[i];
    const dx = p.x - last.x, dy = p.y - last.y;
    const limit = busy.has(i) && !arriving.has(i) ? 0 : dt * Math.min(size * 6, arriving.get(i) ?? size * 2.55);
    if (dx * dx + dy * dy > limit * limit) {
      const distance = Math.hypot(dx, dy);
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
        if (Math.abs(y) >= 1) continue;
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

export function firstContact(start: Point & { lift?: number }, end: Point & { lift?: number }, before: Point[], after: Point[], size: number,
  radius: number, owner: number, receiver: number, remaining = 1, canSave?: (i: number) => boolean, only = -1) {
  let hit: { index: number; t: number; nx: number; ny: number; save: boolean } | undefined;
  const count = only < 0 ? after.length : only + 1;
  const reach = contactReach(size, radius);
  for (let i = only < 0 ? 0 : only; i < count; i++) {
    if (i === owner || i === receiver) continue;
    const dx = end.x - start.x - (after[i].x - before[i].x) * remaining;
    const x = end.x - after[i].x;
    if (Math.abs(x) > Math.abs(dx) + reach + size * .1) continue;
    const dy = end.y - start.y - (after[i].y - before[i].y) * remaining;
    const y = end.y - after[i].y - size * .39;
    if (Math.abs(y) > Math.abs(dy) + reach + size * .1) continue;
    const save = !!canSave?.(i);
    const contact = sweep(x - dx, y - dy, 0, dx, dy, 0, reach + (save ? size * .1 : 0));
    if (contact && (start.lift ?? 0) * (1 - contact.t) + (end.lift ?? 0) * contact.t > size * .94) continue;
    if (contact && (!hit || contact.t < hit.t)) hit = { index: i, save, ...contact };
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
    team.reception = undefined;
  }
  const state = team.retrieval;
  state.deflected = true;
  state.ball.rebounds++;
  state.ball.offBoardOrPost = false;
  const width = ground.sideHigh - ground.sideLow;
  const length = ground.high - ground.low;
  Object.assign(state.ball, relative(ground, point), {
    va: (ground.vertical ? vy : vx) / length, vb: (ground.vertical ? vx : vy) / width,
    height: point.lift / width, vz: vz / width, inNet: false,
  });
  Object.assign(frame, moveBall(ground, state.ball, seconds, radius));
}

function resolveContacts(layout: Layout, teams: Team[], frames: Frame[], poses: Pose[],
  previous: FieldFrame, busy: Set<number>, dt: number, radius: number, occupied: Set<number>) {
  const { size } = layout[0];
  const kneeHeight = size * .26;
  const starts = previous.frames.map(({ x, y, lift }) => ({ x, y, lift }));
  const blockers: number[] = [];
  const holding = new Set(teams.flatMap(t => t.retrieval?.hands ? [t.retrieval.hands.keeper] : []));
  let remaining = 1;
  // Resolve events in time order. A boot can block a ball before it reaches
  // another ball, and a rebound can reach a third ball in the same frame.
  for (let n = 0; n < teams.length * 4 && remaining > 1e-6; n++) {
    let hit: { i: number; other: number; player: boolean; save?: boolean; header?: boolean; t: number; nx: number; ny: number; nz: number } | undefined;
    for (let i = 0; i < frames.length; i++) {
      if (previous.frames[i].inNet || teams[i].retrieval?.hands) continue;
      const team = teams[i], state = team.retrieval;
      const a = starts[i], end = frames[i];
      const jump = team.jump;
      if (jump) {
        const player = jump.player;
        const t = headerContact(jump, previous.poses[player], poses[player], a, end, size, radius, remaining);
        if (t !== undefined && (!hit || t < hit.t)) {
          hit = { i, other: player, player: true, header: true, t, nx: 0, ny: 0, nz: 1 };
        }
      }
      // The goalkeeper's glove and outstretched boot have their own
      // height-aware sweep. Do not hit the same foot again on follow-through.
      const chasing = state?.chipped
        ? layout.findIndex(({ keeper }) => keeper?.rush?.team === i && keeper.rush.lob) : -1;
      const dribbling = team.covered > 0 && team.reception && (end.x !== a.x || end.y !== a.y);
      const pressing = team.practice.pressing && team.practice.defender >= 0 && !busy.has(team.from);
      const moving = state ? !state.collected : team.count > 1 && (dribbling || passProgress(team) > 0);
      if (moving || (!state && pressing)) {
        // A boot can push a ball for the entire tick. Do not keep resolving
        // the same resting contact at t=0 and starve a later ball impact.
        const receiver = blockers[i] ?? (!state && !busy.has(team.to) ? team.to : chasing);
        // Once the ball changes direction it can roll back to the kicker
        // or straight into the path of the player chasing it.
        const owner = poses[team.from];
        const incoming = (state?.ball.rebounds || state?.shot === "pass") && !busy.has(team.from) &&
          (a.lift <= radius * .1 || (end.lift <= a.lift && end.lift <= kneeHeight)) &&
          (end.x - a.x) * (owner.x - a.x) + (end.y - a.y) * (owner.y + size * .39 - a.y) > 0;
        const skip = incoming ? -1 : team.from;
        const canSave = (k: number) => {
          const { keeper, ground } = layout[k];
          return !!keeper && !keeper.recovery && !keeper.dive && !keeper.rush?.tackle && !keeper.rush?.lob &&
            !occupied.has(k) && !holding.has(k) &&
            keeper.sign * (ground.vertical ? end.y - a.y : end.x - a.x) < 0 &&
            a.lift < size * .75;
        };
        const foot = firstContact(a, end, previous.poses, poses, size, radius, skip, receiver, remaining, canSave,
          moving ? -1 : team.practice.defender);
        if (foot && (!hit || foot.t < hit.t)) hit = { i, other: foot.index, player: true, nz: 0, ...foot };
      }
      // A keeper can also reach a controlled ball during the wind-up,
      // when the ball itself may not be moving at all.
      for (let k = 0; k < layout.length; k++) {
        const keeper = layout[k].keeper;
        const lob = chasing === k && !state.deflected && !end.inNet;
        if ((!keeper?.dive && !keeper?.rush?.tackle && !lob) || occupied.has(k) || holding.has(k) || blockers[i] === k) continue;
        const glove = gloveContact(layout[k], previous.poses[k], poses[k], a, end, dt, remaining, radius);
        if (glove && (!hit || glove.t < hit.t)) hit = { i, other: k, player: true, save: true, ...glove };
      }
      for (let j = i + 1; j < frames.length; j++) {
        if (previous.frames[j].inNet || teams[j].retrieval?.hands) continue;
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
      const team = teams[i];
      if (hit.header) {
        team.jump.touched = true;
        if (headBall(layout, team, poses, starts[i], radius, busy, canShoot(teams, team))) {
          const state = team.retrieval;
          state.elapsed += dt * remaining;
          Object.assign(frames[i], moveBall(layout[other].ground, state.ball, dt * remaining, radius), { kick: other });
        }
        continue;
      }
      if (hit.save) {
        if (!team.retrieval || team.retrieval.collected) rebound(i, 0, 0, 0);
        const parry = save(layout, other, team, starts[i], a, { x: nx, y: ny });
        if (parry) {
          team.retrieval!.parried = true;
          rebound(i, parry.x, parry.y, 0);
          const keeper = layout[other].keeper;
          if (keeper.action === "clear" && keeper.recovery && keeper.rush?.lob) frames[i].kick = other;
        } else holding.add(other);
        continue;
      }
      const own = other >= team.first && other < team.first + team.count;
      if (own && team.practice.defender === other && starts[i].lift < radius * .8) {
        changeEnds(team, team.from);
        receive(team, other, layout[other].ground, { x: foot.x, y: foot.y + size * .39 }, starts[i]);
        Object.assign(frames[i], starts[i], { lift: 0, inNet: false, kick: -1 });
        continue;
      }
      const arriving = own && !busy.has(other) && a.x * nx + a.y * ny < 0;
      const low = starts[i].lift <= radius * .1;
      if (arriving && (low || (a.z < 0 && starts[i].lift <= kneeHeight)) &&
        canShoot(teams, team) && followUp(layout, team, other, poses, starts[i], radius, busy)) {
        // The outbound shot starts at contact, not at the end of the tick.
        const shot = team.retrieval!;
        shot.elapsed = dt * remaining;
        Object.assign(frames[i], moveBall(layout[other].ground, shot.ball, shot.elapsed, radius), { kick: other });
        continue;
      }
      if (arriving && low) {
        // Cushion a rolling ball at contact instead of waiting for friction
        // to stop it. Solo players keep their existing dribbling circuit.
        if (team.count === 1) rebound(i, 0, 0, 0);
        else {
          const feet = { x: foot.x, y: foot.y + size * .39 };
          receive(team, other, layout[other].ground, feet, starts[i]);
          Object.assign(frames[i], starts[i], { lift: 0, inNet: false, kick: -1 });
        }
        continue;
      }
      const ux = (foot.x - previous.poses[other].x) / dt, uy = (foot.y - previous.poses[other].y) / dt;
      const normal = (a.x - ux) * nx + (a.y - uy) * ny;
      // Keep the exact point of contact even in a crowd. Snapping the ball
      // to the edge of a boot can push it through a second ball.
      rebound(i, ux + .68 * (a.x - ux) - 1.14 * normal * nx, uy + .68 * (a.y - uy) - 1.14 * normal * ny, 0);
    } else {
      // Equal masses, restitution 0.78. Exchange momentum along the line
      // of centres only. A glancing hit retains both tangential velocities.
      const normal = (a.x - b.x) * nx + (a.y - b.y) * ny + (a.z - b.z) * nz;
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
      // A gentle touch against a ball already pinned by a boot should not
      // interrupt the same wind-up on every tick. A hard hit still frees it.
      const soft = t < .001 && -normal < size * 1.5;
      const pinnedA = soft && teams[i].reception && !passProgress(teams[i]) && Math.hypot(a.x, a.y) < .01;
      const pinnedB = soft && teams[other].reception && !passProgress(teams[other]) && Math.hypot(b.x, b.y) < .01;
      const impulse = -(1 + .78) * normal / (pinnedA || pinnedB ? 1 : 2);
      if (!pinnedA) rebound(i, a.x + impulse * nx, a.y + impulse * ny, a.z + impulse * nz);
      if (!pinnedB) rebound(other, b.x - impulse * nx, b.y - impulse * ny, b.z - impulse * nz);
    }
  }
}

function assignPursuit(layout: Layout, team: Team, frame: Frame, poses: Pose[], busy: Set<number>, radius: number) {
  const state = team.retrieval;
  if (team.count < 2 || !state) return;
  if (state.outletRebound === state.ball.rebounds && !busy.has(team.from) &&
      (state.ball.va || state.ball.vb) && !state.ball.inNet) return;
  const goal = state.ball.inNet;
  if (goal) {
    // Lock the assignment at the goal. Only hand it off if the chosen
    // player becomes unavailable before reaching the ball.
    if (state.collected || (state.restart && !busy.has(team.from))) return;
  } else if (!state.ball.rebounds && state.shot !== "pass") return;
  const { size, ground } = layout[team.first];
  if (state.collected) {
    // Play from the pickup spot. Dribbling two resting balls back through
    // each other can otherwise restart the same collision indefinitely.
    const actor = frame.poses[team.from - team.first];
    receive(team, team.from, ground, { x: actor.x, y: actor.y + size * .39 }, frame);
    return;
  }
  const distance = (pose: Pose) => Math.hypot(frame.x - pose.x, frame.y - pose.y - size * .39);
  let nearest = team.from;
  // Re-evaluate from scratch on every bounce. While rolling, keep a small
  // margin for nearly equidistant teammates to avoid trading places each tick.
  const margin = !goal && state.pursuedRebound === state.ball.rebounds ? size * .1 : 0;
  if (state.pursuedRebound < 0) team.lastPasser = team.from;
  state.pursuedRebound = state.ball.rebounds;
  let best = busy.has(nearest) ? Infinity : distance(frame.poses[nearest - team.first]) - margin;
  frame.poses.forEach((pose, j) => {
    const index = team.first + j;
    if (busy.has(index)) return;
    const gap = distance(pose);
    if (gap < best) {
      nearest = index;
      best = gap;
    }
  });
  if (busy.has(nearest) || (!goal && nearest === team.from)) return;
  const actor = frame.poses[nearest - team.first];
  team.from = team.to = nearest;
  state.feet = relative(ground, { x: actor.x, y: actor.y + size * .39 });
  state.elapsed = Math.max(.35, state.elapsed);
  state.strides = 0;
  if (goal) prepareRestart(layout, team, frame, poses, busy, radius);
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
  const reserved = new Set(busy);
  layout.forEach((home, i) => { if (home.keeper) reserved.add(i); });
  const frames = teams.map((team, i) => {
    if (layout[team.from].keeper) {
      team.from = team.to = team.first + Number(!!layout[team.first].keeper);
      team.footing.forEach((foot, j) => { foot.weight = Number(j + team.first === team.from); });
    }
    assignDefender(layout, team, reserved, dt);
    activity(team, previous?.frames[i], reserved, size);
    regroup(layout, team, previous?.frames[i], reserved);
    const frame = stepTeam(layout, team, dt, reserved, radius, canShoot(teams, team), previous?.frames[i], previous?.poses);
    // Keep the planted point through flight and landing, leaving separation
    // free to resolve contact with another player.
    const jump = team.jump;
    if (previous && jump && jump.time > -.12 && jump.time < .24) {
      const pose = frame.poses[jump.player - team.first];
      pose.x = previous.poses[jump.player].x;
      pose.y = previous.poses[jump.player].y;
    }
    if (team.retrieval) team.retrieval.shooter ??= team.from;
    defend(layout, team, frame, previous, dt);
    if (previous && team.practice.action) gesture(team, frame, previous.frames[i]);
    // A marker cannot receive a friendly pass, but must still yield space
    // to the ball carrier and to other defenders in the collision solver.
    if (team.practice.defender >= 0) reserved.delete(team.practice.defender);
    return frame;
  });
  const poses = frames.flatMap(frame => frame.poses);
  layout.forEach((home, i) => {
    if (home.keeper) guard(layout, i, teams, frames, poses[i], arriving.has(i) ? undefined : previous, dt, busy);
  });
  const offsets = poses.map(({ x, y }) => ({ x, y }));
  const collecting = new Set<number>();
  teams.forEach((team, i) => {
    const actor = poses[team.from], ball = frames[i];
    // The ball is behind the line, farther than a boot on the turf.
    // Give the collector room before a player at the post blocks the walk.
    const reach = team.retrieval?.restart ? 1.45 : .8;
    if (team.retrieval && !team.retrieval.collected &&
      Math.hypot(actor.x - ball.x, actor.y + size * .39 - ball.y) < size * reach) collecting.add(team.from);
  });
  separate(poses, previous?.poses, size, dt, busy, arriving, collecting, reserved);
  for (const team of teams) if (team.practice.defender >= 0) reserved.add(team.practice.defender);
  offsets.forEach((p, i) => {
    p.x = poses[i].x - p.x;
    p.y = poses[i].y - p.y;
  });
  const origins = teams.map((team, i) => {
    const frame = frames[i];
    const state = team.retrieval;
    const progress = !state && team.count > 1 ? passProgress(team) : 0;
    // A controlled ball stays planted while its owner pivots around it.
    const origin = progress && previous ? previous.origins[i]
      : team.reception ? { x: 0, y: 0 } : offsets[team.from];
    // A relieved chaser or passer may be far from their regular route.
    // Animate the actual return run while separation steers them back.
    if (previous && dt) frame.poses.forEach((pose, j) => {
      const k = team.first + j;
      if (reserved.has(k) || (k === team.from && (!team.reception || progress < .45))) return;
      if (Math.hypot(offsets[k].x, offsets[k].y) < size * .05) return;
      const dx = pose.x - previous.poses[k].x, dy = pose.y - previous.poses[k].y;
      if (Math.hypot(dx, dy) < size * dt * 1.5) return;
      pose.frame = strideFrame(team.clocks[j] * 2.6, dx, dy);
      pose.facing = Math.sign(dx) || pose.facing;
      pose.away = dy < -Math.abs(dx) * .9;
    });
    if (!state) {
      // A detour changes the release point, never the destination in flight.
      frame.x += origin.x * (1 - progress);
      frame.y += origin.y * (1 - progress);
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
  if (dt && previous) {
    for (const team of teams) {
      if (team.jump || team.loft || team.retrieval?.ball.height) {
        trackHeader(layout, team, poses, reserved, dt, radius, canShoot(teams, team));
      }
    }
    resolveContacts(layout, teams, frames, poses, previous, reserved, dt, radius, busy);
  }
  for (const team of teams) if (team.jump) jumpingPose(team.jump, poses[team.jump.player]);
  teams.forEach((team, i) => {
    const hands = team.retrieval?.hands;
    if (hands) {
      const kick = distribute(layout, team, frames[i], poses, reserved, busy.has(hands.keeper), radius, dt);
      if (!kick) return;
      release(layout, team, frames[i], frames[i], kick.x, kick.y, kick.z, 0, radius);
      // Keep the other runners open until the pass is intercepted or deflected.
      if (kick.receiver !== undefined) {
        const state = team.retrieval!;
        const actor = poses[kick.receiver];
        team.from = team.to = kick.receiver;
        state.feet = relative(ground, { x: actor.x, y: actor.y + size * .39 });
        state.outletRebound = state.ball.rebounds;
      }
    }
  });
  if (dt && previous) {
    teams.forEach((team, i) => {
      // If the rebound stopped first, retrieve() reports the arriving
      // boot instead of a moving-ball contact. Decide once, before control.
      const state = team.retrieval;
      if (state && (state.hands || guardedGoal(layout, state))) return;
      if (state?.collected && state.ball.offBoardOrPost && !state.ball.inNet) {
        if (!reserved.has(team.from) && canShoot(teams, team) &&
          followUp(layout, team, team.from, poses, frames[i], radius, reserved)) {
          frames[i].kick = team.from;
          return;
        }
        state.ball.offBoardOrPost = false;
      }
      assignPursuit(layout, team, frames[i], poses, reserved, radius);
    });
  }
  return { frames, poses, offsets, origins };
}
