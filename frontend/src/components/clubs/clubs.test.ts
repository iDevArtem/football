import assert from "node:assert/strict";
import { it } from "node:test";
import type { ClubSummary } from "../../types/domain";
import type { Lesson } from "../../types/training";
import {
  canEditMember,
  clubAccess,
  clubLessons,
  clubPage,
  clubPath,
  entryAction,
  memberships,
  workspacePath,
  workspaceTab,
} from "./clubs.ts";

const club: ClubSummary = {
  id: "club1",
  slug: "first-team",
  name: "Сокол",
  description: "Футбол в парке",
  city: "Киев",
  visibility: "public",
  is_active: true,
  my_roles: [],
  my_status: null,
};

it("Разделяет доступ владельца, менеджера и обычного участника клуба", () => {
  const active = { ...club, my_status: "active" } as const;
  assert.deepEqual(clubAccess(active, false), { available: true, manage: false, owner: false });
  assert.deepEqual(clubAccess({ ...active, my_roles: ["manager"] }, false),
    { available: true, manage: true, owner: false });
  assert.ok(clubAccess({ ...active, my_roles: ["owner"] }, false).owner);
  assert.equal(clubAccess({ ...club, my_status: "banned", my_roles: ["owner"] }, false).manage, false);
  assert.ok(clubAccess(club, true).owner);
  assert.equal(clubAccess({ ...club, is_active: false }, true).available, false);
  assert.equal(canEditMember(false, false, ["player"]), false);
  assert.equal(canEditMember(false, true, ["coach", "player"]), true);
  assert.equal(canEditMember(false, true, ["manager"]), false);
  assert.equal(canEditMember(false, true, ["player", "owner"]), false);
  assert.equal(canEditMember(true, true, ["owner"]), true);
});
const active: ClubSummary = { ...club, my_status: "active", visibility: "private", my_roles: ["player"] };
const pending: ClubSummary = { ...club, id: "second", my_status: "pending" };

it("queries the public catalog before pagination and only forwards supported fields", () => {
  const s = clubPage(
    new URLSearchParams("city=+Киев+&q=+ФК+%26+друзья+&page=2&tab=requests&visibility=private"),
    100,
    "Львов",
  );
  assert.equal(s.size, 30);
  assert.equal(s.offset, 30);
  assert.deepEqual(Object.fromEntries(new URL(s.path, "https://example.test").searchParams), {
    city: "Киев",
    q: "ФК & друзья",
    limit: "31",
    offset: "30",
  });
});
it("keeps a row to detect the next page within the API limit and ignores invalid page numbers", () => {
  for (const page of ["0", "-10", "2.5", "NaN", "9999999999999999999999"]) {
    const result = clubPage(new URLSearchParams({ page }), 20, "Киев");
    assert.equal(result.path, "/clubs?limit=20&offset=0&city=%D0%9A%D0%B8%D0%B5%D0%B2");
    assert.equal(result.size, 19);
  }
});
it("allows clearing the saved city without reapplying it on the next request", () => {
  const result = clubPage(new URLSearchParams("city=&page=3"), 20, "Киев");
  assert.equal(result.path, "/clubs?limit=20&offset=38");
});
it("separates applications from active clubs including private clubs without showing inactive clubs", () => {
  const rows: ClubSummary[] = [
    active,
    pending,
    club,
    { ...active, is_active: false },
    { ...active, my_status: "left" },
    { ...active, my_status: "banned" },
  ];
  assert.deepEqual(memberships(rows, true, ""), [pending]);
  assert.deepEqual(memberships(rows, false, ""), [active]);
  assert.deepEqual(memberships(rows, false, " ПарКЕ "), [active]);
  assert.deepEqual(memberships(rows, false, "КИЕВ"), [active]);
  assert.deepEqual(memberships(rows, false, "Север"), []);
});
it("gates public requests, invite-only clubs, withdrawn applications and bans", () => {
  assert.equal(entryAction(club, false), "login");
  assert.equal(entryAction(club, true), "apply");
  assert.equal(entryAction(active, true), "enter");
  assert.equal(entryAction(pending, true), "withdraw");
  assert.equal(entryAction({ ...club, visibility: "private" }, true), "private");
  assert.equal(entryAction({ ...club, my_status: "banned" }, true), "banned");
  assert.equal(entryAction({ ...club, my_status: "left" }, true), "apply");
  assert.equal(entryAction({ ...active, is_active: false }, true), "unavailable");
});
it("uses the public address for sharing and membership id of the club for its workspace", () => {
  assert.equal(clubPath(club), "/clubs/first-team");
  assert.equal(clubPath({ ...club, slug: "" }), "/clubs/club1");
  assert.equal(workspacePath(club.id), "/cabinet/clubs/club1");
});
it("does not open management from a link without the right role", () => {
  assert.equal(workspaceTab("manage", true), "manage");
  assert.equal(workspaceTab("manage", false), "games");
  for (const tab of ["training", "calendar", "members", "economy"])
    assert.equal(workspaceTab(tab, false), tab);
  for (const tab of [null, "hidden", "toString", "__proto__"]) assert.equal(workspaceTab(tab, true), "games");
});
it("lists only ongoing and upcoming lessons for the selected club, in time order", () => {
  const lesson = (state: Lesson["state"], start: number, club = "club1") =>
    ({ state, start, club }) as Lesson;
  const first = lesson("open", 12),
    later = lesson("open", 14),
    running = lesson("running", 8);
  const items = [
    lesson("draft", 11),
    later,
    lesson("cancelled", 13),
    lesson("open", 20, "other"),
    first,
    lesson("finished", 4),
    running,
    lesson("open", 10),
  ];
  assert.deepEqual(clubLessons(items, club.id, 10), [running, first, later]);
  assert.equal(items[1], later);
});
