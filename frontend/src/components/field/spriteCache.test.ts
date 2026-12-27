import assert from "node:assert/strict";
import { test } from "node:test";
import { cachedSprite } from "./spriteCache.ts";

const decode = (blob: Blob) => blob.text();

test("reuses only the current build's rendered kit and replaces a stale slot", async () => {
  const rows = new Map<string, Response>();
  const storage = {
    match: async (key: string) => rows.get(key)?.clone(),
    put: async (key: string, response: Response) => { rows.set(key, response); },
  };
  Object.assign(globalThis, { caches: { open: async () => storage } });
  let paints = 0;
  const render = async () => new Blob([String(++paints)]);
  const get = (version: string, key = "0-1-false") => cachedSprite(key, version, render, decode);
  assert.equal(await get("v1"), "1");
  assert.equal(await get("v1"), "1");
  assert.equal(await get("v1", "0-1-true"), "2");
  assert.equal(await get("v1", "1-1-false"), "3");
  assert.equal(await get("v2"), "4");
  assert.equal(await get("v2"), "4");
  assert.equal(await get(undefined), "5");
  assert.equal(rows.size, 3);
  assert.equal(await cachedSprite("0-1-false", "v2", render, async blob => {
    const result = await blob.text();
    if (result === "4") throw new Error("damaged sprite");
    return result;
  }), "6");
  assert.equal(await get("v2"), "6");
});

test("blocked, full or unresponsive storage cannot hold up player rendering", { timeout: 2000 }, async () => {
  const denied = async () => { throw new Error("storage disabled"); };
  for (const open of [
    denied,
    async () => ({ match: async () => undefined, put: denied }),
    async () => new Promise(() => {}),
  ]) {
    Object.assign(globalThis, { caches: { open } });
    assert.equal(await cachedSprite("0-0-false", "v1", async () => new Blob(["fresh"]), decode), "fresh");
  }
});
