import { it } from "node:test";
import assert from "node:assert/strict";
import type { FieldEntry } from "../../types/community";
import { callStatus, communityTab, feedQuery, isFeed, pageSize } from "./feed.ts";
import { callDescription } from "./callLabel.ts";

const now = new Date(2026, 2, 28, 22, 15).getTime();
const query = (search = "") => feedQuery(new URLSearchParams(search), now);
const status = (patch: Partial<FieldEntry>) =>
  callStatus(
    { state: "open", places: 2, left: 1, mine: false, expires: now + 1000, ...patch } as FieldEntry,
    now,
  );

it("only puts the main feed and personal requests into the game view", () => {
  for (const input of ["", "tab=calls", "tab=mine", "tab=unknown"])
    assert.ok(isFeed(communityTab(new URLSearchParams(input))));
  for (const input of ["players", "contacts", "settings", "safety", "new"])
    assert.equal(isFeed(communityTab(new URLSearchParams({ tab: input }))), false);
});

it("forwards all supported filters before paging, including a zero budget and no field arguments", () => {
  const { query: q } = query(
    "city=+Киев+&area=Центр&following=true&club=abc&position=GK&level=pro&budget=0&free=1&page=3&entry=secret&focus=target&field=true&offset=-4&mine=true",
  );
  assert.deepEqual(Object.fromEntries(q), {
    city: "Киев",
    area: "Центр",
    following: "true",
    club: "abc",
    position: "GK",
    level: "pro",
    budget: "0",
    free: "1",
    offset: String(2 * pageSize),
  });
  assert.equal(pageSize, 30);
});

it("never restricts personal requests to followed accounts and defaults to all dates and cities", () => {
  assert.deepEqual(Object.fromEntries(query("tab=mine&following=true&entry=key").query), {
    offset: "0",
    mine: "true",
  });
  for (const page of ["0", "-1", "1.1", "undefined", "1e50"])
    assert.equal(query("page=" + page).offset, 0);
});

it("uses local midnight boundaries even when the clock changes overnight", () => {
  const today = query("day=today").dates;
  const tomorrow = query("day=tomorrow").dates;
  assert.equal(today.start, +new Date(2026, 2, 28));
  assert.equal(today.end, +new Date(2026, 2, 29));
  assert.equal(tomorrow.start, today.end);
  assert.equal(tomorrow.end, +new Date(2026, 2, 30));
});

it("preserves both ends of a custom interval or omits both", () => {
  assert.deepEqual(query("start=1000&end=2000").dates, { day: "interval", start: 1000, end: 2000 });
  for (const input of [
    "start=1",
    "end=2",
    "start=2&end=2",
    "start=3&end=2",
    "start=x&end=2",
    "start=1&end=1e60",
  ]) {
    const q = query(input).query;
    assert.ok(!q.has("start") && !q.has("end"));
  }
});

it("only allows new or withdrawn replies on open calls with room", () => {
  assert.equal(status({}).canReply, true);
  assert.equal(status({ response: "withdrawn" }).canReply, true);
  for (const response of ["pending", "accepted", "rejected", "joining", "joined"])
    assert.equal(status({ response }).canReply, false);
  assert.equal(status({ mine: true }).canReply, false);
  assert.equal(status({ left: 0 }).canReply, false);
  assert.equal(status({ state: "filled" }).canReply, false);
});

it("keeps withdrawal available for pending and accepted players in a full group, never after joining", () => {
  for (const response of ["pending", "accepted"])
    assert.equal(status({ response, state: "filled", left: 0 }).withdraw, true);
  for (const response of ["rejected", "joining", "joined", "withdrawn"])
    assert.equal(status({ response }).withdraw, false);
});

it("only counts pending replies for the author and leaves expired or removed requests read-only", () => {
  const replies = [
    { key: "a", name: "Автор", state: "pending" },
    { key: "b", name: "Участник", state: "accepted" },
  ];
  assert.equal(status({ mine: true, replies }).pending, 1);
  assert.equal(status({ replies }).pending, 0);
  for (const state of ["expired", "cancelled", "hidden"]) {
    const closed = status({ state, response: "pending" });
    assert.equal(closed.active, false);
    assert.equal(closed.response, "unanswered");
    assert.equal(closed.withdraw, false);
    assert.equal(status({ state, mine: true, replies }).pending, 0);
  }
  assert.equal(status({ expires: now }).state, "expired");
  assert.equal(status({ state: "cancelled", expires: now - 100 }).state, "cancelled");
});

it("keeps the same invitation title and description on the field and in the feed", () => {
  assert.equal(
    callDescription({ description: "Кто с нами? Возьми мяч." }, "Кто с нами?"),
    "Возьми мяч.",
  );
  assert.equal(
    callDescription({ description: "Ищем игроков в центре" }, "Ищем игроков"),
    "Ищем игроков в центре",
  );
});
