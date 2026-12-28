import type { FieldFrame } from "./contacts.ts";
import { aim, relative } from "./shots.ts";
import { strideFrame, type arrange, type ballGroups } from "./movement.ts";

type Layout = ReturnType<typeof arrange>;
type Team = ReturnType<typeof ballGroups>[number];
type Frame = FieldFrame["frames"][number];

interface Action {
  kind: "goal" | "miss" | "save" | "rest" | "signal" | "welcome";
  player: number;
  partner: number;
  lookAt?: number;
  start: number;
  duration: number;
}

const styles = ["finisher", "playmaker", "dribbler"] as const;

export function practice(first: number, count: number, roster?: { key: string }[]) {
  // Pick a stable mix once per roster. No random choices during a wind-up.
  const habits: (typeof styles[number])[] = [];
  if (roster) for (let i = first; i < first + count; i++) {
    let seed = 0;
    for (const char of roster[i].key) seed = (seed * 31 + char.charCodeAt(0)) >>> 0;
    let index = seed % styles.length;
    while (habits.length < styles.length && habits.includes(styles[index])) index = (index + 1) % styles.length;
    habits.push(styles[index]);
  }
  return {
    styles: habits, dribbled: -1, regroupAt: 0,
    action: undefined as Action | undefined, nextBreak: 5 + first % 5, turn: 0, welcome: -1, greetUntil: 0,
    time: 0, defender: -1, rotation: first + count - 1, nextTurn: 1.6,
    scan: 0, x: 0, y: 0, pressing: false,
  };
}

// A single short exchange per group. Never interrupt a run onto a pass,
// a live shooting opportunity, chat or a player coming off the bench.
export function activity(team: Team, last: Frame | undefined, reserved: Set<number>, size: number) {
  if (!last) return;
  const { practice: play, retrieval, first, count, from, to } = team;
  const now = play.time;
  if (play.welcome >= 0 && now > play.greetUntil) play.welcome = -1;
  if (play.action && (now >= play.action.start + play.action.duration ||
      reserved.has(play.action.player) || reserved.has(play.action.partner) ||
      (!retrieval && (play.action.kind === "miss" || play.action.kind === "save")))) play.action = undefined;
  const ball = retrieval?.ball;
  if (retrieval?.shot === "goal" && !retrieval.hands && !retrieval.reacted && (ball.inNet || ball.offBoardOrPost || retrieval.parried)) {
    retrieval.reacted = true;
    const player = retrieval.shooter ?? from;
    const shooter = last.poses[player - first];
    const clear = Math.hypot(last.x - shooter.x, last.y - shooter.y - size * .39) > size * 1.5;
    const collector = retrieval.restart ? from : -1;
    if (!reserved.has(player) && player !== collector && (ball.inNet || clear)) {
      let partner = -1;
      if (ball.inNet) {
        for (let i = first; i < first + count; i++) {
          if (i !== player && i !== collector && !reserved.has(i)) { partner = i; break; }
        }
      }
      play.action = { player, partner, start: now, duration: ball.inNet ? .76 : .46,
        kind: ball.inNet ? "goal" : retrieval.parried ? "save" : "miss" };
    }
  }
  if (!play.action && (now >= play.nextBreak || play.welcome >= 0) && !retrieval &&
      !team.counter && !team.carry && !team.shooting && !team.restarting && !team.quick) {
    let player = -1, partner = -1;
    const solo = count === 1 && last.poses[0].frame >= 88 && last.poses[0].frame < 120;
    const settled = count > 1 && from === to && team.elapsed < .2 && !reserved.has(from);
    for (let j = 0; j < count; j++) {
      const i = first + (j + play.turn) % count;
      if (reserved.has(i) || i === play.welcome || (!solo && (i === from || i === to))) continue;
      const run = team.runs[i - first];
      if (run && team.clocks[i - first] < run.start + run.duration) continue;
      if (!settled && last.poses[i - first].frame < 88) continue;
      if (player < 0) player = i;
      else { partner = i; break; }
    }
    const greeting = play.welcome >= 0;
    if (greeting && player < 0 && settled && from !== play.welcome) player = from;
    if (player >= 0) {
      if (partner < 0 && settled) partner = from;
      const signal = !greeting && partner >= 0 && play.turn % 2 === 0;
      play.action = { kind: greeting ? "welcome" : signal ? "signal" : "rest",
        player, partner: signal ? partner : -1, lookAt: greeting ? play.welcome : undefined,
        start: now, duration: signal ? 1.2 : .86 };
      play.welcome = -1;
      play.nextBreak = now + 6 + (++play.turn * 7 + first) % 5;
    } else play.nextBreak = now + .18;
  }
  const action = play.action;
  if (!action) return;
  reserved.add(action.player);
  if (action.partner >= 0) reserved.add(action.partner);
}

// Bring back one displaced runner at a time. Keep their route available
// to the pass planner so the ball can still meet them on the way home.
export function regroup(layout: Layout, team: Team, last: Frame, reserved: Set<number>) {
  const { practice: play, first, clocks, runs } = team;
  if (!last || play.time < play.regroupAt || team.count < 2 || team.shooting || team.counter ||
      team.restarting || team.retrieval) return;
  play.regroupAt = play.time + 2.4;
  let far = 1.85, chosen = -1;
  for (let j = 0; j < team.count; j++) {
    const i = first + j, run = runs[j];
    if (i === team.from || i === team.to || reserved.has(i) ||
      (run && clocks[j] < run.start + run.duration)) continue;
    const home = layout[i], at = last.poses[j];
    const distance = Math.hypot(home.x - at.x, home.y - at.y) / home.size;
    if (distance > far) { chosen = j; far = distance; }
  }
  if (chosen < 0) return;
  const home = layout[first + chosen], at = last.poses[chosen];
  const foot = (point: { x: number; y: number }) => relative(home.ground, { x: point.x, y: point.y + home.size * .39 });
  const start = foot(at), end = foot(home);
  runs[chosen] = {
    regroup: true, start: clocks[chosen], duration: far / 1.46, travel: far / 1.46, hold: .35,
    origin: { x: start.a, y: start.b }, destination: { x: end.a, y: end.b },
    facing: Math.atan2(last.y - home.y, last.x - home.x),
  };
}

