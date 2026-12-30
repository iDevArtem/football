import type { FieldEntry } from "../../types/community";

export const tabs = {
  calls: "Поле списком",
  players: "Игроки",
  mine: "Мои игры и поиск",
  contacts: "Друзья и подписки",
  settings: "Карточка",
  safety: "Блокировки и жалобы",
  new: "Ищу игру",
};
export type Tab = keyof typeof tabs;
export function communityTab(params: URLSearchParams): Tab {
  return (Object.keys(tabs) as Tab[]).find((t) => t === params.get("tab")) ?? "calls";
}
export const isFeed = (tab: Tab) => tab === "calls" || tab === "mine";

export const isDirectory = (tab: Tab) => tab === "players" || tab === "contacts" || tab === "settings";

export const pageSize = 30;
export const days = { all: "Все даты", today: "Сегодня", tomorrow: "Завтра", interval: "Интервал" };
export const playerFilters = ["area", "position", "level", "club"] as const;
export const filters = [...playerFilters, "budget", "free"] as const;

export function interval(start: number, end: number) {
  return (
    Number.isInteger(start) &&
    Number.isInteger(end) &&
    start > 0 &&
    end > start &&
    Number.isFinite(new Date(end).getTime())
  );
}

// Use the same local calendar as the field and the call editor. A day may be 23 or 25 hours.
export function callWindow(params: URLSearchParams, now: number) {
  const day = params.get("day");
  if (day === "today" || day === "tomorrow") {
    const date = new Date(now);
    if (day === "tomorrow") date.setDate(date.getDate() + 1);
    const start = date.setHours(0, 0, 0, 0);
    const end = date.setDate(date.getDate() + 1);
    return { day, start, end } as const;
  }
  const start = Number(params.get("start"));
  const end = Number(params.get("end"));
  if (interval(start, end)) return { day: "interval", start, end } as const;
  return { day: "all", start: 0, end: 0 } as const;
}

// Only forward supported search filters, never field, focus or UI selection to the API.
export function searchQuery(params: URLSearchParams, now: number, keys: readonly string[]) {
  const page = Number(params.get("page"));
  const offset =
    Number.isSafeInteger(page * pageSize) && page > 1 && Number.isInteger(page)
      ? (page - 1) * pageSize
      : 0;
  const query = new URLSearchParams({ offset: String(offset) });
  for (const key of ["city", ...keys]) {
    const value = params.get(key)?.trim();
    if (value) query.set(key, value);
  }
  const dates = callWindow(params, now);
  if (dates.start) {
    query.set("start", String(dates.start));
    query.set("end", String(dates.end));
  }
  return { query, offset, dates, city: query.get("city") || "" };
}

export function feedQuery(params: URLSearchParams, now: number) {
  const mine = communityTab(params) === "mine";
  const following = !mine && params.get("following") === "true";
  const result = searchQuery(params, now, filters);
  if (mine) result.query.set("mine", "true");
  if (following) result.query.set("following", "true");
  return { ...result, mine, following };
}

export function callStatus(row: FieldEntry, now: number) {
  const current = ["open", "filled"].includes(row.state);
  const state = current && row.game_status !== "game_started" && row.expires <= now ? "expired" : row.state;
  const active = state === "open" || state === "filled";
  const pending =
    row.mine && active ? (row.replies?.filter((r) => r.state === "pending").length ?? 0) : 0;
  const response = !active && row.response === "pending" ? "unanswered" : row.response;
  const canReply =
    !row.direct && !row.mine && state === "open" && row.left > 0 && (!row.response || row.response === "withdrawn");
  const withdraw = !row.mine && active && ["pending", "accepted"].includes(row.response);
  return { state, active, pending, canReply, withdraw, response };
}
