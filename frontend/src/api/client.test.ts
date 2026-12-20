import assert from "node:assert/strict";
import { test } from "node:test";
import {
  apiRequest,
  clearToken,
  getToken,
  setToken,
  startMiniAppSession,
} from "./client.ts";

test("Mini App launches isolate Telegram sessions from each other and the browser", async (t) => {
  const original = Object.getOwnPropertyDescriptor(globalThis, "localStorage");
  const storage = new Map([["football_jwt", "browser"]]);
  Object.defineProperty(globalThis, "localStorage", {
    configurable: true,
    value: {
      getItem: (key: string) => storage.get(key) ?? null,
      setItem: (key: string, value: string) => storage.set(key, value),
      removeItem: (key: string) => storage.delete(key),
    },
  });
  t.after(() => {
    if (original) Object.defineProperty(globalThis, "localStorage", original);
    else Reflect.deleteProperty(globalThis, "localStorage");
  });

  assert.equal(getToken(), "browser");
  startMiniAppSession();
  assert.equal(getToken(), null);
  setToken("first");
  assert.equal(getToken(), "first");
  startMiniAppSession();
  assert.equal(getToken(), null);
  setToken("second");
  clearToken();
  assert.equal(getToken(), null);
  assert.equal(storage.get("football_jwt"), "browser");
});

test("only a 401 for the current bearer expires the Mini App session", async (t) => {
  startMiniAppSession();
  setToken("first");
  const sent: (string | null)[] = [];
  t.mock.method(globalThis, "fetch", async (_url: string, options: RequestInit) => {
    sent.push(new Headers(options.headers).get("Authorization"));
    return Response.json({ detail: "Unauthorized" }, { status: 401 });
  });
  await assert.rejects(apiRequest("/auth/tma", { method: "POST" }), { status: 401 });
  assert.equal(getToken(), "first");
  const pending = apiRequest("/auth/me");
  setToken("second");
  await assert.rejects(pending, { status: 401 });
  assert.equal(getToken(), "second");
  await assert.rejects(apiRequest("/auth/me"), { status: 401 });
  assert.equal(getToken(), null);
  assert.deepEqual(sent, [null, "Bearer first", "Bearer second"]);
});
