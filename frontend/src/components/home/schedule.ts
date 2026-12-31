import type { ClubSummary, GameSummary } from "../../types/domain";
import type { ScheduledLesson } from "../../types/training";
import type { Live } from "../../types/live";
import { gameKinds, isTraining } from "../../utils/createGame.ts";
import { parseUtcDate } from "../../utils/dates.ts";
import { getKyivDayDiff, isKyivWeekend, sortGamesByStartAt, type HomeDateFilter } from "./homeUtils.ts";
import { noPlaces, isLive, canRegister, gameRoster, beforeStartStatuses } from "../game/lobby.ts";

export const scopes = { upcoming: "Ближайшие", my: "Мои", live: "LIVE", results: "История" };
export type Scope = keyof typeof scopes;
export type Filters = { kind?: "match" | "training"; scope: Scope; city: string; day: HomeDateFilter; free: boolean; search: string };
export function defaultKind(scope: Scope): Filters["kind"] {
  return scope === "upcoming" ? "match" : undefined;
}

// Keep older links to a specific training session usable without changing the normal fixture list.
export function boardKind(scope: Scope, param: string | null, selected?: GameSummary): Filters["kind"] {
  if (scope === "live" || param === "all") return undefined;
  if (param === "match" || param === "training") return param;
  if (scope === "upcoming" && isTraining(selected?.kind)) return "training";
  return defaultKind(scope);
}

export const completed = (game: GameSummary) =>
  ["finished", "payment_collection", "closed"].includes(game.status);
function matchesKind(game: GameSummary, kind: Filters["kind"]) {
  return !kind || isTraining(game.kind) === (kind === "training");
}

const normalize = (value?: string | null) => value?.trim().toLowerCase() || "";

export function freePlaces(game: GameSummary, now: number) {
  if (!canRegister(game, now) || game.status === "full") return 0;
  return Math.max(0, game.max_players - game.confirmed_count);
}

export function acceptingReserves(game: GameSummary, now: number) {
  return (
    canRegister(game, now) && !noPlaces(game) &&
    (game.status === "full" || game.confirmed_count >= game.max_players)
  );
}

export function matchBoard(
  list: (filters: Filters) => GameSummary[], filters: Filters,
  match: string | null, compact: boolean, now: number,
) {
  // Taking the last spot removes the row from "Есть места", but the open card must show the result.
  const keepCard = filters.free && !!match;
  const matches = list(keepCard ? { ...filters, free: false } : filters);
  const rows = keepCard ? matches.filter(game => freePlaces(game, now) > 0) : matches;
  const selected = match ? matches.find(game => game.id === match) : !compact ? rows[0] : undefined;
  return { rows, selected };
}

export function personalList(games: GameSummary[], uid: string, tab: string, filters: Filters, now: number, clubs: ClubSummary[] = []) {
  if (tab === "history") {
    const search = normalize(filters.search).split(/\s+/);
    return games
      .filter(
        (g) =>
          matchesKind(g, filters.kind) &&
          (!filters.city || normalize(g.city) === normalize(filters.city)) &&
          search.every((t) => searchable(g).includes(t)),
      )
      .sort(
        (a, b) => (parseUtcDate(b.start_at)?.getTime() ?? 0) - (parseUtcDate(a.start_at)?.getTime() ?? 0),
      );
  }
  const active = new Set(clubs.filter(c => c.my_status === "active" && c.is_active !== false).map(c => c.id));
  return schedule([], games, [], { ...filters, scope: "my" }, now).filter((g) =>
    tab === "player" ? !!gameRoster(g, uid).mine : tab === "manager" ? g.can_manage : tab === "clubs" ? active.has(g.club_id) : true,
  );
}
function searchable(game: GameSummary) {
  return normalize(
    [game.title, gameKinds[game.kind ?? "match"], isTraining(game.kind) ? "практика" : "матч свободная игра", game.program, game.coach, game.club_name, game.city, game.location?.title, game.location?.address].join(" "),
  );
}

