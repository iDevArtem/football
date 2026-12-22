import { it } from "node:test";
import assert from "node:assert/strict";
import { fetchWithLiveReader } from "./liveReader.ts";

const api = "https://api.example";
const reader = "https://read.example";
const path = "/games/0123456789abcdef01234567/live?after_version=45";

it("limits the second origin to authenticated scoreboard reads and preserves denials", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("", { status: 403 }));
  await fetchWithLiveReader(api, reader, path, {});
  await fetchWithLiveReader(api, reader, path, { method: "POST" });
  await fetchWithLiveReader(api, reader, "/finance", {});
  await fetchWithLiveReader(api, "http://read.example", path, {});
  assert.deepEqual(mock.mock.calls.map(c => c.arguments[0]), [reader + path, api + path, api + "/finance", api + path]);
});

it("resolves timeouts and a reader outage via primary without replaying a command", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () => new Response("ok"));
  mock.mock.mockImplementationOnce(async () => new Response("", { status: 409 }));
  assert.equal(await (await fetchWithLiveReader(api, reader, path, {})).text(), "ok");
  mock.mock.mockImplementationOnce(async () => { throw new TypeError("offline"); });
  assert.equal(await (await fetchWithLiveReader(api, reader, path, {})).text(), "ok");
  assert.deepEqual(mock.mock.calls.map(c => c.arguments[0]), [reader + path, api + path, reader + path, api + path]);
  await assert.rejects(fetchWithLiveReader(api, reader, path, { signal: AbortSignal.abort() }), { name: "AbortError" });
  assert.equal(mock.mock.callCount(), 4);
});
