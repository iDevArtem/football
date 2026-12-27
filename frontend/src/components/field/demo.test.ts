import assert from "node:assert/strict";
import { it } from "node:test";
import { demoCall, demoCalls, replyInDemo } from "./demo.ts";
import { group } from "./players.ts";

it("starts with four groups, ten players and two requests and resets independently", () => {
  const rows = demoCalls();
  assert.deepEqual(rows.map(row => group(row).length), [3, 2, 1, 4]);
  assert.equal(group(rows[0])[0].pending, 2);
  const accepted = replyInDemo(rows[0], "2");
  assert.equal(group(accepted).length, 4);
  assert.equal(group(accepted)[0].pending, 1);
  assert.equal(replyInDemo(accepted, "2"), accepted);
  assert.deepEqual(demoCalls().map(row => group(row).length), [3, 2, 1, 4]);
});

it("lets me join and leave without replacing someone else", () => {
  const other = demoCalls()[3];
  const joined = replyInDemo(other);
  const names = group(other).map(p => p.name);
  assert.deepEqual(group(joined).map(p => p.name), [names[0], "Вы", ...names.slice(1)]);
  assert.deepEqual(group(replyInDemo(joined)), group(other));
});

it("starts my new call alone and only adds accepted players", () => {
  const row = demoCall("a", "Вы", "Подол", "Футбол", 18, 1, [], ["Паша", "Вадим"]);
  assert.equal(group(row).length, 1);
  const full = replyInDemo(row, "1");
  assert.equal(full.state, "filled");
  assert.deepEqual(group(full).map(p => p.name), ["Вы", "Вадим"]);
  assert.equal(replyInDemo(full, "0"), full);
});

it("allows declining the remaining requests when the last spot has already been taken", () => {
  const row = demoCall("a", "Вы", "Подол", "Футбол", 18, 1, [], ["Паша", "Вадим"]);
  const full = replyInDemo(row, "0");
  const declined = replyInDemo(full, "1", true);
  assert.deepEqual(declined.replies.map(r => r.state), ["accepted", "rejected"]);
  assert.equal(declined.left, 0);
  assert.equal(declined.state, "filled");
  assert.equal(group(declined)[0].pending, 0);
  assert.deepEqual(group(declined).map(r => r.name), ["Вы", "Паша"]);
  assert.equal(replyInDemo(declined, "0", true), declined);
});
