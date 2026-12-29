import { it } from "node:test";
import assert from "node:assert/strict";
import type { Dashboard, Lesson, Offer, Order } from "../../types/training";
import { trainingLink, offersFor, personal, entryKey, sectionOf, tabQuery, sections } from "./catalog.ts";

const now = Date.parse("2026-01-02T21:30:00Z");
const offer = {
  id: "a",
  active: true,
  valid: true,
  category: "coach",
  city: "Киев",
  place: "Парк",
  title: "Техника",
  description: "Контроль мяча",
  provider: { name: "Олег", description: "" },
  price: 12050,
  verified: true,
  slots: [now + 4, now, now - 1, now + 2],
} as Offer;
const keeper: Offer = { ...offer, id: "b", category: "keeper_coach", verified: false, slots: [now + 1] };
const params = (query = "") => new URLSearchParams(query);
it("keeps both coaching specializations, excludes inactive and invalid offers and shows upcoming slots in order", () => {
  const rows = [
    offer,
    keeper,
    { ...offer, category: "keeper" as const },
    { ...offer, active: false },
    { ...offer, valid: false },
  ];
  const p = tabQuery("coaches", "Киев");
  const result = offersFor(rows, p, " кИев ", now);
  assert.deepEqual(
    result.map((x) => x.id),
    ["b", "a"],
  );
  assert.deepEqual(result[1].slots, [now + 2, now + 4]);
  assert.equal(offer.slots.length, 4);
  p.set("role", "keeper_coach");
  assert.deepEqual(offersFor(rows, p, "", now), [keeper]);
  p.set("verified", "1");
  assert.equal(offersFor(rows, p, "", now).length, 0);
});
it("combines city, whole and fractional price limits, words and availability", () => {
  const rows = [offer, { ...keeper, slots: [now] }];
  const p = params("q=олеГ+ПАрк+мяча&rate=120.50&available=1");
  assert.deepEqual(
    offersFor(rows, p, "", now).map((x) => x.id),
    ["a"],
  );
  assert.equal(offersFor(rows, p, "Львов", now).length, 0);
  p.set("rate", "120");
  assert.equal(offersFor(rows, p, "", now).length, 0);
});
const lesson = {
  id: "l",
  city: "Киев",
  zone: "Europe/Kyiv",
  start: Date.parse("2026-01-02T22:05Z"),
  state: "open",
  club: "c",
  format: "group",
  can_join: true,
  count: 2,
  capacity: 3,
} as Lesson;
it("routes training creation, club and search links to games while preserving existing records", () => {
  assert.equal(trainingLink(params()), "/games?kind=training");
  assert.equal(trainingLink(params("available=1&q=coach")), "/games?kind=training&q=coach&free=1");
  assert.equal(trainingLink(params("tab=new&club=c")), "/games/new?kind=training&club_id=c");
  assert.equal(trainingLink(params("tab=new&club=c&call=k")), "/games/new?kind=training&club_id=c");
  assert.equal(trainingLink(params("club=c")), "/cabinet/clubs/c?tab=training");
  for (const target of ["club=c&lesson=abc", "tab=mine", "tab=services", "tab=studio", "order=o"])
    assert.equal(trainingLink(params(target)), null);
});
it("merges invitations and my orders by time and keeps moderation separate from history", () => {
  const order = { id: "l", state: "requested", start: now } as Order;
  const dashboard = {
    lessons: [lesson, { ...lesson, invited: true }, { ...lesson, id: "done", mine: true, state: "finished" }],
    orders: [order, { ...order, admin: true }, { ...order, id: "cancel", state: "cancelled" }],
  } as Dashboard;
  assert.deepEqual(personal(dashboard, false).map(entryKey), ["order:l", "lesson:l"]);
  assert.deepEqual(personal(dashboard, true).map(entryKey), ["lesson:done", "order:cancel"]);
});
it("round trips the service sections and opens direct lesson, studio and notification links", () => {
  for (const tab of Object.keys(sections) as Array<keyof typeof sections>) {
    const p = tabQuery(tab, "Киев");
    assert.equal(sectionOf(p), tab);
    assert.equal(p.get("city"), "Киев");
  }
  assert.equal(sectionOf(params("tab=mine")), "mine");
  assert.equal(sectionOf(params("lesson=abc")), "mine");
  assert.equal(sectionOf(params("tab=studio")), "services");
});

it("separates coaching from match services and hosted dates from player orders", () => {
  const referee = { ...offer, id: "ref", category: "referee" as const };
  const items = [keeper, referee, offer];
  assert.deepEqual(offersFor(items, tabQuery("services", ""), "", now).map(x => x.id), ["ref"]);
  const data = {
    lessons: [{ ...lesson, mine: true }], orders: [{ id: "client", state: "requested" }],
  } as Dashboard;
  assert.deepEqual(personal(data, false, true).map(entryKey), ["lesson:l"]);
  assert.deepEqual(personal(data, false, false).map(entryKey), ["order:client"]);
});
