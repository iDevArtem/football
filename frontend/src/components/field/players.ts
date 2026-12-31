import type { GameSummary } from "../../types/domain";
import { beforeStartStatuses, canRegister, isLive } from "../game/lobby.ts";
import { calculateMatchCost, gameKinds } from "../../utils/createGame.ts";
import { headline, playingLabel } from "../community/callLabel.ts";
import { local } from "../../utils/localTime.ts";
import type { FieldEntry } from "../../types/community";

export const defaultFieldCity = "Кропивницкий";

export function fieldCity(link: string | null, selected: string, profile?: string | null, card?: string | null) {
  return link?.trim() || selected.trim() || profile?.trim() || card?.trim() || defaultFieldCity;
}

// Guests use the public schedule only. Player profiles and invitations require a session.
export function guestField(games: GameSummary[], city: string, now: number, focus?: string | null): FieldEntry[] {
  const current = games.filter(g => g.is_public && (g.status === "game_started" ||
    (beforeStartStatuses.includes(g.status) && Date.parse(g.start_at) > now)));
  const target = current.find(g => g.id === focus);
  const key = (target?.city || city).trim().toLowerCase();
  const matches = current.filter(g => g !== target && g.city?.trim().toLowerCase() === key);
  matches.sort((a, b) => Number(b.status === "game_started") - Number(a.status === "game_started"));
  if (target) matches.unshift(target);
  return matches.map(g => {
    const start = Date.parse(g.start_at);
    const left = Math.max(0, g.max_players - g.confirmed_count);
    return {
      id: g.id, game_id: g.id, game_title: g.title, direct: true, kind: g.kind, game_status: g.status, live_active: isLive(g),
      name: "Организатор", mine: false, city: g.city, area: g.location?.title || "Место уточняется",
      description: "", level: "", position: "", intent: "players", direction: "seek", payer: "player",
      state: left ? "open" : "filled", start, end: start + g.duration_minutes * 60000, expires: start,
      places: g.max_players, left, target_players: g.target_players, flexible_capacity: g.flexible_capacity,
      price_pending: g.price_pending, payment_timing: g.payment_timing, rate: g.hourly_rate, price: g.price ||
        calculateMatchCost(g.hourly_rate, g.duration_minutes, g.target_players || g.max_players).perPlayer,
      recruiting: !!g.recruiting && left > 0 && g.status !== "full" && canRegister(g, now),
    };
  });
}

export interface Runner {
  key: string;
  call: string;
  name: string;
  self: boolean;
  keeper?: boolean;
  description?: string;
  pending?: number;
  recruiting?: boolean;
  playingLabel?: string;
  title?: string;
  time?: string;
}

const onField = (state?: string) => ["accepted", "joining", "joined"].includes(state);

// The public count includes the accepted replies. Only the author receives their aliases.
export function group(row?: FieldEntry): Runner[] {
  if (!row)
    return [
      {
        key: "preview",
        call: "",
        name: "Вы",
        self: true,
        description: "Ищу игру",
        title: "Кто на футбол?",
      },
    ];
  const players: Runner[] = [
    {
      key: row.id,
      call: row.id,
      name: row.mine ? "Вы" : row.name,
      self: row.mine,
      keeper: row.keeper,
      description: row.description,
      recruiting: row.recruiting && row.left > 0 && row.game_status !== "game_started",
      playingLabel: playingLabel(row),
      title: row.searching ? callTitle(row) : row.game_title || row.description?.trim() || headline(row),
      time: row.start ? callTime(row.start) : "",
      pending: row.replies?.filter((r) => r.state === "pending").length,
    },
  ];
  if (row.searching) return players;
  const visible = row.replies?.filter((r) => onField(r.state)) ?? [];
  const participating = !row.mine && (row.direct ? row.playing : onField(row.response));
  const seats = row.places - row.left - Number(!!row.author_playing);
  for (let i = 0; i < seats; i++) {
    const self = participating && i === 0;
    const slot = self ? "me" : (visible[i]?.key ?? "slot" + (i - Number(participating)));
    players.push({
      key: row.id + "-" + slot,
      call: row.id,
      name: self ? "Вы" : visible[i]?.name || "Игрок " + (i + (row.direct && !row.author_playing ? 1 : 2)),
      keeper: self ? row.my_keeper : visible[i]?.keeper,
      self,
    });
  }
  return players;
}

// One ball per group needs at least one outfielder. Keep pairs passing
// unless one of them is a keeper, and fill spare goals from larger groups.
export function keeperSlots(groups: Runner[][]) {
  const preferred: number[] = [], substitutes: number[] = [];
  let first = 0;
  for (const group of groups) {
    const index = group.findIndex(p => p.keeper);
    if (group.length > 1 && index >= 0) preferred.push(first + index);
    else if (group.length >= 3) substitutes.push(first + group.length - 1);
    first += group.length;
  }
  return [...preferred, ...substitutes].slice(0, 2);
}

// Only the author sees incoming replies. Other viewers can see their own seat.
export function waiting(row: FieldEntry): Runner[] {
  if (row.searching) return [];
  if (!row.mine)
    return row.response === "pending"
      ? [{ key: row.id + "-me", call: row.id, self: true, name: "Вы" }]
      : [];
  return (row.replies ?? [])
    .filter((r) => r.state === "pending")
    .map((r) => ({
      key: row.id + "-" + r.key,
      call: row.id,
      self: false,
      name: r.name,
    }));
}

export function callTitle(row: FieldEntry) {
  if (row.direct) return gameKinds[row.kind ?? "match"] + (row.game_status === "gathering" ? " · Сбор игроков" : "");
  if (row.searching) return row.intent === "team" ? "Ищу команду" : row.intent === "practice" ? "Ищу тренировку" : "Ищу игру";
  const intro = row.description?.trim().match(/^[^.!?\n]{1,16}(?:[!?]|$)/)?.[0];
  if (row.intent === "players" && intro) return intro;
  return headline(row);
}

export function callTime(start: number, end?: number, now = Date.now()): string {
  const tomorrow = new Date(now);
  tomorrow.setDate(tomorrow.getDate() + 1);
  const [day, time] = local(start).split("T");
  const label =
    day === local(now).slice(0, 10)
      ? "Сегодня"
      : day === local(+tomorrow).slice(0, 10)
        ? "Завтра"
        : new Date(start).toLocaleDateString("ru", { day: "numeric", month: "short" });
  const until = end && local(end).split("T");
  return (
    label +
    ", " +
    time +
    (until ? "–" + (until[0] === day ? until[1] : callTime(end, undefined, now)) : "")
  );
}

// Keep the selected group in view when the device rotates or the feed changes order.
export function fieldPage(rows: FieldEntry[], compact: boolean, anchor?: string) {
  const split = compact && rows.length > 4;
  const start = split && rows.findIndex((row) => row.id === anchor) >= 4 ? 4 : 0;
  const visible = rows.slice(start, split && !start ? 4 : rows.length);
  return { visible, start, remaining: rows.length - visible.length };
}
