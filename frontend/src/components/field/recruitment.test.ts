import { test } from "node:test";
import assert from "node:assert/strict";
import type { FieldEntry } from "../../types/community";
import { callStatus } from "../community/feed.ts";
import { availability, callCost } from "../community/callLabel.ts";
import type { GameSummary } from "../../types/domain";
import { callTitle, group, guestField, waiting } from "./players.ts";

test("Группа игры показывает участника один раз и ведёт прямо к записи", () => {
  const row = { id: "a", kind: "practice", state: "open", expires: 100, direct: true,
    places: 10, left: 8, playing: true, rate: 600, price: 60 } as FieldEntry;
  assert.equal(group(row).length, 3);
  assert.equal(group(row).filter(p => p.self).length, 1);
  assert.equal(group({ ...row, mine: true, author_playing: true }).length, 2);
  assert.equal(callTitle(row), "Тренировка");
  assert.equal(callTitle({ ...row, game_status: "gathering" }), "Тренировка · Сбор игроков");
  assert.equal(callStatus(row, 1).canReply, false);
  assert.equal(callCost(row), "600 ₴/ч на всех");
  assert.equal(availability({ ...row, flexible_capacity: true }), "Открытый набор");
  assert.equal(availability({ ...row, target_players: 5 }), "Нужно ещё 3 · Уже 2");
  assert.equal(callCost({ ...row, target_players: 5, price: 120, payment_timing: "before" }),
    "≈ 120 ₴ с игрока · до тренировки");
  assert.equal(callCost({ ...row, kind: "match", target_players: 5, price: 120, payment_timing: "before" }),
    "≈ 120 ₴ с игрока · до игры");
});

test("Свободный игрок остаётся один на поле, приглашения не занимают места на лавке", () => {
  const row = { id: "player", name: "Лев", searching: true, intent: "play", places: 2, left: 2,
    description: "Сыграю после работы", state: "open", expires: 100 } as FieldEntry;
  assert.equal(group(row)[0].title, "Ищу игру");
  assert.equal(callStatus(row, 1).canReply, true);
  const sent = { ...row, response: "pending" };
  assert.equal(callStatus(sent, 1).canReply, false);
  assert.deepEqual(waiting(sent), []);
  const mine = { ...row, mine: true, replies: [{ key: "a", name: "Макс", state: "pending", game: "g" }] };
  assert.equal(group(mine).length, 1);
  assert.equal(group(mine)[0].pending, 1);
  assert.deepEqual(waiting(mine), []);
});

test("На поле гостя остаются все текущие игры города, клич выделяет только открытый набор", () => {
  const now = new Date("2027-10-06T10:00:00Z").getTime();
  const game = {
    id: "g", is_public: true, title: "Матч", city: "Киев", kind: "match", duration_minutes: 60,
    max_players: 10, confirmed_count: 6, hourly_rate: 600, start_at: new Date(now + 3600000).toISOString(),
    status: "registration_open",
  } as GameSummary;
  const rows = guestField([
    game,
    { ...game, id: "called", recruiting: true },
    { ...game, id: "full", recruiting: true, confirmed_count: 10 },
    { ...game, id: "closed", status: "registration_closed", recruiting: true },
    { ...game, id: "live", status: "game_started", start_at: new Date(now - 1).toISOString() },
    { ...game, id: "past", start_at: new Date(now - 1).toISOString() },
    { ...game, id: "private", is_public: false },
    { ...game, id: "different", city: "Одесса" },
  ], " киев ", now);
  assert.deepEqual(rows.map(row => row.id), ["live", "g", "called", "full", "closed"]);
  assert.deepEqual(rows.filter(row => group(row)[0].recruiting).map(row => row.id), ["called"]);
  assert.equal(availability(rows[3]), "Состав набран · Резерв");
  assert.equal(availability(rows[4]), "Запись закрыта");
  assert.equal(availability(rows[0]), "Идёт игра");
  assert.equal(callStatus(rows[0], now).active, true);
  const [live] = guestField([{ ...game, status: "game_started", live_active: true, recruiting: true }], "Киев", now);
  assert.equal(group(live)[0].playingLabel, "LIVE");
  assert.equal(group(live)[0].recruiting, false);
  const mine: FieldEntry = { ...live, playing: true, live_score: [2, 0], live_minute: 34 };
  assert.equal(availability(mine), "LIVE · 2:0 · 34′");
  assert.equal(group({ ...mine, playing: false })[0].playingLabel, "LIVE");
  assert.equal(availability({ ...mine, live_minute: undefined }), "LIVE · 2:0");
  assert.equal(availability({ ...mine, kind: "practice" }), "Идёт тренировка");
  assert.deepEqual(guestField([game, { ...game, id: "o", city: "Одесса" }], "Киев", now, "o").map(r => r.id), ["o"]);
});
