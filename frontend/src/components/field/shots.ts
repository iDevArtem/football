// Coordinates in the centre slices of park-portrait and park-wide (see
// playground.css). The actors' safe area is smaller than the fenced turf.
export function pitchBounds(width: number, height: number, left: number, top: number) {
  const vertical = height > width;
  const x = (px: number) => px * width / (vertical ? 530 : 972) - left;
  const y = (px: number) => px * height / (vertical ? 1060 : 547) - top;
  // Along runs from one goal to the other, across runs between side boards.
  return vertical ? {
    vertical, low: y(153), high: y(874), netLow: y(112), netHigh: y(908),
    sideLow: x(51), sideHigh: x(461), goal: x(253), halfMouth: width * 40 / 530,
  } : {
    vertical, low: x(73), high: x(895), netLow: x(52), netHigh: x(916),
    sideLow: y(74), sideHigh: y(451), goal: y(260), halfMouth: height * 46 / 547,
  };
}

export type Pitch = ReturnType<typeof pitchBounds>;
export type Shot = "bank" | "goal";
export const flightTime = 2.35;

interface Point { x: number; y: number }
export interface Strike { shot: Shot; seconds: number; start: Point; end: Point }

function boardSide(pitch: Pitch, across: number, target: number) {
  const middle = (pitch.sideLow + pitch.sideHigh) / 2;
  // In midfield, play off the board on the side of the next step.
  return Math.abs(across - middle) < (pitch.sideHigh - pitch.sideLow) * .08
    ? Math.sign(target - across) || 1 : Math.sign(middle - across);
}

export function shotFacing(pitch: Pitch, shot: Shot, start: Point, end: Point) {
  if (shot === "bank") {
    return pitch.vertical ? boardSide(pitch, start.x, end.x) : Math.sign(end.x - start.x);
  }
  return pitch.vertical ? Math.sign(pitch.goal - start.x) : Math.sign((pitch.low + pitch.high) / 2 - start.x);
}

export function longShot(
  pitch: Pitch, shot: Shot, start: Point, end: Point, seconds: number, radius: number,
) {
  const { vertical, low, high, netLow, netHigh, sideLow, sideHigh, goal, halfMouth } = pitch;
  const along = vertical ? start.y : start.x;
  const across = vertical ? start.x : start.y;
  const finish = vertical ? end.y : end.x;
  const target = vertical ? end.x : end.y;
  const toScreen = (a: number, b: number) => vertical ? { x: b, y: a } : { x: a, y: b };
  const t = Math.min(1, Math.max(0, seconds / flightTime));

  if (shot === "bank") {
    // Mirror the destination across the board so the incidence and
    // reflection angles agree. The ball loses speed on impact and rolls out.
    const wall = boardSide(pitch, across, target) < 0 ? sideLow + radius : sideHigh - radius;
    const unfolded = 2 * wall - target;
    const impact = (wall - across) / (unfolded - across);
    const hit = impact / (impact + (1 - impact) * 2.3);
    const back = (t - hit) / (1 - hit);
    const p = t < hit ? impact * t / hit : impact + (1 - impact) * back * (1.7 - .7 * back);
    const b = across + (unfolded - across) * p;
    return {
      ...toScreen(along + (finish - along) * p, t < hit ? b : 2 * wall - b),
      lift: t < hit ? radius * 2 * Math.sin(Math.PI * t / hit) : 0,
      inNet: false,
    };
  }

  const far = along < (low + high) / 2;
  const line = far ? high : low;
  const depth = Math.max(0, Math.abs((far ? netHigh : netLow) - line) - radius);
  const net = line + (far ? depth : -depth);
  const aim = goal + Math.sign(across - goal) * Math.max(0, halfMouth - radius) * .36;
  // A low shot, a brief settle against the net, then a slower roll back.
  const out = Math.min(1, t / .35);
  const back = Math.max(0, (t - .46) / .54);
  const p = out * (1.18 - .18 * out);
  const q = back * (1.76 - .76 * back);
  const a = along + (net - along) * p + (finish - net) * q;
  const b = across + (aim - across) * p + (target - aim) * q;
  return {
    ...toScreen(a, b),
    lift: 2.6 * radius * Math.sin(Math.PI * out),
    inNet: far ? a > line : a < line,
  };
}
