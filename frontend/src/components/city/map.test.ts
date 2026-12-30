import assert from "node:assert/strict";
import { it } from "node:test";
import type { GameSummary } from "../../types/domain";
import type { Summary } from "../../types/venues";
import { demoCalls } from "../field/demo.ts";
import { demoCity, demoPin, demoLayout } from "./demo.ts";
import { cityData, filterMap, fit, markers, project, spotSchedule, tiles, type Spot } from "./map.ts";

const now = +new Date(2030, 3, 4, 9);
const city = "Кропивницкий";
const venue = {
  id: "park",
  venue: { name: "Парк", city, address: "У реки", lat: 48.54, lng: 32.23, published: true },
  spaces: {
    a: { name: "Большое", published: true, sports: ["football"] },
    b: { name: "Малое", published: false, sports: ["football"] },
  },
} as unknown as Summary;
const game = {
  id: "g",
  city,
  is_public: true,
  title: "Кубок",
  price: 100,
  start_at: new Date(now + 3600000).toISOString(),
  status: "registration_open",
  confirmed_count: 6,
  max_players: 10,
  players_per_team: 5,
  location: { title: "Парк · Большое", latitude: 48.54, longitude: 32.23 },
} as GameSummary;
const call = { ...demoCalls()[1], searching: true, direct: false, game_id: undefined, intent: "play", places: 1, left: 1, expires: now + 120000, pitch: { venue: "park", space: "a" } };

it("shows the full registration count and the next step for a three-team game", () => {
  const match = { ...game, teams_count: 3, confirmed_count: 1, max_players: 15 };
  const preview = (changes: Partial<GameSummary>, uid?: string) =>
    cityData(city, [venue], [{ ...match, ...changes }], [], now, uid).spots[0].activities[0];
  const guest = preview({});
  assert.deepEqual([guest.format, guest.count, guest.capacity], ["3 команды по 5", 1, 15]);
  assert.deepEqual(guest.entry, { note: "Свободно 14", action: "Войти для записи" });
  assert.deepEqual(preview({}, "u").entry, {
    note: "Свободно 14", action: "Записаться на игру", join: true,
  });
  assert.deepEqual(preview({ can_manage: true }, "u").entry, {
    note: "Свободно 14", action: "Открыть игру",
  });
  assert.deepEqual(preview({ confirmed_count: 15 }, "u").entry, {
    note: "Набор в резерв", action: "Встать в резерв", join: true,
  });
  assert.deepEqual(preview({ status: "registration_closed" }, "u").entry, {
    note: "Запись закрыта", action: "Открыть игру",
  });
  assert.equal(preview({ status: "game_started" }, "u").entry.action, "Открыть игру");
  assert.equal(preview({ status: "game_started", live_active: true }, "u").entry.action, "Открыть матч");
});

it("offers cancellation only for my active registration while the game accepts changes", () => {
  const entry = (status: GameSummary["status"], player: Record<string, unknown>, uid?: string) => {
    const participants = [
      { type: "player", user_id: "u", status: "confirmed", ...player },
    ] as GameSummary["participants"];
    const match = { ...game, status, participants };
    return cityData(city, [venue], [match], [], now, uid).spots[0].activities[0].entry;
  };
  assert.deepEqual(entry("registration_open", {}, "u"), {
    note: "Вы в игре", action: "Открыть игру", leave: "confirmed",
  });
  assert.deepEqual(entry("full", { status: "reserve" }, "u"), {
    note: "Вы в резерве", action: "Открыть игру", leave: "reserve",
  });
  assert.equal(entry("friends_allowed", { status: "reserve", queue_number: null }, "u").leave, "reserve");
  assert.equal(entry("registration_closed", {}, "u").leave, undefined);
  assert.equal(entry("game_started", {}, "u").leave, undefined);
  assert.equal(entry("registration_open", {}, "another").leave, undefined);
  assert.equal(entry("registration_open", {}, undefined).leave, undefined);
  assert.equal(entry("registration_open", { type: "friend" }, "u").leave, undefined);
  assert.equal(entry("registration_open", { is_masked: true }, "u").leave, undefined);
  assert.equal(entry("registration_open", { status: "declined" }, "u").join, true);
});

