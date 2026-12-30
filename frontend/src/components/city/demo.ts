import type { FieldEntry } from "../../types/community";
import { fieldInfo, type City, type EventInfo, type Spot, type Size } from "./map.ts";

// Positions are fractions of the illustrated demo, never geographic coordinates.
const layouts = {
  tall: {
    park: [0.599, 0.505],
    bank: [0.288, 0.227],
    east: [0.78, 0.274],
    island: [0.188, 0.424],
    yard: [0.233, 0.681],
    south: [0.785, 0.771],
  },
  wide: {
    park: [0.545, 0.559],
    bank: [0.17, 0.377],
    east: [0.748, 0.337],
    island: [0.237, 0.666],
    yard: [0.426, 0.31],
    south: [0.839, 0.696],
  },
} satisfies Record<string, Record<string, [number, number]>>;

export function demoLayout({ width, height }: Size) {
  const ratio = width / height;
  return ratio < 0.72 ? "tall" : ratio > 1.42 ? "wide" : "square";
}

export function demoPin(spot: Spot, size: Size) {
  const art = demoLayout(size);
  const [u, v] = art === "square" ? [spot.point.x, spot.point.y] : layouts[art][spot.id];
  return {
    x: Math.max(53, Math.min(size.width - 53, u * size.width)),
    y: Math.max(107, Math.min(size.height - 76, v * size.height)),
    spots: [spot],
  };
}

export function demoCity(calls: FieldEntry[], joined: string[], now: number): City {
  const places = [
    ["park", "Парк Победы", "Центр", 0.548, 0.492],
    ["bank", "Набережная", "Ковалёвка", 0.166, 0.248],
    ["east", "Восточный", "Балашовка", 0.93, 0.219],
    ["island", "Остров", "У реки", 0.12, 0.586],
    ["yard", "Спортивный двор", "Новый", 0.913, 0.51],
    ["south", "Южный", "Центр", 0.47, 0.87],
  ] as const;
  const spots: Spot[] = places.map(([id, name, address, x, y]) => ({
    id,
    name,
    address,
    point: { x, y },
    activities: [],
    demo: true,
  }));
  function game(index: number, hour: number, minute: number, count: number, live = false) {
    const date = new Date(now);
    date.setHours(hour, minute, 0, 0);
    if (!live && +date <= now) date.setDate(date.getDate() + 1);
    const id = spots[index].id + "-game";
    const isJoined = joined.includes(id);
    const occupied = count + Number(isJoined);
    const activity: EventInfo = {
      id,
      title: "Мини-футбол",
      kind: "game",
      start: live ? now - 600000 : +date,
      count: occupied,
      capacity: 10,
      entry: {
        note: live ? "Идёт матч" : "Свободно " + (10 - occupied),
        action: live ? "Расписание" : isJoined ? "Отменить запись" : "Записаться",
      },
      price: 100,
      format: "5×5",
      live,
    };
    spots[index].activities.push(activity);
  }
  game(0, 19, 0, 8);
  game(2, 18, 0, 10, true);
  game(3, 20, 30, 6);
  const unplaced: EventInfo[] = [];
  const hosts = new Map([
    ["yellow", 0],
    ["blue", 1],
    ["white", 2],
    ["orange", 4],
  ]);
  for (const c of calls) {
    if (c.left <= 0) continue;
    const host = spots[hosts.get(c.id)];
    (host?.activities ?? unplaced).push(fieldInfo(c));
  }
  return { spots, unplaced };
}
