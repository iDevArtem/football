import assert from "node:assert/strict";
import { it } from "node:test";
import type { Offer } from "../../types/community";
import { local } from "../../utils/localTime.ts";
import { publishDemoCall, replyInDemo } from "../field/demo.ts";
import {
  callError,
  callPayload,
  linkGame,
  newCall,
  privateClub,
  reschedule,
  type Audience,
  type Draft,
} from "./draft.ts";

const now = +new Date(2030, 5, 1, 15);
const start = +new Date(2030, 5, 1, 19);
const game = { id: "game", club: "club", start: start + 9500, duration: 90, public: false } as Offer;
const me: Audience = {
  wide: true,
  clubs: [{ id: "club", name: "Факел", manage: false }],
  games: [game],
};
const draft: Draft = {
  ...newCall("Киев", "Центр", now),
  description: " Ищем вратаря ",
  intent: "keeper",
};
const min = 60000;

it("prepares a city call with trimmed text and explicit nulls for optional fields", () => {
  for (const step of ["target", "schedule", "terms"] as const)
    assert.equal(callError(step, draft, me, now), undefined);
  assert.deepEqual(callPayload(draft), {
    direction: "seek",
    intent: "keeper",
    description: "Ищем вратаря",
    city: "Киев",
    area: "Центр",
    places: 1,
    start,
    end: start + 60 * min,
    expires: start,
    club: null,
    game: null,
    price: 0,
    payer: "player",
    level: null,
    position: null,
  });
  assert.equal(newCall("Киев", "Центр", start).day, "2030-06-02");
});

it("preserves the fee, payer, filters and place count on an offer", () => {
  const payload = callPayload({
    ...draft,
    direction: "offer",
    level: "amateur",
    position: "GK",
    price: "100",
    payer: "organizer",
    places: "3",
  });
  assert.deepEqual(
    [payload.direction, payload.level, payload.position, payload.price, payload.payer, payload.places],
    ["offer", "amateur", "GK", 100, "organizer", 3],
  );
});

it("moves the deadline and end with the start, including a change of day", () => {
  const d = { ...draft, expires: local(start - 30 * min) };
  const shifted = { ...d, ...reschedule(d, "2030-06-03", "23:30") };
  assert.equal(shifted.end, "2030-06-04T00:30");
  assert.equal(shifted.expires, "2030-06-03T23:00");
  assert.equal(callError("schedule", shifted, me, now), undefined);
  assert.equal(callError("schedule", { ...shifted, expires: shifted.end }, me, now), undefined);
  assert.ok(callError("schedule", shifted, me, Date.parse(shifted.expires)));
});

it("restores an editable schedule after clearing and re-entering the start", () => {
  const cleared = { ...draft, ...reschedule(draft, draft.day, "") };
  assert.ok(callError("schedule", cleared, me, now));
  const d = { ...cleared, ...reschedule(cleared, draft.day, "20:30") };
  assert.equal(d.end, "2030-06-01T21:30");
  assert.equal(d.expires, "2030-06-01T20:30");
  assert.equal(callError("schedule", d, me, now), undefined);
});

it("requires valid future dates, an ordered interval and a deadline within 90 days", () => {
  for (const change of [
    { day: "2030-06-31" },
    { time: "24:00" },
    { time: "" },
    { end: local(start) },
    { end: local(now + 91 * 86400000) },
    { expires: local(start + 61 * min) },
    { expires: local(now) },
    { expires: "" },
  ]) {
    assert.ok(callError("schedule", { ...draft, ...change }, me, now), JSON.stringify(change));
  }
  assert.ok(callError("schedule", draft, me, start));
});

it("keeps exact game timestamps, the private club and cutoff, even with seconds at kickoff", () => {
  const d = { ...draft, ...linkGame(game) };
  const payload = callPayload(d);
  assert.equal(payload.start, game.start);
  assert.equal(payload.end, game.start + 90 * min);
  assert.equal(payload.expires, game.start);
  assert.equal(payload.game, "game");
  assert.equal(payload.club, "club");
  assert.equal(privateClub(game), "club");
  assert.ok(callError("target", d, { ...me, clubs: [] }, now));
  assert.equal(privateClub({ ...game, public: true }), "");
  assert.ok(callError("terms", { ...d, club: "" }, me, now));
  assert.ok(callError("schedule", { ...d, expires: local(start + min) }, me, now));
  assert.equal(callError("schedule", d, me, now), undefined);
  assert.equal(callPayload({ ...d, ...linkGame() }).game, null);
});

it("requires a new selection if a linked game disappears, changes time or changes visibility", () => {
  const d = { ...draft, ...linkGame(game) };
  for (const games of [
    [],
    [{ ...game, duration: 60 }],
    [{ ...game, start: start + min }],
    [{ ...game, public: true }],
  ]) {
    assert.ok(callError("target", d, { ...me, games }, now));
  }
  assert.equal(callError("target", d, { ...me, games: [{ ...game, reserve: true }] }, now), undefined);
});

it("keeps club-only audiences private and rejects unavailable clubs", () => {
  assert.ok(callError("terms", draft, { ...me, wide: false }, now));
  assert.equal(callError("terms", { ...draft, club: "club" }, { ...me, wide: false }, now), undefined);
  assert.ok(callError("terms", { ...draft, club: "other" }, me, now));
});

it("validates limits and contact details before publication", () => {
  for (const description of [
    " ",
    "я",
    "а".repeat(281),
    "@nick",
    "www.example.org",
    "t.me/abc",
    "+380 (50) 123-45-67",
    "48.5001, 32.2654",
  ])
    assert.ok(callError("target", { ...draft, description }, me, now));
  for (const area of ["", "   ", "я".repeat(65), "https://example.org"])
    assert.ok(callError("schedule", { ...draft, area }, me, now));
  for (const places of ["", "-1", "0", "1.5", "61"])
    assert.ok(callError("target", { ...draft, places }, me, now));
  for (const price of ["", "-1", "0.1", "100001"])
    assert.ok(callError("terms", { ...draft, price }, me, now));
  assert.equal(
    callError("target", { ...draft, description: "Футбол 5 на 5", places: "60" }, me, now),
    undefined,
  );
  assert.equal(callError("terms", { ...draft, price: "100000" }, me, now), undefined);
});

it("creates an isolated demo group with the selected terms and two pending replies", () => {
  const d = { ...newCall("Киев", "Центр", now, true), price: "100", places: "1", position: "GK" };
  const row = publishDemoCall(callPayload(d), 4);
  assert.equal(row.start, +new Date(2030, 5, 2, 18));
  assert.equal(row.price, 100);
  assert.equal(row.position, "GK");
  assert.equal(row.left, 1);
  assert.equal(row.replies.filter((r) => r.state === "pending").length, 2);
  assert.equal(replyInDemo(row, "1").state, "filled");
});

it("keeps only the public pitch reference and drops it for another city or linked game", () => {
  const pitch = { city: "КИЕВ", venue: "v", space: "s", name: "Парк" };
  assert.deepEqual(callPayload({ ...draft, pitch }).pitch, { venue: "v", space: "s" });
  assert.equal(callPayload({ ...draft, pitch, city: "Львов" }).pitch, undefined);
  assert.equal(callPayload({ ...draft, pitch, game }).pitch, undefined);
});
