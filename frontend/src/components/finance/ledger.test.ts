import { it } from "node:test";
import assert from "node:assert/strict";
import type { Book, Collection, Dashboard, Fee, Line, Operation } from "../../types/finance";
import {
  activity,
  clubTools,
  feeSummary,
  financeTab,
  matches,
  payable,
  serviceRoute,
  totals,
} from "./ledger.ts";

const own: Line = {
  id: "player",
  mine: true,
  name: "Максим",
  included: true,
  version: 2,
  history: [],
  amount: 12500,
  net: 10000,
  returned: 0,
  debt: 2500,
  refund_due: 0,
};
const friend: Line = {
  ...own,
  id: "friend",
  name: "Павел",
  included: false,
  amount: 0,
  net: 2500,
  debt: 0,
  refund_due: 2500,
};
const game: Collection = {
  id: "a",
  title: "Футзал",
  at: 10,
  manager: true,
  state: "payment_collection",
  lines: [own, friend, { ...own, id: "other", mine: false, name: "Иван" }],
};
const fee: Fee = {
  id: "f",
  at: 8,
  note: "Форма",
  member: "player",
  amount: 9000,
  net: 3500,
  cancelled: true,
};
const order: Operation = {
  id: "o",
  kind: "order",
  at: 11,
  title: "Разбор",
  state: "disputed",
  manager: true,
  mine: false,
  amount: 25000,
  net: 10000,
  debt: 0,
  refund_due: 0,
  returned: 0,
};
const data: Dashboard = {
  games: [game, { ...game, id: "b", manager: false, lines: [own] }],
  clubs: [
    { id: "c", name: "Парк", fees: [fee], rights: ["read"] },
    { id: "d", name: "Восток", fees: [{ ...fee, cancelled: false }], rights: [] },
  ],
  admin: false,
  as_of: 12,
  operations: [order, { ...order, state: "completed", id: "o2", mine: true, manager: false, net: 25000 }],
};

it("keeps player and invited friend together without netting debt against pending refunds", () => {
  const items = activity(data, "personal");
  assert.deepEqual(
    items.map((x) => x.key),
    ["order:o2:", "game:a", "game:b", "fee:c:f", "fee:d:f"],
  );
  const row = items[1];
  assert.deepEqual(row.bill, { amount: 12500, net: 12500, debt: 2500, refund_due: 2500, returned: 0 });
  assert.ok(matches(row, "debt", "  ПАВ "));
  assert.ok(matches(row, "refund_due"));
  assert.ok(!matches(row, "all", "иван"));
  assert.ok(!matches(row, "settled"));
  assert.equal(totals(items.map((i) => i.bill)).debt, 10500);
});

it("limits collections to managed games and marks incomplete reports only for organisers", () => {
  const rows = activity(data, "games");
  assert.equal(rows.length, 1);
  assert.ok(matches(rows[0], "debt", "иван"));
  assert.equal(rows[0].bill.debt, 5000);
  const paid = {
    ...data,
    games: [{ ...game, missing: true, lines: [{ ...own, net: own.amount, debt: 0 }] }],
  };
  assert.equal(matches(activity(paid, "games")[0], "settled"), false);
  assert.equal(matches(activity(paid, "personal")[0], "settled"), true);
});

it("keeps disputed services visible without labeling them settled or payable", () => {
  const work = activity(data, "work");
  assert.deepEqual(
    work.map((i) => i.key),
    ["order:o:"],
  );
  assert.ok(matches(work[0], "all"));
  assert.ok(!matches(work[0], "debt"));
  assert.ok(!matches(work[0], "settled"));
});

it("distinguishes individual lesson registrations in the provider search", () => {
  const lesson = { ...order, kind: "lesson" as const, title: "Футбол", state: "finished", mine: true };
  const dashboard = { ...data, operations: ["a12345", "b12345"].map((entry) => ({ ...lesson, entry })) };
  const items = activity(dashboard, "work");
  assert.equal(items.filter((x) => matches(x, "all", "a12345")).length, 1);
  assert.notEqual(items[0].key, items[1].key);
});

it("separates own club fees by club, including cancellations and partial payments", () => {
  assert.deepEqual(feeSummary(fee), { amount: 0, net: 3500, returned: 0, debt: 0, refund_due: 3500 });
  assert.equal(activity(data, "clubs", "d")[0].bill.debt, 5500);
  assert.equal(activity(data, "clubs", "c").length, 1);
  assert.deepEqual(activity(data, "clubs", "unknown"), []);
});

it("requires a current included payment owned by the viewer for a personal mark", () => {
  assert.ok(payable(game, own));
  assert.ok(!payable({ ...game, state: "closed" }, own));
  for (const change of [{ mine: false }, { included: false }, { debt: 0 }])
    assert.ok(!payable(game, { ...own, ...change }));
});

it("resolves old game links, explicit personal views and transfers into the correct club", () => {
  const select = (q: string) => financeTab(new URLSearchParams(q), data);
  assert.equal(select("game=a"), "games");
  assert.equal(select("game=b"), "personal");
  assert.equal(select("game=a&tab=personal"), "personal");
  assert.equal(select("game=a&club=c"), "clubs");
  assert.equal(select("tab=preview"), "personal");
  assert.equal(select("tab=constructor"), "personal");
});

it("does not promote membership or read rights to cash management", () => {
  const book: Book = {
    ...data.clubs[0],
    owner: false,
    entries: [],
    audit: [],
    grants: {},
    version: 1,
    people: [],
  };
  assert.deepEqual(clubTools(book), { full: true, create: false, reconcile: false, access: false });
  assert.equal(clubTools({ ...book, rights: [] }).full, false);
  assert.equal(clubTools({ ...book, rights: ["read", "reconcile"] }).reconcile, true);
  assert.equal(clubTools({ ...book, owner: true }).access, true);
});

it("opens active services and leaves archived payments read-only", () => {
  assert.equal(serviceRoute(order), "/training?tab=mine&order=o");
  assert.equal(serviceRoute({ ...order, kind: "lesson" }), "/training?tab=mine&lesson=o");
  assert.equal(serviceRoute({ ...order, kind: "archive" }), null);
  assert.equal(serviceRoute({ ...order, kind: "booking", venue: "abc" }), "/venues/abc?tab=bookings");
});

it("routes a personal receipt to a single customer booking, keeping work actions separate", () => {
  const booking = { ...order, kind: "booking" as const, venue: "v", mine: true };
  assert.equal(serviceRoute(booking, false), "/venues/v?tab=bookings&player=1&booking=o");
  assert.equal(serviceRoute(booking, true), "/venues/v?tab=bookings&work=1&booking=o");
  assert.equal(serviceRoute(order, true), "/training?tab=mine&order=o&work=1");
});
