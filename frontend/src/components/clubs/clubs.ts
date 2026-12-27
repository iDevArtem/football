import type { ClubSummary } from "../../types/domain";
import type { Lesson } from "../../types/training";

export function clubPage(params: URLSearchParams, maximum: number, initialCity: string) {
  const city = (params.get("city") ?? initialCity).trim();
  const q = params.get("q")?.trim() || "";
  const size = Math.max(1, Math.min(30, maximum - 1));
  const page = Number(params.get("page"));
  const offset =
    Number.isSafeInteger(page) && page > 1 && Number.isSafeInteger(page * size) ? (page - 1) * size : 0;
  const query = new URLSearchParams({ limit: String(Math.min(size + 1, maximum)), offset: String(offset) });
  if (city) query.set("city", city);
  if (q) query.set("q", q);
  return { city, q, size, offset, path: "/clubs?" + query };
}

export function memberships(clubs: ClubSummary[], pending: boolean, search: string) {
  const needle = search.trim().toLowerCase();
  return clubs.filter(
    (c) =>
      c.is_active !== false &&
      c.my_status === (pending ? "pending" : "active") &&
      (!needle || [c.name, c.description, c.city].some((text) => text?.toLowerCase().includes(needle))),
  );
}

export function entryAction(club: ClubSummary, signedIn: boolean) {
  if (!club.is_active) return "unavailable";
  if (!signedIn) return "login";
  if (club.my_status === "active") return "enter";
  if (club.my_status === "pending") return "withdraw";
  if (club.my_status === "banned") return "banned";
  return club.visibility === "public" ? "apply" : "private";
}

export const clubPath = (club: ClubSummary) => "/clubs/" + encodeURIComponent(club.slug || club.id);
export const workspacePath = (id: string) => "/cabinet/clubs/" + encodeURIComponent(id);

export function clubLessons(items: Lesson[], clubId: string, now: number) {
  return items
    .filter((x) => x.club === clubId && (x.state === "running" || (x.state === "open" && x.start > now)))
    .sort((a, b) => Number(b.state === "running") - Number(a.state === "running") || a.start - b.start);
}

export const sections = { games: "Игры", members: "Состав", training: "Тренировки", calendar: "Календарь" };
export type WorkspaceTab = keyof typeof sections | "economy" | "manage";
export function workspaceTab(value: string | null, manage: boolean): WorkspaceTab {
  if (value === "economy" || (value === "manage" && manage)) return value;
  return (Object.keys(sections) as (keyof typeof sections)[]).find((k) => k === value) ?? "games";
}
