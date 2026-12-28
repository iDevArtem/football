import { it } from "node:test";
import assert from "node:assert/strict";
import { staleDelay, watchGameData } from "./gameRefresh.ts";
import { isPlaying, paymentReview } from "./payment.ts";

it("warns after two missed polls with a grace period for rapid feeds", () => {
  assert.equal(staleDelay(3000), 30000);
  assert.equal(staleDelay(20000), 40000);
  assert.equal(staleDelay(60000), 120000);
});

function setup() {
  const timers = new Map<number, () => Promise<void>>();
  let timerId = 0;
  const document = Object.assign(new EventTarget(), { hidden: false });
  const window = Object.assign(new EventTarget(), {
    setTimeout(fn: () => Promise<void>, delay: number) {
      assert.equal(delay, 5000);
      timers.set(++timerId, fn);
      return timerId;
    },
    clearTimeout(id: number) { timers.delete(id); },
  });
  Object.assign(globalThis, { window, document });
  const events = new Map<string, () => void>();
  const tg = {
    isVersionAtLeast: (version: string) => version === "8.0",
    onEvent: (name, cb) => events.set(name, cb),
    offEvent: (name, cb) => {
      assert.equal(events.get(name), cb);
      events.delete(name);
    },
  };
  const requests = [];
  const results: number[] = [];
  const errors: unknown[] = [];
  const watcher = watchGameData<number>(
    (signal) => new Promise((resolve, reject) => requests.push({ resolve, reject, signal })),
    (data) => results.push(data),
    (error) => errors.push(error),
    5000,
    tg,
  );
  return { document, window, events, requests, timers, results, errors, ...watcher };
}

it("serializes polls, retries transient failures and ignores superseded responses", async () => {
  const feed = setup();
  assert.equal(feed.requests.length, 1);
  assert.equal(feed.timers.size, 0);
  const latest = feed.refresh();
  assert.equal(feed.requests[0].signal.aborted, true);
  feed.requests[1].resolve(2);
  await latest;
  feed.requests[0].resolve(1);
  await Promise.resolve();
  assert.deepEqual(feed.results, [2]);
  assert.equal(feed.timers.size, 1);
  const poll = feed.timers.values().next().value();
  assert.equal(feed.timers.size, 0);
  feed.requests[2].reject("offline");
  await poll;
  assert.deepEqual(feed.errors, ["offline"]);
  assert.equal(feed.timers.size, 1);
  feed.dispose();
  assert.equal(feed.timers.size, 0);
});

it("pauses hidden pages, offline browsers and minimized Mini Apps until resumed", async () => {
  const feed = setup();
  feed.document.hidden = true;
  feed.document.dispatchEvent(new Event("visibilitychange"));
  assert.equal(feed.requests[0].signal.aborted, true);
  feed.events.get("deactivated")();
  feed.document.hidden = false;
  feed.document.dispatchEvent(new Event("visibilitychange"));
  feed.window.dispatchEvent(new Event("focus"));
  assert.equal(feed.requests.length, 1);
  feed.events.get("activated")();
  feed.window.dispatchEvent(new Event("pageshow"));
  assert.equal(feed.requests.length, 2);
  feed.window.dispatchEvent(new Event("offline"));
  assert.equal(feed.requests[1].signal.aborted, true);
  feed.window.dispatchEvent(new Event("online"));
  assert.equal(feed.requests.length, 3);
  feed.requests[2].resolve(3);
  await Promise.resolve();
  assert.deepEqual(feed.results, [3]);
  feed.window.dispatchEvent(new Event("focus"));
  assert.equal(feed.requests.length, 4);
  feed.dispose();
  assert.equal(feed.events.size, 0);
  feed.window.dispatchEvent(new Event("focus"));
  assert.equal(feed.requests.length, 4);
  assert.equal(feed.requests[3].signal.aborted, true);
  feed.requests[3].resolve(4);
  await Promise.resolve();
  assert.deepEqual(feed.results, [3]);
});

it("includes only playing reserves in collection and archive totals", () => {
  for (const payment_status of ["pending", "paid", "unpaid", "not_played"]) {
    assert.equal(isPlaying({ status: "reserve", payment_status }),
      payment_status === "paid" || payment_status === "pending");
    assert.equal(isPlaying({ status: "confirmed", payment_status }), payment_status !== "not_played");
  }
});

it("reviews active players and distinguishes premarked absences from reserves", () => {
  assert.deepEqual(paymentReview([
    { id: "a", status: "confirmed", payment_status: "not_played" },
    { id: "b", status: "reserve" },
    { id: "c", status: "declined" },
    { id: "d", status: "removed", payment_status: "not_played" },
  ]), { expected_roster: { a: "confirmed", b: "reserve" }, expected_not_played_ids: ["a"] });
});
