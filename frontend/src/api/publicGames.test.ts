import { test } from "node:test";
import assert from "node:assert/strict";
import { startMiniAppSession } from "./client.ts";
import { loadPublicGames } from "./publicGames.ts";
import { sortGamesByStartAt } from "../components/home/homeUtils.ts";

// Keep the test session in memory, independent of browser storage.
startMiniAppSession();

test("Публичная лента догружает страницы по курсору и не дублирует перенесённый матч", async (t) => {
  const signal = new AbortController().signal;
  const pages = [
    { items: [{ id: "1" }, { id: "2" }], next: "pos|10:00+02:00" },
    { items: [{ id: "2", title: "Перенос" }, { id: "3" }], next: null },
  ];
  const paths: string[] = [];
  t.mock.method(globalThis, "fetch", async (path: string, options: RequestInit) => {
    assert.equal(options.signal, signal);
    paths.push(path);
    return Response.json(pages.shift());
  });
  const { games, hasMore } = await loadPublicGames(3, signal);
  assert.deepEqual(paths, ["/games/public?paged=true", "/games/public?paged=true&cursor=pos%7C10%3A00%2B02%3A00"]);
  assert.deepEqual(games.map((g) => g.id), ["1", "2", "3"]);
  assert.equal(games[1].title, "Перенос");
  assert.equal(hasMore, false);
});

test("Первая страница не загружает остальные матчи без запроса", async (t) => {
  const mock = t.mock.method(globalThis, "fetch", async () =>
    Response.json({ items: [{ id: "1" }], next: "next" }));
  const result = await loadPublicGames(1, new AbortController().signal);
  assert.equal(result.hasMore, true);
  assert.equal(mock.mock.callCount(), 1);
});

test("Сортировка после объединения с личными играми сохраняет приоритет текущих и ближайших", () => {
  const row = (id: string, status: string, hours: number) =>
    ({ id, status, start_at: new Date(1700000000000 + hours * 3600000).toISOString() });
  const games = [
    row("past", "payment_collection", -25), row("near", "registration_open", 2),
    row("today", "finished", -2), row("later", "full", 4), row("now", "game_started", -1),
  ];
  const sorted = sortGamesByStartAt(games, 1700000000000);
  assert.deepEqual(sorted.map((g) => g.id), ["now", "near", "later", "today", "past"]);
});
