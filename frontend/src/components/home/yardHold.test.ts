import { it } from "node:test";
import assert from "node:assert/strict";
import { yardHold } from "./yardHold.ts";

const touch = { pointerId: 1, clientX: 80, clientY: 320 };

it("leaves taps alone, previews a held match and consumes its release click", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: string[] = [];
  const hold = yardHold(id => shown.push(id));
  hold.start(touch, "a");
  t.mock.timers.tick(120);
  hold.end(touch);
  assert.equal(hold.consumeClick(), false);
  t.mock.timers.tick(500);
  assert.deepEqual(shown, []);

  hold.start(touch, "b");
  t.mock.timers.tick(400);
  assert.deepEqual(shown, ["b"]);
  hold.end(touch);
  assert.equal(hold.consumeClick(), true);
  assert.equal(hold.consumeClick(), false);
  t.mock.timers.tick(2000);
  assert.deepEqual(shown, ["b", undefined]);
});

it("cancels a scroll or interrupted touch without swallowing the next tap", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: string[] = [];
  const hold = yardHold(id => shown.push(id));
  hold.start(touch, "a");
  hold.move({ ...touch, clientY: 350 });
  t.mock.timers.tick(500);
  assert.deepEqual(shown, []);
  hold.start(touch, "b");
  hold.move({ ...touch, clientY: 322 });
  t.mock.timers.tick(400);
  hold.cancel();
  assert.deepEqual(shown, ["b", undefined]);
  hold.start(touch, "c");
  hold.end(touch);
  assert.equal(hold.consumeClick(), false);
});

it("keeps a temporary squad mounted when tapping one of its players", t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const shown: string[] = [];
  const hold = yardHold(id => shown.push(id));
  hold.start(touch, "third");
  t.mock.timers.tick(400);
  hold.end(touch);
  hold.start(touch, "third");
  hold.end(touch);
  assert.deepEqual(shown, ["third"]);
  assert.equal(hold.consumeClick(), false);
});
