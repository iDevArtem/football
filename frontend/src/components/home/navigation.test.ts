import { it } from "node:test";
import assert from "node:assert/strict";
import {
  destinations,
  workDestinations,
  destinationPath,
  destinationState,
  playersPath,
  listPath,
  personalGamesPath,
  primary,
  scenePath,
  sceneTitle,
  transitionScene,
  type Destination,
} from "./navigation.ts";

const city = "Одесса & Юг";
it("keeps the selected game and filters when opening old personal schedule links", () => {
  const link = new URL(personalGamesPath(new URLSearchParams("tab=my&match=42&q=park&city=Town&day=today&free=1")), "https://example.invalid");
  assert.equal(link.pathname, "/cabinet/games");
  assert.deepEqual(Object.fromEntries(link.searchParams), {
    match: "42", q: "park", city: "Town", day: "today", free: "1",
  });
  assert.equal(personalGamesPath(), "/cabinet/games");
  assert.equal(personalGamesPath(new URLSearchParams("kind=training")), "/cabinet/games?kind=training");
});
const scene = (route: string) => {
  const url = new URL(route, "https://example.invalid");
  return scenePath(url.pathname, url.search);
};

it("the dock orders the four primary destinations and deep links resolve", () => {
  assert.deepEqual(
    primary.map((id) => destinations[id][1]),
    ["Поле", "Список", "Карта", "Профиль"],
  );
  for (const id of Object.keys(destinations) as Destination[]) {
    const target = destinationPath(id, city);
    assert.equal(scene(target), destinations[id][0], id);
    assert.equal(sceneTitle(scene(target)), destinations[id][1]);
  }
  assert.equal(playersPath(city), "/cabinet/community?tab=players&city=" + encodeURIComponent(city));
  assert.equal(destinationPath("map", city), "/venues?map=1&city=" + encodeURIComponent(city));
  assert.equal(destinationPath("field", ""), "/");
});

it("opens the field list in the same city and keeps demo players local", () => {
  assert.equal(listPath(true, city), "/cabinet/community?city=" + encodeURIComponent(city));
  assert.equal(listPath(false, city), "/games?city=" + encodeURIComponent(city) + "&kind=all");
  assert.equal(listPath(false), "/games?kind=all");
  assert.equal(listPath(false, city, true), "/?mode=demo&list=1");
  assert.equal(listPath(true, city, true), listPath(false, city, true));
});

it("private pages keep the city out of the URL, the map remembers its entry point", () => {
  assert.equal(destinationPath("inbox", city), "/cabinet/notifications");
  assert.deepEqual(destinationState("inbox", city, false), { sceneCity: city });
  assert.equal(destinationState("games", city, false), null);
  assert.deepEqual(destinationState("map", city, false), { mapSteps: 1 });
});

it("layers, selected cards, filters and deep links do not restart scene transitions", () => {
  assert.equal(scene("/games/?tab=live&match=42&q=park"), "/games");
  assert.equal(scene("/venues?city=Town&layer=calls&map=1&pin=7"), "/venues?map=1");
  assert.equal(scene("/cabinet/notifications?tab=requests&unread=1"), "/cabinet/notifications");
  assert.equal(scene("/cabinet/games/42?invite=test"), "/cabinet/games/42");
  assert.equal(scene("/cabinet/community?tab=calls&following=true"), "/cabinet/community");
  assert.equal(scene("/training?tab=services&category=coaches&q=ball"), destinationPath("coaches"));
  assert.equal(scene("/cabinet/profile?tab=notifications"), destinationPath("account"));
});

it("keeps work pages distinct from the personal pages of the same account", () => {
  for (const [path, title] of Object.values(workDestinations)) {
    assert.equal(sceneTitle(scene(path)), title);
    assert.notEqual(scene(path), scene(path.split("?")[0]));
  }
  assert.equal(scene("/training?tab=studio"), workDestinations.orders[0]);
  assert.equal(scene("/training?order=42&work=1"), workDestinations.orders[0]);
  assert.equal(scene("/cabinet/profile?tab=coach"), workDestinations.desk[0]);
  assert.equal(scene("/cabinet/finance?tab=work&club=42"), "/cabinet/finance");
});

it("only moving between different boards animates the scene", () => {
  const key = (url: string) => transitionScene(scene(url));
  for (const url of ["/cabinet/games", "/cabinet/games/history", "/cabinet/live"]) assert.equal(key(url), key("/games"));
  assert.equal(key("/cabinet/community?tab=mine"), key("/cabinet/community"));
  assert.equal(key("/cabinet/community?tab=contacts"), key("/cabinet/community?tab=players"));
  assert.equal(key("/cabinet/profile?tab=awards"), key("/cabinet/profile?tab=rating"));
  assert.notEqual(key("/venues?map=1"), key("/venues"));
  assert.notEqual(key("/venues?list=manage"), key("/venues"));
  assert.equal(key("/games?kind=training"), key("/games"));
  assert.notEqual(key("/cabinet/community?tab=players"), key("/cabinet/community"));
  assert.notEqual(key("/cabinet/community?tab=new"), key("/cabinet/community"));
  assert.notEqual(key("/cabinet/profile"), key("/cabinet/profile?tab=location"));
  assert.notEqual(key("/games"), key("/games/new"));
});

it("demo navigation stays on the demo map and field and never sends a synthetic city to the catalog", () => {
  for (const id of ["field", "map"] as const) {
    const path = destinationPath(id, city, true);
    assert.equal(scene(path), path);
    assert.notEqual(scene(path), destinationPath(id));
  }
  assert.equal(destinationPath("games", city, true), "/games");
  assert.equal(destinationState("finance", city, true), null);
});
