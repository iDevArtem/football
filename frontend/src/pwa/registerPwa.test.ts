import { apiRequest, hasPendingWrites, startMiniAppSession, uploadMedia } from "../api/client.ts";
import assert from "node:assert/strict";
import { test } from "node:test";
import { setImmediate } from "node:timers/promises";
import { protectedScreen, registerPwa } from "./registerPwa.ts";

test("protects button-driven workflows even between steps without inputs", () => {
  const blocked = (path: string) => protectedScreen(new URL(path, "https://football.test"));
  for (const path of [
    "/games/new", "/cabinet/profile/edit", "/cabinet/profile/votes?meeting=1", "/cabinet/profile?tab=coach",
    "/cabinet/community?tab=new", "/cabinet/community?tab=settings", "/?mode=demo", "/cabinet/live/1",
    "/cabinet/games/123", "/cabinet/clubs/club", "/login", "/reset-password", "/invite/token",
  ]) assert.equal(blocked(path), true, path);
  for (const path of ["/", "/games", "/cabinet/games/history", "/cabinet/profile?tab=account", "/clubs"]) {
    assert.equal(blocked(path), false, path);
  }
});

function browser(worker: boolean) {
  let reloads = 0, checks = 0, updates = 0;
  let blocked = false;
  let timer: () => Promise<void>;
  const version = "abc123abc123";
  let reply = () => Response.json({ version });
  const stored = new Map<string, string>();
  const document = Object.assign(new EventTarget(), {
    hidden: false,
    getElementById: () => ({ childElementCount: 0 }),
    querySelector: (selector: string) => selector.startsWith("meta") ? { content: version } : blocked ? {} : null,
    querySelectorAll: () => [],
  });
  const window = Object.assign(new EventTarget(), {
    setTimeout(fn: () => Promise<void>, delay: number) {
      assert.equal(delay, 60_000);
      timer = fn;
      return 1;
    },
    clearTimeout() {},
  });
  Object.assign(globalThis, {
    document, window,
    location: { pathname: "/", search: "", reload() { reloads++; } },
    sessionStorage: {
      getItem: key => stored.get(key),
      setItem: (key, value) => stored.set(key, value),
    },
    fetch: async (url: string, options: RequestInit) => {
      checks++;
      assert.equal(url, "/version.json");
      assert.equal(options.cache, "no-store");
      return reply();
    },
  });
  Object.defineProperty(globalThis, "navigator", {
    configurable: true,
    value: {
      onLine: true,
      ...(worker && { serviceWorker: {
        async register(url: string, options: RegistrationOptions) {
          assert.equal(url, "/sw.js");
          assert.deepEqual(options, { scope: "/", updateViaCache: "none" });
          return { async update() { updates++; } };
        },
      }}),
    },
  });
  registerPwa();
  return {
    document, stored,
    poll: () => timer(),
    respond: (next: typeof reply) => { reply = next; },
    block: (value: boolean) => { blocked = value; },
    stats: () => [checks, updates, reloads],
  };
}

test("checks fresh versions on resume and defers the reload until editing ends", async () => {
  const page = browser(true);
  await setImmediate();
  assert.deepEqual(page.stats(), [1, 0, 0]);
  page.respond(() => Response.json({ version: "123456789abc" }));
  page.document.hidden = true;
  page.document.dispatchEvent(new Event("visibilitychange"));
  window.dispatchEvent(new Event("focus"));
  assert.deepEqual(page.stats(), [1, 0, 0]);
  page.block(true);
  page.document.hidden = false;
  page.document.dispatchEvent(new Event("visibilitychange"));
  await setImmediate();
  assert.deepEqual(page.stats(), [2, 1, 0]);
  page.block(false);
  await page.poll();
  await page.poll();
  assert.deepEqual(page.stats(), [4, 3, 1]);
});

test("WebViews without workers tolerate outages, malformed responses and a rolling release", async () => {
  const page = browser(false);
  await setImmediate();
  page.respond(() => { throw new TypeError("offline"); });
  await page.poll();
  page.respond(() => new Response("<html>"));
  await page.poll();
  page.respond(() => Response.json({ version: "wrong" }));
  await page.poll();
  page.respond(() => Response.json({ version: "123456789abc" }));
  page.stored.set("football:last-update", String(Date.now()));
  await page.poll();
  assert.deepEqual(page.stats(), [5, 0, 0]);
  page.stored.clear();
  window.dispatchEvent(new Event("online"));
  await setImmediate();
  assert.deepEqual(page.stats(), [6, 0, 1]);
});

test("a missing lazy route only recovers automatically when a different release is available", async () => {
  const page = browser(false);
  await setImmediate();
  location.pathname = "/games/new";
  window.dispatchEvent(new Event("vite:preloadError"));
  await setImmediate();
  assert.deepEqual(page.stats(), [2, 0, 0]);
  page.respond(() => Response.json({ version: "123456789abc" }));
  window.dispatchEvent(new Event("vite:preloadError"));
  await setImmediate();
  assert.deepEqual(page.stats(), [3, 0, 1]);
});

test("updates wait for concurrent writes and media uploads, including failed requests", async (t) => {
  startMiniAppSession();
  const pending = [Promise.withResolvers<Response>(), Promise.withResolvers<Response>()];
  let index = 0;
  t.mock.method(globalThis, "fetch", () => pending[index++].promise);
  const save = apiRequest("/profile", { method: "PATCH" });
  const upload = uploadMedia(new Blob(), "avatar");
  assert.equal(hasPendingWrites(), true);
  pending[0].resolve(Response.json({}));
  await save;
  assert.equal(hasPendingWrites(), true);
  pending[1].reject(new TypeError("offline"));
  await assert.rejects(upload, TypeError);
  assert.equal(hasPendingWrites(), false);
});
