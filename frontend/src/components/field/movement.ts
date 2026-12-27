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
    const unit = Math.min(w * limit, h * (count < 3 ? 0.76 : 0.68), close ? 360 : 108);
    const dx = Math.min((w - unit) * 0.42, w * 0.255, unit * (close ? 0.78 : 1.02));
    const dy = Math.min(h * 0.5 - unit * 0.61, unit * 0.34);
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
        [-0.6, -1],
        [0.75, -0.9],
        [-1, 1],
        [0.35, 1],
      ],
    ][count];
    return positions.map(([x, y]) => ({
      x: x * dx,
      y: y * dy,
      size: unit,
      reachX: count === 1 ? Math.min(w * 0.18, (w - unit) * 0.37) : Math.min(dx * 0.17, unit * 0.13),
      reachY: Math.min(unit * 0.06, Math.max(0, h * 0.5 - unit * 0.61 - Math.abs(y * dy))),
    }));
  }
  const cols = Math.min(count, Math.ceil(Math.sqrt((count * w) / h)));
  return cells(count, w * 0.92, h, cols)
    .map((spot) => {
      const size = Math.min(spot.w * 0.82, spot.h * 0.73, close ? 260 : 82);
      return {
        x: spot.x - w * 0.46,
        y: spot.y - h * 0.5,
        size,
        reachX: spot.w * 0.09,
        reachY: spot.h * 0.05,
      };
    })
    .sort((a, b) => a.y - b.y || Math.abs(a.x) - Math.abs(b.x));
}

export function arrange(groups: number[], width: number, height: number, close = false) {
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
  return areas.flatMap((area, team) => {
    const compact = area.h < 146;
    const multiline = area.h >= 170;
    const headroom = close ? 0 : multiline ? 100 : compact ? 38 : Math.min(74, area.h * 0.28 + 13);
    const spots = formation(groups[team], area.w, Math.max(1, area.h - headroom), close);
    return spots.map(({ x, y, size, reachX, reachY }, i) => ({
      x: area.x + x,
      y: area.y + headroom / 2 + y,
      // Farther players are slightly smaller without enlarging the cell.
      size: size * (1 - (close ? .16 : .09) * (1 - (area.y + y) / height)),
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
      solo: spots.length === 1,
    }));
  });
}

type Layout = ReturnType<typeof arrange>;

// Rows 0–2 of each 8×8 atlas are a full stride. Row 3 plants the foot
// and turns towards the camera. Mirror only at the front-facing pose.
export function strideFrame(cycle: number) {
  return Math.floor((cycle % 1) * 24);
}

function dribble(home: Layout[number], i: number, time: number) {
  const distance = home.reachX * 2;
  const strides = Math.max(1, Math.round(distance / (home.size * .7)));
  const run = strides * (.84 + (i % 3) * .04);
  const pivot = .32;
  const leg = run + pivot * 2;
  const clock = time + leg * (.5 + i * .73);
  const facing = Math.floor(clock / leg) % 2 ? -1 : 1;
  const elapsed = clock % leg;
  const progress = Math.min(1, Math.max(0, (elapsed - pivot) / run));
  const cycle = strides * progress;
  const turn = Math.max(0, 1 - Math.min(elapsed, leg - elapsed) / pivot);
  const plant = turn * turn * (3 - 2 * turn);
  const touch = cycle % .5;
  return {
    x: home.x + facing * distance * (progress - .5),
    y: home.y + home.reachY * facing * Math.sin(progress * Math.PI),
    facing,
    frame: turn ? 23 + Math.ceil(turn * 8) : strideFrame(cycle),
    lead: facing * (1 - plant) * (.245 + .055 * Math.sin(touch * Math.PI * 2)),
    contact: turn === 0 && touch < .09,
  };
}

export function walk(layout: Layout, i: number, time: number) {
  const home = layout[i];
  if (home.solo) return dribble(home, i, time);
  const phase = time * (1.42 + (i % 4) * .08) + i * 2.4;
  return {
    x: home.x + home.reachX * Math.sin(phase),
    y: home.y + home.reachY * Math.sin(phase * 1.47),
    facing: home.inward,
    frame: 48 + Math.floor(((phase * 2 / Math.PI) % 1) * 16),
    lead: home.inward * .235,
    contact: false,
  };
}

// The first slot in each group belongs to the author. Keep each passing cycle local.
export function ballGroups(sizes: number[]) {
  let first = 0;
  return sizes.map((count, team) => {
    const group = { first, count, turn: 2.4 + team * 0.19 };
    first += count;
    return group;
  });
}

function foot(layout: Layout, i: number, time: number) {
  const { x, y, lead, contact } = walk(layout, i, time);
  return {
    x: x + layout[i].size * lead,
    y: y + layout[i].size * .39,
    contact,
  };
}

export function playBall(
  layout: Layout,
  time: number,
  group: ReturnType<typeof ballGroups>[number],
  start = 0,
) {
  const { first, count, turn } = group;
  if (count === 1) {
    const { x, y, contact } = foot(layout, first, time);
    return { x, y, kick: contact ? first : -1, lift: 0, strike: undefined };
  }
  const release = turn - 1.15;
  const index = Math.floor((time - start) / turn);
  const from = first + (index % count);
  const to = first + ((index + 1) % count);
  const possession = start + index * turn;
  const elapsed = time - possession;
  // Rows 4–5 cover the wind-up, contact (frame 41) and follow-through.
  const frame = 41 + Math.floor((elapsed - release) * 20);
  const strike = frame >= 32 && frame < 48 ? { player: from, frame } : undefined;
  if (elapsed < release) {
    return { ...foot(layout, from, time), strike, kick: -1, lift: 0 };
  }
  // Aim at where the receiver will be, including their step during the pass.
  const a = foot(layout, from, possession + release);
  const b = foot(layout, to, possession + turn);
  const t = (elapsed - release) / (turn - release);
  const travel = t * (1.38 - 0.38 * t);
  return {
    x: a.x + (b.x - a.x) * travel,
    y: a.y + (b.y - a.y) * travel,
    strike,
    kick: t < 0.19 ? from : -1,
    lift: 4 * t * (1 - t) * layout[from].size * 0.25,
  };
}
