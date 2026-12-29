import assert from "node:assert/strict";
import { it } from "node:test";
import type { Summary } from "../../types/venues";
import {
  availableMinutes,
  calendarDay,
  cityLink,
  fieldsFor,
  venueLink,
  venueWork,
  venueList,
  venueView,
  venuePhotos,
} from "./catalog.ts";

const city = "Кропивницкий";
const site = {
  id: "park",
  venue: { city, name: "Парк", address: "Садовая, 8", published: true, photos: ["/common", "/site"] },
  spaces: {
    grass: {
      name: "Поле №1",
      surface: "Газон",
      rate: 95000,
      lights: false,
      capacity: 16,
      published: true,
      photos: ["/main", "/common"],
    },
    hall: { name: "Манеж", surface: "Паркет", rate: 75050, lights: true, capacity: 10, published: true },
    closed: { name: "Ремонт", surface: "Газон", rate: 100, lights: true, capacity: 18, published: false },
  },
  personal: 0,
  manage: false,
} as unknown as Summary;

function filtered(params: string, item = site, stars: string[] = []) {
  return venueList([item], new URLSearchParams(params), " кропивницкий ", stars);
}

it("applies combined filters to one playable pitch and quotes only matching base rates", () => {
  assert.deepEqual(
    filtered("q=САДОВАЯ")[0].fields.map(([id]) => id),
    ["hall", "grass"],
  );
  assert.equal(filtered("players=11&lights=1").length, 0);
  assert.equal(filtered("q=газон&rate=800").length, 0);
  assert.equal(filtered("q=манеж&rate=750.49").length, 0);
  assert.equal(filtered("q=ПАРКЕТ&rate=750.50&lights=1&players=10")[0].fields[0][0], "hall");
  assert.equal(venueList([site], new URLSearchParams(), "Киев", []).length, 0);
});

it("keeps private history accessible without allowing new public rentals or map pins", () => {
  const archive = { ...site, venue: { ...site.venue, published: false }, personal: 1 };
  assert.equal(filtered("list=mine").length, 0);
  assert.deepEqual(filtered("list=mine", archive)[0].fields, []);
  assert.equal(filtered("list=mine&players=2", archive).length, 0);
  assert.equal(filtered("list=mine", { ...archive, manage: true })[0].fields.length, 3);
  assert.equal(cityLink(city, archive, "hall"), cityLink(city));
  assert.equal(cityLink(city, site, "closed"), cityLink(city));
  assert.equal(filtered("list=stars").length, 0);
  assert.equal(filtered("list=stars", site, ["park"]).length, 1);
});

it("retains a selected pitch in both directions and restricts a move without transactions", () => {
  const url = new URL(cityLink(city, site, "hall"), "https://example.test");
  assert.equal(url.searchParams.get("pin"), site.id);
  assert.equal(url.searchParams.get("city"), city);
  assert.equal(venueLink(site.id, url.searchParams.get("space")!), "/venues/park?space=hall");
  assert.equal(venueLink(site.id, undefined, true), "/venues/park?tab=bookings");
  assert.deepEqual(
    fieldsFor(site, "grass").map(([id]) => id),
    ["grass"],
  );
  assert.deepEqual(fieldsFor(site, "missing"), []);
  assert.deepEqual(fieldsFor(site, "closed"), []);
  assert.deepEqual(venuePhotos(site, site.spaces.grass), ["/main", "/common", "/site"]);
});

it("accepts valid venue-local days and ignores invalid or stale links", () => {
  const today = "2026-12-26";
  for (const d of [null, "2026-12-25", "2027-02-29", "2026-99-99", "2101-01-01", "2027-01-01&test=1"])
    assert.equal(calendarDay(d, today), today);
  assert.equal(calendarDay("2028-02-29", today), "2028-02-29");
});

it("subtracts the outgoing buffer before a booking, not after closing time", () => {
  const period = { start: 60000, end: 46 * 60000 };
  assert.equal(availableMinutes(period, "busy", 15), 30);
  assert.equal(availableMinutes(period, "busy", 60), 0);
  assert.equal(availableMinutes(period, "closed", 15), 45);
  assert.equal(availableMinutes(period, undefined, 15), 45);
});

it("keeps rental filters between map and list without carrying an old selection", () => {
  const params = new URLSearchParams("list=stars&q=park&lights=1&players=5&rate=400&pick=old");
  const map = new URL(venueView(params, city, true), "https://example.invalid");
  assert.equal(map.searchParams.get("layer"), "fields");
  assert.equal(map.searchParams.get("map"), "1");
  const list = new URL(venueView(map.searchParams, city, false), map);
  assert.deepEqual(Object.fromEntries(list.searchParams), {
    city, list:"stars", q:"park", lights:"1", players:"5", rate:"400",
  });
});

it("keeps manager destinations separate from a customer's own list", () => {
  assert.ok(venueWork(new URLSearchParams("tab=clients")));
  assert.ok(venueWork(new URLSearchParams("tab=bookings&booking=old")));
  assert.ok(!venueWork(new URLSearchParams("tab=bookings&player=1")));
  const managed = { ...site, manage: true };
  assert.equal(filtered("list=mine", managed).length, 0);
  assert.equal(filtered("list=manage", managed).length, 1);
  assert.equal(filtered("list=manage", { ...site, personal: 1 }).length, 0);
  assert.equal(venueLink(site.id, undefined, true, false), "/venues/park?tab=bookings&player=1");
  assert.equal(venueLink(site.id, "hall", false, true), "/venues/park?space=hall&work=1");
});
