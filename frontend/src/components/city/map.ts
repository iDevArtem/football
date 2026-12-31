import type { FieldEntry } from "../../types/community";
import type { GameSummary } from "../../types/domain";
import type { Summary } from "../../types/venues";
import { availability, callCost } from "../community/callLabel.ts";
import { callTitle } from "../field/players.ts";
import { noPlaces, beforeStartStatuses, closedRegistration, gathering, turnout, isLive, gameTerms, registrationStatuses } from "../game/lobby.ts";
import { isTraining } from "../../utils/createGame.ts";
import { getHomeMatchCta } from "../home/homeUtils.ts";

export type Layer = "all" | "games" | "players" | "fields";
export type Point = { x: number; y: number };
export type View = Point & { zoom: number };
export type Size = { width: number; height: number };
export type EventInfo = {
  id: string;
  kind: "game" | "player";
  title: string;
  start: number;
  live?: boolean;
  recruiting?: boolean;
  count: number;
  capacity: number;
  price: number;
  cost?: string;
  format?: string;
  space?: string;
  game?: GameSummary;
  kindOfGame?: GameSummary["kind"];
  fieldEntry?: boolean;
  entry: { note: string; action: string; join?: boolean; leave?: "confirmed" | "reserve" };
};
export type Spot = {
  id: string;
  name: string;
  address: string;
  point: Point;
  venue?: Summary;
  demo?: boolean;
  activities: EventInfo[];
};
export type City = { spots: Spot[]; unplaced: EventInfo[] };

export function spotSchedule(spot: Spot, spaceId?: string | null, eventId?: string | null) {
  const preferred = spot.activities.find((a) => a.id === eventId);
  const sid = spaceId || preferred?.space || Object.keys(spot.venue?.spaces ?? {})[0];
  const events = spot.activities.filter((a) => !a.space || a.space === sid);
  // A stale link must never turn into a registration for another game.
  const activity = eventId ? events.find((a) => a.id === eventId) : events[0];
  return { sid, events, activity };
}

export const normalize = (s?: string | null) => s?.trim().toLowerCase() || "";

