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

test("unreadable HTTP failures use localized text while application details and status survive", async (t) => {
  startMiniAppSession();
  const replies = [
    new Response("Bad gateway", { status: 502 }),
    Response.json({ detail: "Матч уже начался" }, { status: 409 }),
    Response.json({ detail: [{ msg: "Value error, Укажите дату" }] }, { status: 422 }),
  ];
  t.mock.method(globalThis, "fetch", async () => replies.shift());
  await assert.rejects(apiRequest("/games"), { status: 502, message: /Сервис временно недоступен/ });
  await assert.rejects(apiRequest("/games"), { status: 409, message: "Матч уже начался" });
  await assert.rejects(apiRequest("/games"), { status: 422, message: "Укажите дату" });
});

test("private match denial has a clear explanation and keeps the access status", async (t) => {
  startMiniAppSession();
  t.mock.method(globalThis, "fetch", async () =>
    Response.json({ detail: "Access denied to private game" }, { status: 403 }),
  );
  await assert.rejects(apiRequest("/games/123"), {
    status: 403,
    message: "Эта игра доступна только по приглашению.",
  });
});

test("failed connections have a readable message and cancellations stay silent", async (t) => {
  startMiniAppSession();
  const abort = new DOMException("Cancelled", "AbortError");
  const failures = [new TypeError("Failed to fetch"), abort];
  t.mock.method(globalThis, "fetch", async () => { throw failures.shift(); });
  await assert.rejects(apiRequest("/games"), { name: "TypeError", message: /Проверьте подключение/ });
  await assert.rejects(apiRequest("/games"), (error) => error === abort);
});
