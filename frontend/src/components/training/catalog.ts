import type { Dashboard, Lesson, Offer, Order } from "../../types/training";

export const sections = { coaches: "Тренеры", services: "Специалисты", mine: "Мои" };
export type Section = keyof typeof sections;
export const coachCategories = ["coach", "keeper_coach"];
export function sectionOf(p: URLSearchParams): Section {
  const tab = p.get("tab");
  if (tab === "mine" || p.has("lesson") || p.has("order") || p.has("alerts")) return "mine";
  if (tab === "services" || tab === "studio" || tab === "admin")
    return p.get("category") === "coaches" ? "coaches" : "services";
  return "services";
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
  // Explicit category links from the old combined directory remain valid.
  const otherServices = !coach && !category && p.get("tab") === "services";
  return offers
    .filter(
      (x) =>
        x.active &&
        x.valid &&
        (!coach || coachCategories.includes(x.category)) &&
        (!otherServices || !coachCategories.includes(x.category)) &&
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
// Old creation links now use the same game draft and the same roster.
export function trainingLink(p: URLSearchParams) {
  const tab = p.get("tab");
  if (tab === "new") {
    const next = new URLSearchParams({ kind: "training" });
    if (p.get("call")) next.set("call", p.get("call"));
    else if (p.get("club")) next.set("club_id", p.get("club"));
    if (p.get("city")) next.set("city", p.get("city"));
    return "/games/new?" + next;
  }
  if (p.has("lesson") || p.has("order") || p.has("offer") || p.has("alerts") ||
      ["mine", "services", "studio", "admin"].includes(tab)) return null;
  if (p.get("club")) return "/cabinet/clubs/" + encodeURIComponent(p.get("club")) + "?tab=training";
  const next = new URLSearchParams({ kind: "training" });
  for (const key of ["city", "q"]) if (p.get(key)) next.set(key, p.get(key));
  if (p.get("available") === "1") next.set("free", "1");
  return "/games?" + next;
}

export type Entry =
  { kind: "offer"; row: Offer } | { kind: "lesson"; row: Lesson } | { kind: "order"; row: Order };
export const entryKey = (x: Entry) => x.kind + ":" + x.row.id;
export function personal(data: Dashboard, past: boolean, work?: boolean): Entry[] {
  const entries = [
    ...data.lessons
      .filter((x) => (x.mine || x.my || x.invited) && past === ["finished", "cancelled"].includes(x.state))
      .map((row) => ({ kind: "lesson" as const, row })),
    ...data.orders
      .filter((x) => !x.admin && past === ["completed", "cancelled", "expired", "rejected"].includes(x.state))
      .map((row) => ({ kind: "order" as const, row })),
  ];
  return entries.filter(x => work === undefined || Boolean(x.row.mine) === work).sort((a, b) => (past ? -1 : 1) * (a.row.start - b.row.start));
}