export function gesture(team: Team, frame: Frame, last: Frame) {
  const action = team.practice.action;
  const { player, partner, kind } = action;
  const phase = (team.practice.time - action.start) / action.duration;
  function pose(i: number, other: number, delay: number) {
    const actor = frame.poses[i - team.first], old = last.poses[i - team.first];
    actor.x = old.x;
    actor.y = old.y;
    const x = other >= 0 ? last.poses[other - team.first].x : last.x;
    actor.facing = Math.sign(x - old.x) || old.facing;
    actor.away = kind === "miss" && phase > .48;
    const t = phase - delay;
    const step = Math.floor(phase * 8) % 8;
    if (kind === "miss") actor.frame = (actor.away ? 112 : 104) + step;
    else if (kind === "rest") actor.frame = (phase < .3 || phase > .8 ? 104 : 88) + step;
    else if (t >= 0 && t < (kind === "signal" ? .54 : .86)) actor.frame = 100 + Math.floor(t * 9) % 4;
    else actor.frame = 88 + step;
  }
  pose(player, action.lookAt ?? partner, 0);
  if (partner >= 0) pose(partner, player, kind === "goal" ? .24 : .44);
}

// In a training game the ball stays with the group. The player who wins
// it joins the attack and someone else takes the next defensive shift.
export function changeEnds(team: Team, next: number) {
  const play = team.practice;
  play.defender = -1;
  play.rotation = next;
  play.nextTurn = play.time + 1.1;
}

export function assignDefender(layout: Layout, team: Team, reserved: Set<number>, dt: number) {
  const play = team.practice;
  play.time += dt;
  if (team.count < 3 || !layout[team.first].pitch || (play.time < play.nextTurn && play.defender < 0)) return;
  const { first, count, from, to } = team;
  let available = 0, choice = -1;
  for (let j = 0; j < count; j++) {
    const i = first + (play.rotation - first + j) % count;
    if (reserved.has(i)) continue;
    available++;
    if (i !== from && i !== to && choice < 0) choice = i;
  }
  const current = play.defender;
  if (available < 3 || reserved.has(current) || current === from || current === to) {
    changeEnds(team, first + (play.rotation - first + 1) % count);
    return;
  }
  if (play.time >= play.nextTurn && !team.retrieval && !team.restarting && !team.counter && !team.shooting && choice >= 0) {
    play.defender = choice;
    play.rotation = first + (choice - first + 1) % count;
    play.nextTurn = play.time + 13;
    play.scan = 0;
    team.runs[choice - first] = undefined;
  }
  if (play.defender >= 0) reserved.add(play.defender);
}

// Reconsider the lane four times a second. Between decisions take ordinary
// strides from the last collision-resolved position, even on a slow frame.
export function defend(layout: Layout, team: Team, frame: Frame, last: FieldFrame | undefined, dt: number) {
  const play = team.practice;
  const i = play.defender;
  if (i < 0) return;
  if (!last) { play.scan = 0; return; }
  const { size, pitch } = layout[i];
  const old = last.poses[i], actor = frame.poses[i - team.first];
  const ox = old.x, oy = old.y + size * .39;
  const recovering = frame.inNet || team.retrieval?.hands;
  play.scan -= dt;
  if (play.scan <= 0) {
    play.scan = .24;
    const goal = aim(pitch, "goal", frame);
    const target = team.to !== team.from ? last.poses[team.to] : undefined;
    const dx = (target ? target.x : goal.x) - frame.x;
    const dy = (target ? target.y + size * .39 : goal.y) - frame.y;
    const distance = Math.hypot(dx, dy) || 1;
    // Close the ball in short bursts, leaving a window for a feint or pass.
    play.pressing = !recovering && !team.retrieval && (play.time + team.first * .47) % 3.6 < 1.55;
    const reach = play.pressing ? 0 : Math.min(distance * .42, size * 1.45);
    const x = recovering ? layout[i].x : frame.x + dx * reach / distance;
    const y = recovering ? layout[i].y + size * .39 : frame.y + dy * reach / distance;
    const { vertical, frontLow, frontHigh, sideLow, sideHigh } = pitch;
    play.x = Math.max((vertical ? sideLow : frontLow) + size * .35, Math.min((vertical ? sideHigh : frontHigh) - size * .35, x));
    play.y = Math.max((vertical ? frontLow : sideLow) + size * .4, Math.min((vertical ? frontHigh : sideHigh) - size * .25, y));
  }
  const dx = play.x - ox, dy = play.y - oy;
  const distance = Math.hypot(dx, dy);
  const fast = play.pressing || distance > size;
  const step = Math.min(1, size * dt * (fast ? 1.85 : .95) / (distance || 1));
  actor.x = ox + dx * step;
  actor.y = old.y + dy * step;
  const running = distance > size * .08;
  const x = running ? dx : frame.x - ox, y = running ? dy : frame.y - oy;
  actor.facing = Math.sign(x) || old.facing;
  actor.away = y < -Math.abs(x) * .9;
  actor.frame = running ? strideFrame(play.time * (fast ? 1.9 : 1.35), dx, dy, fast)
    : actor.away ? 112 : y > Math.abs(x) ? 88 : 104;
}
