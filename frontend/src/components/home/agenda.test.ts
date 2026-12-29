import { it } from "node:test";
import assert from "node:assert/strict";
import type { GameSummary } from "../../types/domain";
import { agenda, type Appointment } from "./agenda.ts";

const start = Date.parse("2027-03-01T10:00Z");
const end = start + 3600000;
const game = {
  id: "g", start_at: new Date(start).toISOString(), duration_minutes: 60, status: "full",
  title: "Матч", created_by: "me", participants: [],
} as GameSummary;
const booking: Appointment = {
  kind: "booking", venue: "v", id: "b", title: "Зал", start, end, game: "g",
  state: "confirmed", cancel_requested: false,
};

it("only groups explicit rental links that still match the entire interval", () => {
  const events = agenda([game], [booking, { ...booking, game: null, id: "other" }], "me", start);
  assert.equal(events.length, 2);
  assert.equal(events[0].bookings.length, 1);
  assert.match(events[0].bookings[0].to, /player=1&booking=b$/);
  assert.equal(agenda([game], [{ ...booking, end: end + 1 }], "me", start).length, 2);
  assert.equal(agenda([{ ...game, status: "cancelled" }], [booking], "me", start)[0].id, "b");
  assert.deepEqual(agenda([game], [booking], "me", end), []);
});

it("keeps player reserve and personal training, excludes club-only and administrator access", () => {
  const club = { ...game, created_by: "other", is_owner: true, can_manage: true };
  const reserve = { ...club, id: "r", participants: [{ user_id: "me", type: "player", status: "reserve" }] } as GameSummary;
  const training = { ...club, id: "t", kind: "training", co_organizers: ["me"], team_format: false } as GameSummary;
  const events = agenda([club, reserve, training], [], "me", start);
  assert.deepEqual(events.map(x => x.id), ["r", "t"]);
  assert.match(events[0].detail, /Резерв/);
  assert.equal(events[1].label, "Тренировка");
});

it("matches a coach order by venue and booking even when the booking arrives first", () => {
  const order: Appointment = {
    kind: "order", category: "keeper_coach", state: "confirmed", title: "Удары", id: "o",
    start, end, rental: { venue: "v", booking: "b" },
  };
  const rows = agenda([], [
    { ...booking, game: undefined }, { ...booking, venue: "v2", game: undefined }, order,
    { kind: "lesson", state: "open", entry: "reserve", title: "Техника", id: "l", start: start - 1, end },
  ], "me", start);
  assert.deepEqual(rows.map(x => x.id), ["l", "o", "b"]);
  assert.equal(rows[1].label, "Занятие с тренером");
  assert.equal(rows[1].bookings.length, 1);
});