it("keeps registration on the selected pitch and time, including shared links", () => {
  const multi = { ...venue, spaces: { ...venue.spaces, b: { ...venue.spaces.b, published: true } } };
  const next = { ...game, id: "later", start_at: new Date(now + 7200000).toISOString() };
  const other = { ...game, id: "other", location: { ...game.location, title: "Парк · Малое" } };
  const [spot] = cityData(city, [multi], [next, game, other], [], now, "u").spots;
  assert.equal(spotSchedule(spot, "a").activity?.id, game.id);
  assert.equal(spotSchedule(spot, "a", next.id).activity?.id, next.id);
  assert.equal(spotSchedule(spot, null, other.id).sid, "b");
  assert.equal(spotSchedule(spot, "b").activity?.id, other.id);
  assert.equal(spotSchedule(spot, "a", other.id).activity, undefined);
  assert.equal(spotSchedule(spot, "a", "removed").activity, undefined);
});

it("shows only the selected game's viewer-specific roster, including masked players and reserves", () => {
  const participants = [
    { id: "hidden", type: "player", status: "confirmed", display_name: "Игрок 1", is_masked: true, user_id: null },
    { id: "waiting", type: "player", status: "reserve", display_name: "Иван", is_masked: false, user_id: "u" },
  ] as GameSummary["participants"];
  const later = {
    ...game, id: "later", start_at: new Date(now + 7200000).toISOString(),
    participants, confirmed_count: 1, reserve_count: 1,
  };
  const [spot] = cityData(city, [venue], [{ ...game, participants: [] }, later], [call], now, "u").spots;
  assert.deepEqual(spotSchedule(spot, "a", later.id).activity?.game?.participants, participants);
  assert.deepEqual(spotSchedule(spot, "a", game.id).activity?.game?.participants, []);
  assert.equal(spotSchedule(spot, "a", call.id).activity?.game, undefined);
});

it("puts football first at a shared pitch and keeps training accessible by its link", () => {
  const training = { ...game, id: "t", kind: "training" as const, start_at: new Date(now + 60000).toISOString() };
  const data = cityData(city, [venue], [training, game], [], now);
  assert.equal(spotSchedule(data.spots[0]).activity?.id, game.id);
  assert.equal(spotSchedule(data.spots[0], null, training.id).activity?.id, training.id);
  assert.deepEqual(filterMap(data, "games").spots[0].activities.map(a => a.id), [game.id]);
  assert.equal(filterMap(data, "all").spots[0].activities.length, 2);
});

it("joins exact catalog coordinates and explicitly chosen pitches, keeping the layers independent", () => {
  const data = cityData(" " + city.toUpperCase() + " ", [venue], [game], [call], now);
  assert.equal(data.spots.length, 1);
  assert.deepEqual(Object.keys(data.spots[0].venue.spaces), ["a"]);
  assert.deepEqual(
    filterMap(data, "games").spots[0].activities.map((a) => a.space),
    ["a"],
  );
  assert.deepEqual(
    filterMap(data, "players").spots[0].activities.map((a) => a.id),
    [call.id],
  );
  assert.equal(filterMap(data, "fields").spots[0].activities.length, 0);
  assert.equal(data.spots[0].activities.length, 2);
  assert.deepEqual(filterMap(data, "players").spots[0].activities[0].entry, {
    note: "Ищу игру", action: "Открыть игрока",
  });
});
it("keeps a single game across paged field and public results, prioritising games over player statuses", () => {
  const recruitment = { ...call, id: game.id, game_id: game.id, direct: true, searching: false,
    game_title: game.title, places: 10, left: 5, pitch: undefined };
  const first = cityData(city, [venue], [], [recruitment, recruitment], now);
  assert.deepEqual(first.unplaced.map(a => [a.id, a.entry.action]), [[game.id, "Открыть игру"]]);
  const loaded = cityData(city, [venue], [game], [recruitment, { ...call, start: now + 1 }], now);
  assert.deepEqual(loaded.unplaced, []);
  assert.deepEqual(loaded.spots[0].activities.map(a => a.kind), ["game", "player"]);
  assert.equal(loaded.spots[0].activities[0].count, game.confirmed_count);
  assert.equal(loaded.spots[0].activities[1].entry.join, undefined);
});

