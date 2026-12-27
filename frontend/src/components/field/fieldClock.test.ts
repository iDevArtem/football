import assert from "node:assert/strict";
import { it } from "node:test";
import { startFieldClock } from "./fieldClock.ts";

function scene(compact: boolean, hidden = false) {
  const document = Object.assign(new EventTarget(), { hidden });
  const frames = new Map<number, FrameRequestCallback>();
  const events = new Map<string, () => void>();
  let id = 0;
  Object.assign(globalThis, {
    document,
    requestAnimationFrame(callback: FrameRequestCallback) {
      frames.set(id, callback);
      return id++;
    },
    cancelAnimationFrame(key: number) { frames.delete(key); },
  });
  const steps: number[] = [];
  const stop = startFieldClock(compact, dt => steps.push(dt), {
    isVersionAtLeast: (version: string) => version === "8.0",
    onEvent: (name, handler) => events.set(name, handler),
    offEvent: (name, handler) => {
      assert.equal(events.get(name), handler);
      events.delete(name);
    },
  } as WebApp);
  function tick(now: number) {
    assert.equal(frames.size, 1);
    const [key, callback] = frames.entries().next().value;
    frames.delete(key);
    callback(now);
  }
  function hide(hidden: boolean) {
    document.hidden = hidden;
    document.dispatchEvent(new Event("visibilitychange"));
  }
  return { frames, events, steps, tick, hide, stop };
}

it("keeps the same motion speed at 30 and 60 fps across display refresh rates", () => {
  for (const hz of [60, 90, 120, 144]) {
    for (const compact of [true, false]) {
      const field = scene(compact);
      for (let n = 0; n <= hz * 3; n++) field.tick(Math.round(n * 1000 / hz));
      assert.equal(field.steps.length, compact ? 90 : 180);
      assert.equal(Math.round(field.steps.reduce((a, b) => a + b, 0) * 1000), 3000);
      field.stop();
      assert.equal(field.frames.size, 0);
    }
  }
});

it("stops for either hidden surface and discards the pause on return", () => {
  const field = scene(true, true);
  assert.equal(field.frames.size, 0);
  field.hide(false);
  field.tick(0);
  field.tick(33);
  field.events.get("deactivated")!();
  field.hide(true);
  field.hide(false);
  assert.equal(field.frames.size, 0);
  field.hide(true);
  field.events.get("activated")!();
  assert.equal(field.frames.size, 0);
  field.hide(false);
  field.events.get("activated")!();
  field.tick(10000);
  field.tick(10034);
  field.tick(11000);
  assert.deepEqual(field.steps, [.033, .034, .064]);
  field.stop();
  field.hide(false);
  assert.equal(field.frames.size, 0);
  assert.equal(field.events.size, 0);
});
