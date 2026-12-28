import type { ClubSummary, GameSummary } from "../../types/domain";
import type { Live } from "../../types/live";
import { parseUtcDate } from "../../utils/dates.ts";
import { getKyivDayDiff, isKyivWeekend, sortGamesByStartAt, type HomeDateFilter } from "./homeUtils.ts";
import { canRegister, gameRoster, registrationStatuses } from "../game/lobby.ts";

export const scopes = { upcoming: "Ближайшие", my: "Мои", live: "LIVE", results: "История" };
export type Scope = keyof typeof scopes;
export type Filters = { scope: Scope; city: string; day: HomeDateFilter; free: boolean; search: string };
export const completed = (game: GameSummary) =>
  ["finished", "payment_collection", "closed"].includes(game.status);
const normalize = (value?: string | null) => value?.trim().toLowerCase() || "";

export function freePlaces(game: GameSummary, now: number) {
  if (!canRegister(game, now) || game.status === "full") return 0;
  return Math.max(0, game.max_players - game.confirmed_count);
}

export function acceptingReserves(game: GameSummary, now: number) {
  return (
    canRegister(game, now) &&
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
    [game.title, game.club_name, game.city, game.location?.title, game.location?.address].join(" "),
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
    if (game.status === "cancelled") return false;
    if (city && normalize(game.city) !== normalize(city)) return false;
    if (scope === "live" && game.status !== "game_started") return false;
    if (scope === "results" && !completed(game)) return false;
    const start = parseUtcDate(game.start_at);
    if (
      scope === "upcoming" &&
      (!(registrationStatuses.includes(game.status) || game.status === "registration_closed") ||
        !(start?.getTime() > now))
    )
      return false;
    if (free && !freePlaces(game, now)) return false;
    if (day !== "all") {
      if (!start) return false;
      if (
        day === "weekend"
          ? !isKyivWeekend(start)
          : getKyivDayDiff(start, new Date(now)) !== (day === "today" ? 0 : 1)
      )
        return false;
    }
    if (!search) return true;
    const text = searchable(game);
    return terms.every((t) => text.includes(t));
  });
  return sortGamesByStartAt(matches, now);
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