it("keeps missing, hidden and ambiguous positions out of the venue schedule", () => {
  const closed = { ...venue, id: "closed", venue: { ...venue.venue, published: false } };
  const data = cityData(
    city,
    [venue, closed],
    [{ ...game, location: { title: "Парк · Большое" } }],
    [
      { ...call, id: "area", pitch: undefined, area: "Парк" },
      { ...call, pitch: { venue: "park", space: "b" } },
    ],
    now,
  );
  assert.equal(data.spots.length, 1);
  assert.equal(data.spots[0].activities.length, 0);
  assert.equal(data.unplaced.length, 3);
  assert.equal(filterMap(data, "games").unplaced.length, 1);
  const together = cityData(city, [venue, { ...venue, id: "second" }], [game], [], now);
  assert.equal(together.spots.length, 3);
  assert.ok(!together.spots[2].venue);
});
it("ignores private, past, closed or out-of-city activities and prioritizes live play", () => {
  const data = cityData(
    city,
    [venue],
    [
      game,
      { ...game, id: "live", live_active: true, status: "game_started", start_at: new Date(now - 1).toISOString() },
      { ...game, id: "old", start_at: new Date(now - 1).toISOString() },
      { ...game, status: "finished" },
      { ...game, is_public: false },
      { ...game, city: "Киев" },
    ],
    [
      { ...call, expires: now },
      { ...call, state: "filled" },
      { ...call, city: "Киев" },
    ],
    now,
  );
  assert.deepEqual(
    data.spots[0].activities.map((a) => a.id),
    ["live", "g"],
  );
});
it("merges recruitment into public games and keeps club games without coordinates separate", () => {
  const data = cityData(
    city,
    [],
    [game],
    [
      { ...call, searching: false, direct: true, pitch: undefined, game_id: game.id },
      { ...call, searching: false, direct: true, pitch: undefined, game_id: "private" },
    ],
    now,
  );
  assert.equal(data.spots.length, 1);
  assert.deepEqual(data.spots[0].activities.map(a => a.id), [game.id]);
  assert.deepEqual(data.unplaced.map(a => [a.kind, a.id, a.entry.action]), [["game", "private", "Открыть игру"]]);
  assert.deepEqual(filterMap(data, "players"), { spots: [], unplaced: [] });
  assert.equal(filterMap(data, "fields").spots.length, 0);
});
it("fits points, groups nearby markers and bounds the tile grid to the viewport", () => {
  const points = [
    [48.46, 32.22],
    [48.46, 32.22],
    [48.55, 32.31],
  ].map(([lat, lng], i) => ({ id: String(i), point: project(lat, lng) }) as Spot);
  assert.deepEqual(project(0, 0), { x: 0.5, y: 0.5 });
  for (const [width, height] of [
    [320, 568],
    [844, 390],
    [1600, 900],
  ]) {
    const size = { width, height },
      view = fit(points, size),
      pins = markers(points, view, size);
    assert.equal(pins.length, 2);
    assert.equal(pins[0].spots.length, 2);
    assert.ok(pins.every((p) => p.x >= 60 && p.x <= width - 60 && p.y >= 105 && p.y <= height - 70));
    const grid = tiles(view, size);
    assert.ok(grid.length <= (Math.ceil(width / 256) + 1) * (Math.ceil(height / 256) + 1));
    assert.ok(grid.some((t) => t.x <= 0 && t.y <= 0));
    assert.ok(grid.some((t) => t.x + 256 >= width && t.y + 256 >= height));
  }
  for (const row of tiles({ ...project(90, -180), zoom: 1 }, { width: 900, height: 400 }))
    assert.match(row.id, /^1\/[01]\/[01]$/);
});
it("keeps the demo registration separate from the real roster and its local calls", () => {
  const rows = demoCalls(),
    first = demoCity(rows, [], now),
    again = demoCity(rows, ["park-game"], now);
  assert.equal(first.spots[0].activities[0].count, 8);
  assert.equal(first.spots[0].activities[0].game, undefined);
  assert.equal(again.spots[0].activities[0].count, 9);
  assert.equal(first.spots[0].activities[0].entry.action, "Записаться");
  assert.deepEqual(again.spots[0].activities[0].entry, {
    note: "Свободно 1", action: "Отменить запись",
  });
  assert.equal(filterMap(first, "fields").spots.length, 6);
  assert.equal(filterMap(first, "players").spots.length, 1);
  assert.equal(filterMap(first, "games").spots.length, 4);
});

