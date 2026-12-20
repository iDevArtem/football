import { it } from "node:test";
import assert from "node:assert/strict";
import { coOrganizerCapacity } from "./organizers.ts";

it("uses the server limit for both the counter and the add button", () => {
  for (const [count, limit, canAdd] of [
    [0, 0, false],
    [0, 1, true],
    [1, 1, false],
    [3, 2, false],
    [5, 7, true],
    [7, 7, false],
  ] as const) {
    const capacity = coOrganizerCapacity(count, limit);
    assert.equal(capacity.label, `${count}/${limit}`);
    assert.equal(capacity.canAdd, canAdd);
    assert.equal(Boolean(capacity.reason), !canAdd);
  }
});

it("does not invent a limit when game details lack a valid value", () => {
  for (const limit of [undefined, -1, 0.5, NaN]) {
    const capacity = coOrganizerCapacity(2, limit);
    assert.equal(capacity.label, "2");
    assert.equal(capacity.canAdd, false);
    assert.ok(capacity.reason);
  }
});
