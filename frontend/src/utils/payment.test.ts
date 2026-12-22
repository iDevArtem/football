import { test } from "node:test";
import assert from "node:assert/strict";
import { collectedMinor, initialExclusions } from "./payment.ts";

test("Выход из резерва учитывается, ручное исключение сохраняется", () => {
  const players = [
    { id: "a", status: "confirmed" as const },
    { id: "b", status: "reserve" as const },
    { id: "c", status: "confirmed" as const, payment_status: "not_played" as const },
  ];
  assert.deepEqual(initialExclusions(players), ["b", "c"]);
  assert.deepEqual(initialExclusions(players, ["b", "c"]), ["a", "c"]);
});

test("Частичная оплата, смешанные способы и старые отметки считаются в копейках", () => {
  const payment_parts = { card: 1050, cash: 0, other: 0 };
  const items = [
    { payment_parts, payment_status: "pending" as const },
    { payment_parts, payment_status: "not_played" as const },
    { payment_status: "paid" as const, payment_method: "cash" as const },
    { payment_status: "paid" as const, payment_parts: { card: 1000, cash: 5500, other: 0 } },
  ];
  assert.equal(collectedMinor(items, "card", 65), 2050);
  assert.equal(collectedMinor(items, "cash", 65), 12000);
});
