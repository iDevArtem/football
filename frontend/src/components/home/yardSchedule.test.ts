import { it } from "node:test";
import assert from "node:assert/strict";
import type { GameParticipant, GameSummary } from "../../types/domain";
import { pitchKey, pitchTimes, playingAt, squad, yardEvent } from "./yardSchedule.ts";
import { schedule } from "./schedule.ts";

const now = new Date("2026-01-02T12:00:00Z");
const game = {
  id: "a", city: "Киев", title: "После работы", location: { title: "Темп", address: "А, 1" },
  start_at: "2026-01-02T16:00:00", duration_minutes: 90, status: "registration_open",
  kind: "match", confirmed_count: 7, max_players: 10,
} as GameSummary;
const practice = { ...game, kind: "training", id: "b", start_at: "2026-01-02T16:30:00Z",
  confirmed_count: 4, duration_minutes: 45 } as GameSummary;

it("keeps games and training together, preferring the personal version for registration", () => {
  const all = schedule([game, practice], [{ ...game, join_version: "new" }], [],
    { scope: "upcoming", day: "all", city: "Киев", search: "", free: false }, +now);
  assert.deepEqual(all.map(g => g.id), ["a", "b"]);
  assert.equal(all[0].join_version, "new");
  const rows = all.map(g => yardEvent(g, now));
  assert.equal(rows[0].when.time, "18:00");
  assert.equal(squad(game, undefined, rows[0].when)[0].time, rows[0].when.dayLabel + " 18:00");
  const slots = pitchTimes(rows);
  assert.deepEqual(slots.map(t => (t - rows[0].start) / 60000), [0, 30, 60, 75]);
  assert.deepEqual(slots.map(t => playingAt(rows, t).flatMap(e => squad(e.game)).length), [7, 11, 11, 7]);
  assert.deepEqual(playingAt(rows, rows[0].end), []);
});

it("separates distinct locations and leaves unspecified venues out of the pitch selector", () => {
  assert.equal(pitchKey(game), pitchKey({ ...practice, location: { ...game.location, title: " темп " } }));
  assert.notEqual(pitchKey(game), pitchKey({ ...game, city: "Львов" }));
  for (const patch of [{ address: "А, 2" }, { title: "Темп 2" }, { latitude: 50, longitude: 30 }]) {
    assert.notEqual(pitchKey(game), pitchKey({ ...game, location: { ...game.location, ...patch } }));
  }
  assert.equal(pitchKey({ ...game, location: null }), "");
});

it("uses only confirmed seats without disclosing masked names or adding the organizer", () => {
  const player = { id: "1", user_id: "u", display_name: "Ира", type: "player", status: "confirmed" } as GameParticipant;
  const participants: GameParticipant[] = [player, { ...player, id: "2", status: "reserve" },
    { ...player, id: "3", user_id: "hidden", display_name: "Hidden", is_masked: true }];
  const rows = squad({ ...game, participants, confirmed_count: 3 }, "u");
  assert.deepEqual(rows.map(r => [r.name, r.self]), [["Вы", true], ["Игрок 2", false], ["Игрок 3", false]]);
  assert.equal(new Set(rows.map(r => r.key)).size, 3);
  assert.deepEqual(squad({ ...game, confirmed_count: 0 }), []);
});
