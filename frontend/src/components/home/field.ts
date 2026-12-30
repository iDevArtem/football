import type { GameParticipant, GameSummary, PositionCode } from "../../types/domain";
import type { Live, Team } from "../../types/live";
import { isTraining } from "../../utils/createGame.ts";
import { beforeStartStatuses, hasTeams, isLive } from "../game/lobby.ts";
import { parseUtcDate } from "../../utils/dates.ts";

export function myEntry(game: GameSummary, userId: string) {
  return game.participants?.find(p => !p.is_masked && p.type === "player" && p.user_id === userId &&
    (p.status === "confirmed" || p.status === "reserve"));
}

// A club role, a friend's place and the waiting list don't put the viewer on the pitch.
export function personalLiveGame(games: GameSummary[], userId: string) {
  return games.filter(game => game.status === "game_started" && !isTraining(game.kind)
    && myEntry(game, userId)?.status === "confirmed")
    .sort((a, b) => Number(isLive(b)) - Number(isLive(a)) ||
      (parseUtcDate(b.start_at)?.getTime() ?? 0) - (parseUtcDate(a.start_at)?.getTime() ?? 0))[0];
}

// /games/my also includes the user's clubs and friends, even without a personal entry.
export function fieldGame(games: GameSummary[], userId: string, now: number, match?: string | null) {
  const next = games.filter(game => {
    if (!hasTeams(game)) return false;
    if (match && game.id !== match) return false;
    if (!myEntry(game, userId) && !game.can_manage) return false;
    if (game.status === "game_started") return true;
    const start = parseUtcDate(game.start_at)?.getTime();
    return beforeStartStatuses.includes(game.status)
      && start != null && start + game.duration_minutes * 60000 > now;
  });
  const rank = (g: GameSummary) => (g.status === "game_started" ? 0 : 2) + (myEntry(g, userId) ? 0 : 1);
  return next.sort((a, b) => rank(a) - rank(b) ||
    (parseUtcDate(a.start_at)?.getTime() ?? 0) - (parseUtcDate(b.start_at)?.getTime() ?? 0))[0];
}

// Lines from the opponent's goal towards our keeper. LIVE can store this slot order.
const lines: Record<number, number[]> = {
  2: [1], 3: [1, 1], 4: [1, 2], 5: [1, 2, 1], 6: [1, 2, 2],
  7: [1, 3, 2], 8: [2, 3, 2], 9: [2, 3, 3], 10: [2, 4, 3],
  11: [3, 3, 4], 12: [3, 4, 4], 13: [4, 4, 4], 14: [3, 3, 3, 4], 15: [3, 4, 3, 4],
};

export function formation(size: number) {
  const rows = lines[size] ?? lines[5];
  return [...rows, 1].map((count, i) => {
    const role: PositionCode = i === rows.length ? "GK" : i === 0 ? "FWD" :
      i === rows.length - 1 ? "DEF" : "MID";
    return { count, role };
  });
}

export function fieldTeams(game: GameSummary, live?: Live): Team[] {
  if (live?.teams.length) {
    const match = live.current_match;
    return live.teams.map(t => ({
      ...t, players: match?.field?.[t.id] ?? match?.lineups[t.id] ?? t.players,
    }));
  }
  const size = game.players_per_team || 5;
  const players = (live?.people ?? game.participants ?? []).filter(p => p.status === "confirmed");
  const count = Math.max(game.teams_count || 2, Math.ceil(players.length / size));
  return Array.from({ length: count }, (_, i) => ({
    id: String(i + 1), name: "Команда " + (i + 1), color: ["blue", "red", "green"][i % 3],
    players: players.filter((_, index) => index % count === i).map(p => p.id),
    keeper: null, captain: null, pinned: [],
  }));
}

export function placePlayers(size: number, team: Team, people: GameParticipant[]) {
  if (team.ordered && team.players.length === size) {
    const keeper = team.players.indexOf(team.keeper);
    return keeper < 0 ? team.players.slice() : swapPositions(team.players, keeper, size - 1);
  }
  const slots = formation(size).flatMap(row => Array<PositionCode>(row.count).fill(row.role));
  const placed = slots.map((): string | null => null);
  const available = new Set(team.players);
  function put(id: string, role?: PositionCode) {
    const index = slots.findIndex((r, i) => (!role || r === role) && !placed[i]);
    if (index !== -1) {
      placed[index] = id;
      available.delete(id);
    }
  }
  if (available.has(team.keeper)) put(team.keeper, "GK");
  for (const id of available) {
    const person = people.find(p => p.id === id);
    if (person?.primary_position && !person.is_masked) put(id, person.primary_position);
  }
  for (const id of available) put(id);
  return placed;
}

// The pair order matches the score. Before kickoff we can preview any two sides.
export function fieldPair(teams: Team[], current: string[] | undefined, mine?: string, choice?: string[]) {
  const home = teams.find(t => t.players.includes(mine));
  const wanted = current ?? choice;
  const first = teams.find(t => t.id === wanted?.[0]) ?? home ?? teams[0];
  const other = teams.filter(t => t !== first);
  const second = other.find(t => t.id === wanted?.[1]) ?? other[0];
  return [first, second];
}

export type Slots = (string | null)[];

export function swapPositions(order: Slots, from: number, to: number): Slots {
  if (from === to || order[from] === undefined || order[to] === undefined) return order;
  const next = [...order];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

// Both halves use the same formation indices, with keepers at opposite goals.
// Stagger the wide players in the five-a-side diamond for larger touch targets.
export function pitchLines(size: number, top: boolean) {
  const rows = formation(size);
  let start = 0;
  return rows.map(({ role, count }, index) => {
    const depth = index / (rows.length - 1);
    const y = size === 5 ? [41, 32, 24, 8][index] : 43 - 36 * depth;
    const line = { role, count, start, y: top ? y : 98 - y };
    start += count;
    return line;
  });
}
