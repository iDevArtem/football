import assert from "node:assert/strict";
import { it } from "node:test";
import { pilotRows, share, type PilotReport } from "./pilotStats.ts";

const report: PilotReport = {
  start: "2026-11-01T10:00:00Z",
  end: "2026-11-08T10:00:00Z",
  games: { scheduled: 15, finished: 11, cancelled: 1, places: 99, confirmed: 73, reserve: 9 },
  players: { unique: 42, returning: 12 },
  organizers: { unique: 6, returning: 3 },
  collections: { started: 8, closed: 7, payers: 64, paid: 51 },
  live: { started: 5, finalized: 4, corrected_finals: 2, aborted: 1 },
};

it("Отличает отсутствие выборки от нулевого результата", () => {
  assert.equal(share(0, 0), "—");
  assert.equal(share(0, 7).replace(/\s/g, ""), "0%");
  assert.equal(share(2, 3).replace(/\s/g, ""), "66,7%");
});

it("Для каждого показателя берёт свою группу игр, аккаунтов, сборов или сессий", () => {
  const [games, payments, live] = pilotRows(report).map(group =>
    group.rows.map(([, count, total]) => [count, total]),
  );
  assert.deepEqual(games, [[11, 15], [73, 99], [12, 42], [3, 6]]);
  assert.deepEqual(payments, [[8, 11], [7, 8], [51, 64]]);
  assert.deepEqual(live, [[4, 5], [2, 4]]);
});
