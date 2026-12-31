import assert from "node:assert/strict";
import { test } from "node:test";
import type { GameSummary } from "../../types/domain";
import { formation, limeModel } from "./lime.ts";

function model(fields: Partial<GameSummary> = {}) {
  return limeModel(
    {
      start_at: "2027-01-20T17:00:00Z",
      status: "registration_open",
      duration_minutes: 90,
      teams_count: 3,
      players_per_team: 5,
      confirmed_count: 15,
      max_players: 15,
      hourly_rate: 1000,
      ...fields,
    } as GameSummary,
    0,
    "Europe/Kyiv",
  );
}

test("Полный состав, резерв, третья команда и стоимость с игрока", () => {
  const m = model({ reserve_count: 5 });
  assert.equal(m.state, "Только резерв");
  assert.equal(m.turnout, "Состав набран");
  assert.equal(m.cost, "≈ 100 ₴");
  assert.equal(m.timing, "после игры");
  assert.ok(m.notes.includes("3 команды по 5"));
  assert.equal(m.start, "19:00");
  assert.equal(m.end, "20:30");
  assert.equal(m.count - formation(m.size, m.training).length, 5);
  assert.equal(model({ status: "registration_closed" }).state, "Запись закрыта");
  assert.equal(model({ team_format: false }).size, 0);
});

test("Тренировка без команд, гибкий набор, тренер и предоплата", () => {
  const m = model({
    kind: "training",
    coach: "Артём",
    flexible_capacity: true,
    target_players: 10,
    max_players: 60,
    confirmed_count: 6,
    payment_timing: "before",
  });
  assert.equal(m.format, "Тренировка");
  assert.equal(m.size, 0);
  assert.equal(m.target, 10);
  assert.equal(m.turnout, "Нужно ещё 4");
  assert.equal(m.cost, "≈ 150 ₴");
  assert.equal(m.timing, "до тренировки");
  assert.ok(m.notes.includes("Тренер · Артём"));
  assert.equal(model({ flexible_capacity: true }).cost, "1000 ₴/ч");
  assert.equal(model({ hourly_rate: 0 }).cost, "");
});

test("Все командные форматы имеют симметричные позиции внутри поля", () => {
  for (let n = 2; n <= 15; n++) {
    const points = formation(n, false);
    assert.equal(points.length, n * 2);
    assert.equal(new Set(points.map(String)).size, n * 2);
    for (const [x, y] of points) assert.ok(x > 8 && x < 184 && y > 8 && y < 120);
  }
});
