import type { Clock, Revision, Team } from "../types/live";

export function anchorTime(serverNow: number, start: number, end: number) {
  return serverNow + (end - start) / 2 - end;
}
export function remaining(clock: Clock, now: number) {
  return clock.deadline === null
    ? clock.remaining_ms
    : Math.min(clock.remaining_ms, Math.max(0, clock.deadline - now));
}
export function clockText(ms: number) {
  const seconds = Math.ceil(ms / 1000);
  const pad = (n: number) => String(n).padStart(2, "0");
  const hours = Math.floor(seconds / 3600);
  return (hours ? hours + ":" : "") + pad(Math.floor(seconds / 60) % 60) + ":" + pad(seconds % 60);
}

export function accept(old: Revision | null, next: Revision & { unchanged?: boolean }) {
  if (old && (next.session_id !== old.session_id || next.version < old.version)) return false;
  return !next.unchanged || (old?.version === next.version && old.view_revision === next.view_revision);
}

export function move(teams: Team[], player: string, to: string | null, swap?: string) {
  return teams.map((team) => {
    const players = team.players.flatMap((id) => {
      if (id === player) return swap ? [swap] : [];
      if (id === swap) return [player];
      return [id];
    });
    if (team.id === to && !swap) players.push(player);
    return {
      ...team,
      players,
      pinned: team.pinned.filter((id) => players.includes(id)),
      captain: team.captain && players.includes(team.captain) ? team.captain : null,
      keeper: team.keeper && players.includes(team.keeper) ? team.keeper : null,
    };
  });
}
