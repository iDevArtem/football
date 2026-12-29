import type { Summary, Space } from "../../types/venues";

const normalized = (value: string) => value.trim().toLowerCase();
export function fieldsFor(item: Summary, only?: string) {
  return Object.entries(item.spaces).filter(
    ([id, s]) => (!only || only === id) && (item.manage || (item.venue.published && s.published)),
  );
}
export function venueList(items: Summary[], params: URLSearchParams, city: string, favorites: string[]) {
  const q = normalized(params.get("q") || "");
  const tab = params.get("list");
  const lights = params.get("lights") === "1";
  const players = Number(params.get("players")) || 0;
  const rate = params.get("rate");
  return items.flatMap((item) => {
    const v = item.venue;
    if (city && normalized(city) !== normalized(v.city)) return [];
    if (tab === "stars" && !favorites.includes(item.id)) return [];
    if (tab === "manage" && !item.manage) return [];
    if (tab === "mine" && !item.personal) return [];
    const match = normalized([v.name, v.city, v.address, v.amenities].join(" ")).includes(q);
    const fields = fieldsFor(item)
      .filter(
        ([, s]) =>
          (!lights || s.lights) &&
          s.capacity >= players &&
          (!rate || s.rate <= Math.round(Number(rate) * 100)) &&
          (match || normalized([s.name, s.surface, s.amenities, s.equipment].join(" ")).includes(q)),
      )
      .sort(([, a], [, b]) => a.rate - b.rate);
    // Unpublished sites can still have personal bookings or need a manager to add the first pitch.
    if (!fields.length && (!match || lights || players || rate || (!item.manage && !item.personal)))
      return [];
    return [{ item, fields }];
  });
}
export type Listing = ReturnType<typeof venueList>[number];
export function venueWork(params: URLSearchParams) {
  const tab = params.get("tab");
  return params.get("work") === "1" || tab === "clients" || tab === "settings"
    || (tab === "bookings" && !params.has("player"));
}

export function venueLink(id: string, space?: string, bookings = false, work?: boolean) {
  const params = new URLSearchParams();
  if (space) params.set("space", space);
  if (bookings) params.set("tab", "bookings");
  if (work) params.set("work", "1");
  else if (bookings && work === false) params.set("player", "1");
  return "/venues/" + encodeURIComponent(id) + (params.size ? "?" + params : "");
}
export function venueView(params: URLSearchParams, city: string, map: boolean) {
  const next = new URLSearchParams({ city });
  for (const key of ["q", "lights", "players", "rate", "list"]) {
    const value = params.get(key);
    if (value) next.set(key, value);
  }
  if (map) {
    next.set("map", "1");
    next.set("layer", "fields");
  }
  return "/venues?" + next;
}

export function cityLink(city: string, item?: Summary, space?: string) {
  const params = new URLSearchParams({ map: "1" });
  if (city) params.set("city", city);
  if (item?.venue.published && space && item.spaces[space]?.published) {
    params.set("pin", item.id);
    params.set("space", space);
  }
  return "/venues?" + params;
}
export function venuePhotos(item: Summary, space?: Space) {
  return Array.from(new Set([...(space?.photos || []), ...item.venue.photos]));
}

export function calendarDay(value: string | null, today: string) {
  if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value) || value < today || value > "2100-12-31") return today;
  const at = Date.parse(value + "T12:00:00Z");
  return Number.isFinite(at) && new Date(at).toISOString().slice(0, 10) === value ? value : today;
}

export function availableMinutes(
  interval: { start: number; end: number },
  nextState: string | undefined,
  buffer: number,
) {
  // Occupied time already includes the previous booking's buffer. Allow for our own before the next booking.
  return Math.max(
    0,
    Math.floor((interval.end - interval.start) / 60000) - (nextState === "busy" ? buffer : 0),
  );
}
