import { contactReach, relative, type Finish, type Pitch } from "./shots.ts";
import { goalView, passingLane, type Run } from "./support.ts";

type Point = { x: number; y: number; keeper?: boolean };

export const squareTime = .5;
export type Outlet = { to: number; point: Point; run?: Run };
export type Counter =
  | { kind: "chip" }
  | { kind: "square"; to: number; run?: Run; placement: number }
  | { kind: "round"; via: ReturnType<typeof relative>; end: ReturnType<typeof relative> };

// Unlike a normal shot, a tap-in requires a clear line past the keeper too.
export function openFinish(p: Pitch, boots: Point[], to: number, point: Point, size: number,
  clearance: number, finish: Finish) {
  const lane = passingLane(boots, size, clearance, to, point);
  const near = Math.sign((p.vertical ? point.x : point.y) - p.goal) * .62;
  for (const placement of [near, -near, 0]) {
    const view = goalView(p, point, boots, to, clearance, { ...finish, placement });
    if (view.open && Number.isFinite(lane(-1, view.target))) return { ...view, placement };
  }
}

export function counter(p: Pitch, boots: Point[], from: number, keeper: number, sign: number,
  ball: Point, size: number, radius: number, finish: Finish,
  options: Outlet[]): Counter | undefined {
  const line = sign > 0 ? p.frontLow : p.frontHigh;
  const depth = (point: Point) => sign * ((p.vertical ? point.y : point.x) - line) / size;
  const across = (point: Point) => ((p.vertical ? point.x : point.y) - p.goal) / size;
  const out = depth(boots[keeper]);
  // A late sight of the keeper leaves no time for a new touch.
  if (out < .72 || depth(ball) - out < 1.5) return;
  const clearance = contactReach(size, radius) + size * .08;
  const pass = passingLane(boots, size, clearance + size * .1, from, ball);
  let best = -Infinity, square: Counter | undefined;
  for (const { to, point, run } of options) {
    if (depth(point) < .5 || depth(point) > depth(ball) - .2 ||
      Math.abs(across(point) - across(ball)) < .7 || Math.abs(across(point)) > 2.3) continue;
    const open = openFinish(p, boots, to, point, size, clearance, finish);
    const space = pass(to, point);
    if (!open || !Number.isFinite(space)) continue;
    const score = open.quality + space * .25;
    if (score > best) {
      best = score;
      square = { kind: "square", to, run, placement: open.placement };
    }
  }
  if (square) return square;
  const view = goalView(p, ball, boots, from, clearance, finish);
  if (view.open && Math.abs(across(ball)) < .5 && depth(ball) >= 2.7) return { kind: "chip" };

  // First push beyond the keeper's reach, then cut towards the goal line.
  // Reserve space for the whole stride, including the second touch.
  const point = (d: number, side: number) => {
    const a = line + sign * d * size, b = p.goal + side * size;
    return p.vertical ? { x: b, y: a } : { x: a, y: b };
  };
  const preferred = Math.sign(across(ball) - across(boots[keeper])) || Math.sign(finish.placement) || 1;
  for (const side of [preferred, -preferred]) {
    const wide = across(ball) + side * 1.08;
    if (Math.abs(wide - across(boots[keeper])) < .9 ||
      p.goal + wide * size < p.sideLow + size * .45 || p.goal + wide * size > p.sideHigh - size * .45) continue;
    const via = point(depth(ball) - .86, wide);
    const end = point(Math.max(1.1, depth(ball) - 2.1), Math.max(-1.42, Math.min(wide, 1.42)));
    const lane = (a: Point, b: Point) => Number.isFinite(passingLane(boots, size, size * .7, from, a)(-1, b));
    if (lane(ball, via) && lane(via, end) && goalView(p, end, boots, from, clearance, finish).open) {
      return { kind: "round", via: relative(p, via), end: relative(p, end) };
    }
  }
}
