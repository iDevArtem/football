import type { Live, Rules, Team } from "../../types/live";
import { move } from "../../utils/liveClock.ts";
import { placePlayers } from "../home/field.ts";

export const kitNames: Record<string, string> = {
  yellow: "Жёлтые",
  blue: "Синие",
  green: "Зелёные",
  red: "Красные",
  purple: "Лиловые",
  white: "Белые",
};

export function teamFormat(teams: Team[], count: number, size: number): Team[] | null {
  if (teams.some((team, i) => team.pinned.length > (i < count ? size : 0))) return null;
  return Array.from("ABC".slice(0, count), (id, i) => {
    const team = teams[i];
    if (!team) {
      const color = Object.keys(kitNames)[i];
      return { id, name: kitNames[color], color, players: [], pinned: [], captain: null, keeper: null };
    }
    const keep = new Set(team.pinned);
    for (const player of team.players) if (keep.size < size) keep.add(player);
    const players = team.players.filter((p) => keep.has(p));
    return {
      ...team,
      players,
      ordered: !!team.ordered && players.length === size,
      captain: keep.has(team.captain) ? team.captain : null,
      keeper: keep.has(team.keeper) ? team.keeper : null,
    };
  });
}

export function checkInGroups(live: Live) {
  const waiting = live.people.filter((p) => (live.attendance?.[p.id] ?? "unknown") === "unknown");
  const absent = live.people.filter((p) => live.attendance?.[p.id] === "absent");
  const pending = waiting.filter((p) => p.status === "confirmed");
  return { waiting, absent, pending, present: live.people.length - waiting.length - absent.length };
}

export function attendance(live: Live) {
  const present = live.people.filter((p) => live.attendance?.[p.id] === "present");
  const assigned = new Set(live.teams.flatMap((t) => t.players));
  const bench = present.filter((p) => !assigned.has(p.id));
  const full = !!live.teams.length && live.teams.every((t) => t.players.length === live.size);
  return { present, bench, full, total: assigned.size };
}

export function togglePin(teams: Team[], player: string) {
  return teams.map((t) =>
    !t.players.includes(player)
      ? t
      : {
          ...t,
          pinned: t.pinned.includes(player)
            ? t.pinned.filter((id) => id !== player)
            : [...t.pinned, player],
        },
  );
}

// Freeze the displayed slots only on the two affected sides. An explicitly designated
// keeper follows the goalkeeper slot when the organiser confirms the exchange.
export function exchange(live: Live, from: string, to: string) {
  const target = live.teams.find((t) => t.players.includes(to));
  if (!target || !live.teams.some((t) => t.players.includes(from)) || from === to) return live.teams;
  const ordered = live.teams.map((t) =>
    t.players.includes(from) || t === target
      ? { ...t, players: placePlayers(live.size, t, live.people), ordered: true }
      : t,
  );
  return move(ordered, from, target.id, to).map((t, i) => {
    const keeper = ordered[i].keeper;
    if (keeper !== from && keeper !== to) return t;
    return { ...t, keeper: keeper === from ? to : from };
  });
}

export function rulesLabel(rules: Rules) {
  const seconds = rules.period_seconds;
  const time = [
    seconds >= 60 && Math.floor(seconds / 60) + " мин",
    seconds % 60 && (seconds % 60) + " с",
  ]
    .filter(Boolean)
    .join(" ");
  const limit = rules.goal_limit;
  const goals = limit + (limit % 10 === 1 && limit !== 11 ? " гола" : " голов");
  if (rules.mode === "goals") return "До " + goals;
  return rules.periods + " × " + time + (rules.mode === "either" ? " или до " + goals : "");
}