export function schedule(
  publicGames: GameSummary[],
  mine: GameSummary[],
  history: GameSummary[],
  filters: Filters,
  now: number,
) {
  const { scope, city, free, search, day } = filters;
  const byId = new Map<string, GameSummary>();
  if (scope !== "my") for (const game of publicGames) byId.set(game.id, game);
  for (const game of mine) byId.set(game.id, game);
  if (scope === "results") for (const game of history) byId.set(game.id, game);
  const terms = normalize(search).split(/\s+/);
  const matches = Array.from(byId.values()).filter((game) => {
    if (game.status === "cancelled" || !matchesKind(game, filters.kind)) return false;
    if (city && normalize(game.city) !== normalize(city)) return false;
    if (scope === "live" && !isLive(game)) return false;
    if (scope === "results" && !completed(game)) return false;
    const start = parseUtcDate(game.start_at);
    if (
      scope === "upcoming" && game.status !== "game_started" &&
      (!beforeStartStatuses.includes(game.status) ||
        !(start?.getTime() > now))
    )
      return false;
    if (free && !freePlaces(game, now)) return false;
    if (!matchesDay(start, day, now)) return false;
    if (!search) return true;
    const text = searchable(game);
    return terms.every((t) => text.includes(t));
  });
  return sortGamesByStartAt(matches, now);
}

// Prior scheduled sessions retain their own registration and payment records.
export function scheduledLessons(rows: ScheduledLesson[], filters: Filters, now: number, role = "all") {
  if (filters.kind === "match" || filters.scope === "live") return [];
  return rows.filter(x => {
    const joined = x.my && x.my.state !== "left";
    if (filters.scope === "upcoming") {
      if (x.state !== "open" || x.start <= now) return false;
    } else {
      if (!(x.mine || x.invited || joined)) return false;
      if ((filters.scope === "results") !== ["finished", "cancelled"].includes(x.state)) return false;
      if (role === "player" && !joined || role === "manager" && !x.mine || role === "clubs" && !x.club) return false;
    }
    if (filters.city && normalize(x.city) !== normalize(filters.city)) return false;
    if (filters.free && (x.start <= now || x.count >= x.capacity || !x.can_join || joined)) return false;
    if (!matchesDay(new Date(x.start), filters.day, now)) return false;
    const text = normalize([x.title, x.city, x.place, x.host, "тренировка"].join(" "));
    return normalize(filters.search).split(/\s+/).every(term => text.includes(term));
  });
}

function matchesDay(start: Date | null, day: HomeDateFilter, now: number) {
  if (day === "all") return true;
  if (!start) return false;
  return day === "weekend" ? isKyivWeekend(start)
    : getKyivDayDiff(start, new Date(now)) === (day === "today" ? 0 : 1);
}

export function withLessons(games: GameSummary[], lessons: ScheduledLesson[], now: number) {
  const rows = games.map(game => ({ id: game.id, start_at: game.start_at, status: game.status, game }));
  if (!lessons.length) return rows;
  return sortGamesByStartAt([...rows, ...lessons.map(lesson => ({
    id: "lesson:" + lesson.id, start_at: new Date(lesson.start).toISOString(),
    status: lesson.state === "running" ? "game_started" : lesson.state, lesson,
  }))], now);
}

export function scoreLine(live: Live) {
  if (!["running", "paused", "break_time", "review", "final"].includes(live.state)) return;
  const match = live.current_match ?? live.matches[live.matches.length - 1];
  if (!match) return;
  const [left, right] = match.pair.map((id) => live.teams.find((team) => team.id === id));
  if (!left || !right) return;
  const info = {
    running: "Идёт игра",
    paused: "Пауза",
    break_time: "Перерыв",
    review: "Проверка",
    final: "Итог",
  };
  const multiple = live.matches.length + Number(!!live.current_match) > 1;
  return {
    left,
    right,
    score: match.score.join(" : "),
    caption: [info[live.state], multiple && "Матч " + match.id, live.current_match && "Тайм " + match.period]
      .filter(Boolean)
      .join(" · "),
  };
}
