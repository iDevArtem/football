import { it } from "node:test";
import assert from "node:assert/strict";
import type { Dashboard, Lesson, Offer, Order } from "../../types/training";
import { lessonsFor, offersFor, personal, entryKey, sectionOf, tabQuery, sections } from "./catalog.ts";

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
it("uses the local date of the lesson and distinguishes a free place from reserve or invitation only", () => {
  const rows: Lesson[] = [
    lesson,
    { ...lesson, start: now },
    { ...lesson, state: "draft" },
    { ...lesson, club: "d" },
    { ...lesson, zone: "UTC" },
    { ...lesson, count: 3 },
    { ...lesson, can_join: false },
    { ...lesson, my: { state: "main" } as Lesson["my"] },
    { ...lesson, id: "again", my: { state: "left" } as Lesson["my"] },
  ];
  const p = params("club=c&day=2026-01-03&format=group");
  assert.equal(lessonsFor(rows, p, "", now).length, 5);
  p.set("available", "1");
  assert.deepEqual(
    lessonsFor(rows, p, "", now).map((l) => l.id),
    ["l", "again"],
  );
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
it("round trips the four sections and opens direct lesson, studio and notification links", () => {
  for (const tab of Object.keys(sections) as Array<keyof typeof sections>) {
    const p = tabQuery(tab, "Киев");
    assert.equal(sectionOf(p), tab);
    assert.equal(p.get("city"), "Киев");
  }
  assert.equal(sectionOf(params("tab=mine")), "mine");
  assert.equal(sectionOf(params("lesson=abc")), "lessons");
  assert.equal(sectionOf(params("tab=studio")), "services");
});
