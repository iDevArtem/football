import { test } from "node:test";
import assert from "node:assert/strict";
import type { FieldEntry } from "../../types/community";
import { callStatus } from "../community/feed.ts";
import { availability, callCost } from "../community/callLabel.ts";
import { callTitle, group } from "./players.ts";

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
