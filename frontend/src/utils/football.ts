import type { Goal, Match } from "../types/live";
import type { Metrics } from "../types/football";

// game_id is reserved for the Telegram deep link to the game card.
export function votePath(id: string) {
  return "/cabinet/profile/votes?meeting=" + encodeURIComponent(id);
}

export function measured(row: Partial<Metrics>) {
  const ms = row.time_ms;
  const seconds = ms != null ? Math.floor(ms / 1000) : 0;
  return [
    ms != null &&
      (ms > 0 && ms < 1000
        ? "Меньше секунды"
        : Math.floor(seconds / 60) + " мин " + (seconds % 60) + " с"),
    row.goals && "Голы · " + row.goals,
    row.assists && "Ассисты · " + row.assists,
  ]
    .filter(Boolean)
    .join(" · ");
}

export function candidates(match: Match, side: string, goal?: Goal, scorer?: string) {
  if (goal && !goal.added_later) {
    return (goal.field ?? match.lineups)[side].filter((id) => id !== scorer);
  }
  const field = new Set(match.lineups[side]);
  const result = new Set<string>();
  const addPlayers = () => {
    if (!scorer || field.has(scorer)) {
      for (const id of field) if (id !== scorer) result.add(id);
    }
  };
  addPlayers();
  for (const sub of match.substitutions ?? []) {
    if (sub.team_id !== side) continue;
    field.delete(sub.outgoing_id);
    field.add(sub.incoming_id);
    addPlayers();
  }
  return Array.from(result);
}