it("shows a recruiting game once on the right pitch, with the actual game terms", () => {
  const multi = { ...venue, spaces: { ...venue.spaces, b: { ...venue.spaces.b, published: true } } };
  const data = cityData(
    city,
    [multi],
    [{ ...game, teams_count: 3 }],
    [{ ...call, searching: false, direct: true, pitch: undefined, game_id: game.id }],
    now,
  );
  assert.deepEqual(
    data.spots[0].activities.map((a) => a.space),
    ["a"],
  );
  const match = filterMap(data, "games").spots[0].activities[0];
  assert.equal(match.format, "3 команды по 5");
  assert.equal(match.cost, "100 ₴ с игрока");
});
it("keeps the six demo markers distinct on portrait, tablet and landscape art", () => {
  const { spots } = demoCity(demoCalls(), [], now);
  for (const [width, height, art] of [
    [320, 568, "tall"],
    [1024, 768, "square"],
    [568, 320, "wide"],
  ] as const) {
    const size = { width, height };
    assert.equal(demoLayout(size), art);
    const pins = spots.map((s) => demoPin(s, size));
    for (const [i, p] of pins.entries()) {
      assert.ok(p.x >= 53 && p.x <= width - 53 && p.y >= 107 && p.y <= height - 76);
      assert.ok(pins.slice(i + 1).every((q) => Math.abs(p.x - q.x) >= 94 || Math.abs(p.y - q.y) >= 51));
    }
  }
});

it("does not copy a game to every pitch when only the address of the complex is known", () => {
  const multi = { ...venue, spaces: { ...venue.spaces, b: { ...venue.spaces.b, published: true } } };
  const match = { ...game, location: { ...game.location, title: "Парк" } };
  const data = cityData(city, [multi], [match], [], now);
  assert.equal(data.spots.length, 2);
  assert.deepEqual(data.spots[0].activities, []);
  assert.equal(data.spots[1].activities[0].id, game.id);
  assert.equal(filterMap(data, "fields").spots.length, 1);
});

it("keeps the same game and venue when a call starts or stops", () => {
  const row = { ...call, id: game.id, game_id: game.id, direct: true, searching: false, recruiting: true };
  for (const recruiting of [true, false]) {
    const data = cityData(city, [venue], [{ ...game, recruiting }], [{ ...row, recruiting }], now);
    const events = data.spots.flatMap(spot => spot.activities);
    assert.deepEqual(events.map(event => [event.id, event.recruiting]), [[game.id, recruiting]]);
    assert.equal(data.unplaced.length, 0);
  }
  const full = cityData(city, [], [], [{ ...row, recruiting: false, state: "filled", left: 0 }], now);
  assert.equal(full.unplaced[0].id, game.id);
  assert.equal(full.unplaced[0].recruiting, false);
  const live = cityData(city, [], [], [{ ...row, recruiting: false, expires: now - 1,
    game_status: "game_started", live_active: true }], now);
  assert.equal(live.unplaced[0].live, true);
  assert.equal(live.unplaced[0].entry.note, "LIVE");
});
