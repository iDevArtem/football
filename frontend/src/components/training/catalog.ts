import type { Dashboard, Lesson, Offer, Order } from "../../types/training";

export const sections = { coaches: "Тренеры", services: "Специалисты", lessons: "Занятия", mine: "Мои" };
export type Section = keyof typeof sections;
export const coachCategories = ["coach", "keeper_coach"];
export function sectionOf(p: URLSearchParams): Section {
  const tab = p.get("tab");
  if (tab === "mine") return "mine";
  if (tab === "services" || tab === "studio" || tab === "admin")
    return p.get("category") === "coaches" ? "coaches" : "services";
  return "lessons";
}
export function tabQuery(section: Section, city: string) {
  const params = new URLSearchParams();
  if (section === "coaches" || section === "services") params.set("tab", "services");
  if (section === "coaches") params.set("category", "coaches");
  if (section === "mine") params.set("tab", "mine");
  if (city || section !== "mine") params.set("city", city);
  return params;
}
const normalize = (s: string) => s.trim().toLowerCase();
function matches(p: URLSearchParams, city: string, row: { city: string; price: number }, values: string[]) {
  if (city && normalize(row.city) !== normalize(city)) return false;
  const haystack = normalize([row.city, ...values].join(" "));
  const rate = p.get("rate");
  return (
    (!rate || row.price <= Math.round(Number(rate) * 100)) &&
    normalize(p.get("q") || "")
      .split(/\s+/)
      .every((t) => haystack.includes(t))
  );
}
export function offersFor(offers: Offer[], p: URLSearchParams, city: string, now: number) {
  const coach = p.get("category") === "coaches";
  const category = coach ? p.get("role") : p.get("category");
  return offers
    .filter(
      (x) =>
        x.active &&
        x.valid &&
        (!coach || coachCategories.includes(x.category)) &&
        (!category || category === x.category) &&
        (p.get("verified") !== "1" || x.verified) &&
        matches(p, city, x, [x.title, x.place, x.provider.name, x.description, x.provider.description]),
    )
    .map((x) => ({ ...x, slots: openSlots(x, now) }))
    .filter((x) => p.get("available") !== "1" || x.slots.length)
    .sort((a, b) => (a.slots[0] ?? Infinity) - (b.slots[0] ?? Infinity));
}
export function openSlots(offer: Offer, now: number) {
  return offer.slots.filter((t) => t > now).sort((a, b) => a - b);
}
export function lessonsFor(lessons: Lesson[], p: URLSearchParams, city: string, now: number) {
  const club = p.get("club"),
    format = p.get("format"),
    day = p.get("day");
  return lessons
    .filter(
      (x) =>
        x.state === "open" &&
        x.start > now &&
        (!club || club === x.club) &&
        (!format || format === x.format) &&
        (p.get("available") !== "1" ||
          (x.count < x.capacity && x.can_join && (!x.my || x.my.state === "left"))) &&
        (!day || new Date(x.start).toLocaleDateString("sv-SE", { timeZone: x.zone }) === day) &&
        matches(p, city, x, [x.place, x.title, x.host]),
    )
    .sort((a, b) => a.start - b.start);
}
export type Entry =
  { kind: "offer"; row: Offer } | { kind: "lesson"; row: Lesson } | { kind: "order"; row: Order };
export const entryKey = (x: Entry) => x.kind + ":" + x.row.id;
export function personal(data: Dashboard, past: boolean): Entry[] {
  const entries = [
    ...data.lessons
      .filter((x) => (x.mine || x.my || x.invited) && past === ["finished", "cancelled"].includes(x.state))
      .map((row) => ({ kind: "lesson" as const, row })),
    ...data.orders
      .filter((x) => !x.admin && past === ["completed", "cancelled", "expired", "rejected"].includes(x.state))
      .map((row) => ({ kind: "order" as const, row })),
  ];
  return entries.sort((a, b) => (past ? -1 : 1) * (a.row.start - b.row.start));
}
