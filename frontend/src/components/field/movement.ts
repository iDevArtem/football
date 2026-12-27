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
    const unit = Math.min(w * limit, h * (count < 3 ? 0.76 : 0.68), close ? 420 : 92);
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
      size,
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
      inward: Math.sign(-x),
    }));
  });
}

type Layout = ReturnType<typeof arrange>;

export function walk(layout: Layout, i: number, time: number) {
  const home = layout[i];
  const phase = time * 0.52 + i * 2.4;
  const x = home.x + home.reachX * Math.sin(phase);
  const y = home.y + home.reachY * Math.sin(phase * 1.47);
  const facing = home.inward || (Math.cos(phase) >= 0 ? 1 : -1);
  return { x, y, facing };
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
  const { x, y } = walk(layout, i, time);
  const touch = Math.sin(time * Math.PI * 4);
  return {
    x: x + layout[i].size * (0.32 * layout[i].inward + 0.045 * touch),
    y: y + layout[i].size * 0.41,
  };
}

export function playBall(
  layout: Layout,
  time: number,
  group: ReturnType<typeof ballGroups>[number],
  start = 0,
) {
  const { first, count, turn } = group;
  const release = turn - 1.15;
  const index = Math.floor((time - start) / turn);
  const from = first + (index % count);
  const to = first + ((index + 1) % count);
  const possession = start + index * turn;
  const elapsed = time - possession;
  if (elapsed < release) {
    return { ...foot(layout, from, time), kick: -1, lift: 0 };
  }
  // Aim at where the receiver will be, even when the only player is dribbling.
  const a = foot(layout, from, possession + release);
  const b = foot(layout, to, possession + turn);
  const t = (elapsed - release) / (turn - release);
  const travel = t * (1.38 - 0.38 * t);
  return {
    x: a.x + (b.x - a.x) * travel,
    y: a.y + (b.y - a.y) * travel,
    kick: t < 0.19 ? from : -1,
    lift: 4 * t * (1 - t) * layout[from].size * (count > 1 ? 0.25 : 0.12),
  };
}