export function project(lat: number, lng: number): Point {
  const rad = (Math.max(-85.05112878, Math.min(85.05112878, lat)) * Math.PI) / 180;
  return { x: (lng + 180) / 360, y: (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2 };
}

function coordinates(lat?: number | null, lng?: number | null) {
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    return;
  return project(lat, lng);
}

// Field results can arrive before the corresponding page of public games.
// They carry a game ID or a player's time-limited search key, never a second booking.
export function fieldInfo(row: FieldEntry): EventInfo {
  const player = row.searching;
  return {
    id: row.game_id || row.id,
    kind: player ? "player" : "game",
    kindOfGame: row.kind,
    fieldEntry: true,
    recruiting: row.recruiting,
    live: row.live_active,
    title: player
      ? [row.mine ? "Вы" : row.name, callTitle(row), row.area].filter(Boolean).join(" · ")
      : row.game_title || row.description || callTitle(row),
    start: row.start,
    count: player ? row.places : row.places - row.left + Number(!row.direct),
    capacity: row.places + Number(!player && !row.direct),
    price: row.price,
    space: row.pitch?.space,
    entry: { note: availability(row), action: player ? (row.mine ? "Мой поиск" : "Открыть игрока") : "Открыть игру" },
    cost: callCost(row),
  };
}

function gameEntry(game: GameSummary, userId?: string): EventInfo["entry"] {
  if (game.status === "game_started" && !isLive(game))
    return { note: "Игра началась", action: userId ? "Открыть игру" : "Войти и открыть игру" };
  if (game.status === "game_started")
    return { note: "Идёт матч", action: userId ? "Открыть матч" : "Войти и открыть матч" };
  const player = getHomeMatchCta(game, userId);
  if (player.isJoined) {
    const entry: EventInfo["entry"] = { note: player.label, action: "Открыть игру" };
    if (registrationStatuses.includes(game.status))
      entry.leave = player.isReserve ? "reserve" : "confirmed";
    return entry;
  }
  if (closedRegistration.includes(game.status))
    return { note: "Запись закрыта", action: userId ? "Открыть игру" : "Войти и открыть игру" };
  if (noPlaces(game)) return { note: "Мест нет", action: "Открыть игру" };
  const note = player.isFull ? "Набор в резерв" : game.target_players ? turnout(game) : "Свободно " + (game.max_players - game.confirmed_count);
  if (game.can_manage) return { note, action: "Открыть игру" };
  if (!userId) return { note, action: "Войти для записи" };
  return { note, action: player.isFull ? "Встать в резерв" : "Записаться на игру", join: true };
}

export function cityData(
  city: string,
  venues: Summary[],
  games: GameSummary[],
  rows: FieldEntry[],
  now = Date.now(),
  userId?: string,
): City {
  const key = normalize(city);
  const spots: Spot[] = [];
  const unplaced: EventInfo[] = [];
  for (const item of venues) {
    const v = item.venue;
    const point = coordinates(v.lat, v.lng);
    if (!point || !v.published || normalize(v.city) !== key) continue;
    const spaces = Object.fromEntries(
      Object.entries(item.spaces).filter(([, s]) => s.published && s.sports.includes("football")),
    );
    if (Object.keys(spaces).length)
      spots.push({
        id: item.id,
        name: v.name,
        address: v.address,
        point,
        venue: { ...item, spaces },
        activities: [],
      });
  }

  // A manually typed address or a district isn't a coordinate. Never infer a
  // specific venue from a text match or proximity to a private game.
  for (const game of games) {
    const live = game.status === "game_started";
    const start = Date.parse(game.start_at);
    if (!game.is_public || normalize(game.city) !== key || !Number.isFinite(start)) continue;
    if (
      !live &&
      (start <= now ||
        !beforeStartStatuses.includes(game.status))
    )
      continue;
    const location = game.location;
    const point = coordinates(location?.latitude, location?.longitude);
    const activity: EventInfo = {
      id: game.id,
      kind: "game",
      game,
      kindOfGame: game.kind,
      title: gathering(game) ? "Сбор игроков · " + game.title : game.title,
      start,
      live: isLive(game),
      recruiting: game.recruiting,
      count: game.confirmed_count,
      capacity: game.max_players,
      price: game.price,
      entry: gameEntry(game, userId),
      ...gameTerms(game),
    };
    if (!point) {
      unplaced.push(activity);
      continue;
    }
    const matches = spots.filter((s) => s.venue && s.point.x === point.x && s.point.y === point.y);
    const fields = matches.flatMap((spot) =>
      Object.entries(spot.venue.spaces).map(([space, field]) => ({
        spot,
        space,
        title: spot.name + " · " + field.name,
      })),
    );
    const named = fields.filter((f) => f.title === location.title);
    const exact = named.length === 1 ? named[0] : fields.length === 1 ? fields[0] : undefined;
    // A complex may have several pitches at the same coordinates. If we cannot
    // identify one, show the match separately instead of filling every schedule.
    if (exact) {
      activity.space = exact.space;
      exact.spot.activities.push(activity);
      continue;
    }
    const name = location.title || game.title;
    let spot = spots.find(
      (s) => !s.venue && s.point.x === point.x && s.point.y === point.y && s.name === name,
    );
    if (!spot) {
      spot = {
        id: "game-" + game.id,
        point,
        name,
        address: location.address || city,
        activities: [],
      };
      spots.push(spot);
    }
    spot.activities.push(activity);
  }

  const knownGames = new Set(games.map(game => game.id));
  for (const row of rows) {
    if (normalize(row.city) !== key || (row.expires <= now && row.game_status !== "game_started")
      || (row.state !== "open" && !(row.direct && row.state === "filled"))) continue;
    const activity = fieldInfo(row);
    if (activity.kind === "game") {
      if (knownGames.has(activity.id)) continue;
      knownGames.add(activity.id);
    }
    const pitch = row.pitch;
    const spot = pitch && spots.find(s => s.id === pitch.venue && s.venue?.spaces[pitch.space]);
    if (spot) spot.activities.push(activity);
    else unplaced.push(activity);
  }
  const order = (a: EventInfo, b: EventInfo) =>
    Number(!!b.live) - Number(!!a.live) ||
    Number(a.kind === "player") - Number(b.kind === "player") ||
    Number(isTraining(a.kindOfGame)) - Number(isTraining(b.kindOfGame)) ||
    a.start - b.start;
  for (const s of spots) s.activities.sort(order);
  return { spots, unplaced: unplaced.sort(order) };
}

export function filterMap(data: City, layer: Layer): City {
  if (layer === "all") return data;
  if (layer === "fields")
    return {
      spots: data.spots.filter((s) => s.demo || !!s.venue).map((s) => ({ ...s, activities: [] })),
      unplaced: [],
    };
  const accepts = (a: EventInfo) =>
    layer === "players" ? a.kind === "player" : a.kind === "game" && !isTraining(a.kindOfGame);
  return {
    spots: data.spots
      .map((s) => ({ ...s, activities: s.activities.filter(accepts) }))
      .filter((s) => s.activities.length),
    unplaced: data.unplaced.filter(accepts),
  };
}

export function fit(spots: Spot[], { width, height }: Size): View {
  if (!spots.length) return { x: 0.5, y: 0.5, zoom: 12 };
  const xs = spots.map((s) => s.point.x),
    ys = spots.map((s) => s.point.y);
  const minX = Math.min(...xs),
    maxX = Math.max(...xs),
    minY = Math.min(...ys),
    maxY = Math.max(...ys);
  const dx = Math.max(60, width - 205),
    dy = Math.max(48, height - 260);
  const zoom = Math.max(
    1,
    Math.min(15, Math.floor(Math.log2(Math.min(dx / (maxX - minX), dy / (maxY - minY)) / 256))),
  );
  return { x: (minX + maxX) / 2, y: (minY + maxY) / 2 - 10 / (256 * 2 ** zoom), zoom };
}

export function tiles(view: View, { width, height }: Size) {
  const n = 2 ** view.zoom;
  const left = view.x * n - width / 512,
    top = view.y * n - height / 512;
  const result = [];
  for (let x = Math.max(0, Math.floor(left)); x < Math.min(n, left + width / 256); x++)
    for (let y = Math.max(0, Math.floor(top)); y < Math.min(n, top + height / 256); y++)
      result.push({
        id: [view.zoom, x, y].join("/"),
        x: Math.round((x - left) * 256),
        y: Math.round((y - top) * 256),
      });
  return result;
}

export function markers(spots: Spot[], view: View, size: Size) {
  const scale = 256 * 2 ** view.zoom;
  const pins: (Point & { spots: Spot[] })[] = [];
  for (const spot of spots) {
    const x = size.width / 2 + (spot.point.x - view.x) * scale;
    const y = size.height / 2 + (spot.point.y - view.y) * scale;
    const pin = pins.find((p) => Math.abs(p.x - x) < 106 && Math.abs(p.y - y) < 57);
    if (pin) pin.spots.push(spot);
    else pins.push({ x, y, spots: [spot] });
  }
  return pins;
}
