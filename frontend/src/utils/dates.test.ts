import assert from "node:assert/strict";
import { test } from "node:test";
import { formatMatchWhen } from "./dates.ts";

test("День матча меняется в местную полночь, даже если сервер не прислал суффикс UTC", () => {
  const start = new Date(2026, 11, 31, 0, 15);
  const before = new Date(2026, 11, 30, 23, 55);
  const iso = start.toISOString();
  const tomorrow = formatMatchWhen(iso, 90, before);
  assert.equal(tomorrow.dayLabel, "Завтра");
  assert.equal(tomorrow.time, "00:15");
  assert.match(tomorrow.subLabel, /31 .* · 90 мин$/);
  assert.deepEqual(formatMatchWhen(iso.slice(0, -1), 90, before), tomorrow);
  assert.deepEqual(formatMatchWhen(iso, 90, start), { ...tomorrow, dayLabel: "Сегодня" });
});

test("Для дальней даты длительность вынесена отдельно, у неизвестной даты нет фиктивного времени", () => {
  const when = formatMatchWhen(new Date(2026, 6, 12, 19).toISOString(), 60, new Date(2026, 6, 1));
  assert.match(when.dayLabel, /12/);
  assert.equal(when.subLabel, "60 мин");
  assert.deepEqual(formatMatchWhen("", 60), {
    time: "--:--",
    dayLabel: "Дата уточняется",
    subLabel: "60 мин",
  });
});
