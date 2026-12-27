import assert from "node:assert/strict";
import { test } from "node:test";
import { startMiniAppSession } from "./client.ts";
import { joinGame, leaveGame } from "./gameRoster.ts";

test("leaving targets only the current player's registration and reports a closed game", async (t) => {
  startMiniAppSession();
  const requests: string[] = [];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    requests.push(options.method + " " + url);
    assert.equal(options.body, undefined);
    return requests.length === 1
      ? Response.json({ status: "declined" })
      : Response.json({ detail: "Запись закрыта" }, { status: 400 });
  });
  assert.equal((await leaveGame("selected")).status, "declined");
  await assert.rejects(leaveGame("closed"), { status: 400, message: "Запись закрыта" });
  assert.deepEqual(requests, ["POST /games/selected/leave", "POST /games/closed/leave"]);
});

test("map and cabinet join only the selected game and preserve server roster decisions", async (t) => {
  startMiniAppSession();
  const requests: string[] = [];
  const replies = [
    Response.json({ status: "reserve" }),
    Response.json({ status: "confirmed" }),
    Response.json({ detail: "Запись закрыта" }, { status: 400 }),
  ];
  t.mock.method(globalThis, "fetch", async (url: string, options: RequestInit) => {
    requests.push(options.method + " " + url);
    return replies.shift();
  });
  assert.equal((await joinGame("selected")).status, "reserve");
  assert.equal((await joinGame("private", "a+b")).status, "confirmed");
  await assert.rejects(joinGame("closed"), { status: 400, message: "Запись закрыта" });
  assert.deepEqual(requests, [
    "POST /games/selected/join",
    "POST /games/private/join?invite=a%2Bb",
    "POST /games/closed/join",
  ]);
});
