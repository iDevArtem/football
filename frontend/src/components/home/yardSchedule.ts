import type { GameSummary } from "../../types/domain";
import { parseUtcDate } from "../../utils/dates.ts";
import type { Runner } from "../field/players.ts";
import { gameRoster } from "../game/lobby.ts";
import { formatHomeMatchWhen, isPubliclyVisiblePlayer } from "./homeUtils.ts";

const normalize = (s?: string) => s?.trim().replace(/\s+/g, " ").toLowerCase() || "";

// A schedule location isn't a booking. Don't merge adjoining spaces, cities or unknown venues.
export function pitchKey(game: GameSummary) {
  const loc = game.location;
  if (!loc || !(normalize(loc.title) || normalize(loc.address))) return "";
  return JSON.stringify([normalize(game.city), normalize(loc.title), normalize(loc.address),
    normalize(loc.setting), loc.latitude, loc.longitude]);
}

export function yardEvent(game: GameSummary, now: Date) {
  const start = parseUtcDate(game.start_at)?.getTime();
  const end = start + game.duration_minutes * 60000;
  const when = formatHomeMatchWhen(game.start_at, game.duration_minutes, now);
  return { game, start, end, when, pitch: pitchKey(game) };
}

export type YardEvent = ReturnType<typeof yardEvent>;

export function pitchTimes(events: YardEvent[]) {
  // Include every change of group, even for sessions that start or end off the half hour.
  const points = new Set<number>();
  for (const { start, end } of events) {
    if (!Number.isFinite(start) || !Number.isFinite(end)) continue;
    for (let t = start; t < end; t += 30 * 60000) points.add(t);
    if (events.some(e => e.start <= end && e.end > end)) points.add(end);
  }
  return [...points].sort((a, b) => a - b);
}

export function playingAt(events: YardEvent[], time: number) {
  return events.filter(e => e.start <= time && time < e.end);
}

export function squad(game: GameSummary, uid?: string, when?: YardEvent["when"]): Runner[] {
  const { base } = gameRoster(game, uid);
  // Public summaries may contain counts without a roster. Never expose a masked identity.
  return Array.from({ length: game.confirmed_count }, (_, i) => {
    const player = base[i];
    const visible = player && isPubliclyVisiblePlayer(player);
    const self = visible && player.user_id === uid;
    return {
      call: game.id, key: game.id + ":" + (visible ? player.id : "slot" + i),
      title: game.title, time: when && when.dayLabel + " " + when.time, self: !!self,
      name: self ? "Вы" : visible ? player.display_name : "Игрок " + (i + 1),
    };
  });
}
