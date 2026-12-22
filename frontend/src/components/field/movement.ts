// One roaming area per call, in pitch pixels. Each player stays in their group's area.
function grid(count: number, width: number, height: number, columns: number) {
  const rows = Math.ceil(count / columns);
  const w = width / columns;
  const h = height / rows;
  return Array.from({ length: count }, (_, i) => {
    const row = Math.floor(i / columns);
    const length = Math.min(count - row * columns, columns);
    const col = row % 2 ? length - 1 - i % columns : i % columns;
    return { x: width / 2 + (col - (length - 1) / 2) * w, y: (row + .5) * h, w, h };
  });
}

interface Area { x: number; y: number; w: number; h: number }

// Split the longest side by headcount. A group of five needs more space than a lone author.
function partition(groups: number[], area: Area): Area[] {
  if (groups.length === 1) return [area];
  const total = groups.reduce((sum, n) => sum + n, 0);
  let n = groups[0];
  let cut = 1;
  while (cut < groups.length - 1 && n + groups[cut] / 2 < total / 2) n += groups[cut++];
  const a = { ...area };
  const b = { ...area };
  const axis = area.w > area.h ? "x" : "y";
  const length = axis === "x" ? "w" : "h";
  a[length] *= n / total;
  b[length] -= a[length];
  a[axis] -= b[length] / 2;
  b[axis] += a[length] / 2;
  return [...partition(groups.slice(0, cut), a), ...partition(groups.slice(cut), b)];
}

export function arrange(groups: number[], width: number, height: number) {
  let areas = partition(groups.map(n => n + 1), { x: width / 2, y: height / 2, w: width, h: height });
  // Keep even a lone author's message readable next to a very large group.
  if (areas.some(a => a.w < 142 || a.h < 125)) {
    const cols = Math.ceil(Math.sqrt(groups.length * width / height));
    const columns = Math.min(groups.length, Math.max(1, Math.floor(width / 138)), cols);
    areas = grid(groups.length, width, height, columns);
  }
  return areas.flatMap((area, team) => {
    const compact = area.h < 195;
    const headroom = compact ? 36 : 52;
    const fieldHeight = Math.max(1, area.h - headroom);
    const count = groups[team];
    const columns = Math.min(count, Math.max(1, Math.round(Math.sqrt(count * area.w / fieldHeight) * 1.12)));
    const spots = grid(count, area.w, fieldHeight, columns);
    // The short row goes first, leaving more space on either side of the author.
    if (count % columns) spots.forEach(s => { s.y = fieldHeight - s.y; });
    // Place the author at the front so the preview can travel above the group.
    const distance = (s: typeof spots[number]) => Math.abs(s.x - area.w / 2);
    spots.sort((a, b) => a.y - b.y || distance(a) - distance(b));
    const previewWidth = Math.min(width < 620 ? 122 : 148, area.w - 16);
    return spots.map(({ x, y, w, h }, i) => {
      const size = Math.min(76, w * .5, h * .38, Math.min(width, height) * .2,
        Math.sqrt(width * height / groups.length) * .23);
      // Offset neighbours vertically so they cannot walk behind their author's message.
      const stagger = y === spots[0].y && count > 1 && columns > 1 && w < previewWidth * 1.3;
      const reach = Math.min(h * .21, (h * .87 - size * 1.78) / 2, 112);
      const offset = stagger ? reach * (i === 0 ? -.5 : .5) : 0;
      const nameWidth = Math.min(w * .73, Math.max(52, size * 1.7));
      const clearance = i === 0 ? size * 1.32 : Math.max(size * 1.32, nameWidth + 2);
      return {
        x: area.x + (x - area.w / 2) * .87,
        y: area.y + headroom / 2 + (y - fieldHeight / 2) * .87 + offset,
        size, nameWidth,
        preview: i === 0 ? { width: previewWidth, compact, center: area.x,
          range: (area.w - previewWidth) / 2 - 8 } : undefined,
        reachX: Math.max(0, Math.min(w * .26, (w * .87 - clearance) / 2, 165)),
        reachY: reach - Math.abs(offset),
      };
    });
  });
}

type Layout = ReturnType<typeof arrange>;

export function walk(layout: Layout, i: number, time: number) {
  const home = layout[i];
  const phase = time * .52 + i * 2.4;
  const x = home.x + home.reachX * Math.sin(phase);
  const y = home.y + home.reachY * Math.sin(phase * 1.47);
  const facing = Math.cos(phase) >= 0 ? 1 : -1;
  const label = home.preview;
  const shift = label
    ? label.center + Math.max(-label.range, Math.min(label.range, x - label.center)) - x : 0;
  return { x, y, facing, shift };
}

// The first slot in each group belongs to the author. Keep each passing cycle local.
export function ballGroups(sizes: number[]) {
  let first = 0;
  return sizes.map((count, team) => {
    const group = { first, count, turn: 2.4 + team * .19 };
    first += count;
    return group;
  });
}

function foot(layout: Layout, i: number, time: number) {
  const { x, y } = walk(layout, i, time);
  const touch = Math.sin(time * Math.PI * 4);
  return {
    x: x + layout[i].size * (.35 * Math.cos(time * .52 + i * 2.4) + .05 * touch),
    y: y + layout[i].size * .35,
  };
}

export function playBall(layout: Layout, time: number, group: ReturnType<typeof ballGroups>[number], start = 0) {
  const { first, count, turn } = group;
  const release = turn - 1.15;
  const index = Math.floor((time - start) / turn);
  const from = first + index % count;
  const to = first + (index + 1) % count;
  const possession = start + index * turn;
  const elapsed = time - possession;
  if (elapsed < release) {
    return { ...foot(layout, from, time), kick: -1, lift: 0 };
  }
  // Aim at where the receiver will be, even when the only player is dribbling.
  const a = foot(layout, from, possession + release);
  const b = foot(layout, to, possession + turn);
  const t = (elapsed - release) / (turn - release);
  const travel = t * (1.38 - .38 * t);
  return {
    x: a.x + (b.x - a.x) * travel,
    y: a.y + (b.y - a.y) * travel,
    kick: t < .19 ? from : -1,
    lift: 4 * t * (1 - t) * layout[from].size * (count > 1 ? .72 : .24),
  };
}
