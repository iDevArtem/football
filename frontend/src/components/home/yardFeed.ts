import type { GameSummary } from "../../types/domain";
import type { Meeting } from "../../types/football";
import { parseUtcDate } from "../../utils/dates.ts";
import { beforeKickoff, hasTeams } from "../game/lobby.ts";
import { getKyivDayDiff } from "./homeUtils.ts";
import { personalLiveGame, myEntry } from "./field.ts";
import { freePlaces } from "./schedule.ts";
import type { YardEvent } from "./yardSchedule";

export const defaults = { after: "", format: 0, free: false, pitch: "" };
export type Filters = typeof defaults;
export type Day = 0 | 1 | 2;
export function filterGames(rows: YardEvent[], f: Filters, now: number) {
  return rows.filter(
    (e) =>
      (!f.after || e.when.time >= f.after) &&
      (!f.format || (hasTeams(e.game) && e.game.players_per_team === f.format)) &&
      (!f.free || freePlaces(e.game, now) > 0) &&
      (!f.pitch || e.pitch === f.pitch),
  );
}

export function groupDays(rows: YardEvent[], day: Day, now: Date, filtered: boolean, uid?: string) {
  const groups = new Map<number, YardEvent[]>();
  for (const e of rows) {
    const diff = e.game.status === "game_started" ? 0 : getKyivDayDiff(new Date(e.start), now);
    if (day !== 2 && (diff < day || (filtered && diff !== day))) continue;
    if (!groups.has(diff)) groups.set(diff, []);
    groups.get(diff).push(e);
  }
  const days = Array.from(groups.keys()).sort((a, b) => a - b);
  const current = day === 2 ? days[0] : day;
  const first = groups.get(current) ?? [];
  const pinned = uid && first.find((e) => myEntry(e.game, uid));
  if (pinned) groups.set(current, [pinned, ...first.filter((e) => e !== pinned)]);
  const next = days.find((d) => d > current);
  const visible = day === 2 ? days : [current, ...(next !== undefined ? [next] : [])];
  return visible.map((diff) => ({ diff, rows: groups.get(diff) ?? [] }));
}

export function focusGame(games: GameSummary[], uid: string, now: number) {
  const playing = personalLiveGame(games, uid);
  if (playing) return playing;
  return games
    .filter((g) => {
      const start = parseUtcDate(g.start_at)?.getTime();
      return (
        beforeKickoff(g) &&
        hasTeams(g) &&
        myEntry(g, uid)?.status === "confirmed" &&
        start >= now &&
        start - now <= 1800000
      );
    })
    .sort((a, b) => parseUtcDate(a.start_at).getTime() - parseUtcDate(b.start_at).getTime())[0];
}

export function recentResult(history: Meeting[], now: number) {
  // Keep a confirmed result discoverable for the ballot and a day after it closes.
  return history
    .filter((m) => m.games.length && m.vote_until && m.vote_until + 86400000 > now)
    .sort((a, b) => b.vote_until - a.vote_until)[0];
}

export type Point = { latitude: number; longitude: number };
export function distance(origin: Point, game: GameSummary) {
  const loc = game.location;
  if (!origin || loc?.latitude == null || loc.longitude == null) return;
  const rad = Math.PI / 180;
  const h =
    Math.sin(((loc.latitude - origin.latitude) * rad) / 2) ** 2 +
    Math.cos(origin.latitude * rad) *
      Math.cos(loc.latitude * rad) *
      Math.sin(((loc.longitude - origin.longitude) * rad) / 2) ** 2;
  return 12742 * Math.asin(Math.sqrt(Math.min(h, 1)));
}
export function walk(km?: number) {
  if (km == null) return;
  return (
    (km >= 1 ? km.toFixed(1).replace(".", ",") + " км" : Math.round(km * 1000) + " м") +
    (km <= 5 ? " · ≈ " + Math.max(1, Math.round(km * 12)) + " мин пешком" : "")
  );
}
