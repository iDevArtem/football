import { it } from "node:test";
import assert from "node:assert/strict";
import type { Contact, Me, Person } from "../../types/community";
import { closeLabel, contactLists, directorySection, playerActions, playerQuery } from "./directory.ts";
import { communityTab, isDirectory } from "./feed.ts";

const now = Date.parse("2026-12-26T10:00:00Z");
const me = {
  limited: false,
  card: { scope: "city" },
  games: [{ id: "match" }, { id: "other" }],
  clubs: [
    { id: "team", manage: true },
    { id: "member", manage: false },
  ],
} as Me;
const p: Person = {
  id: "target",
  alias: "Саша",
  position: "MID",
  level: "amateur",
  city: "Киев",
  area: "Центр",
  can_invite: true,
  invite_games: ["match"],
  invite_clubs: ["team", "member"],
  social: true,
};
const entry = (patch: Partial<Contact>): Contact => ({
  id: "req",
  name: p.alias,
  user: p.id,
  incoming: true,
  kind: "friend",
  state: "pending",
  expires: new Date(now + 2000).toISOString(),
  ...patch,
});
it("uses the directory for player, connection and own-card links only", () => {
  for (const tab of ["players", "contacts", "settings", "mine", "calls", "safety", "new", "unknown"])
    assert.equal(
      isDirectory(communityTab(new URLSearchParams({ tab }))),
      ["players", "contacts", "settings"].includes(tab),
    );
});
it("sends trimmed names, opt-in scope filters and both availability boundaries to the server before pagination", () => {
  const result = playerQuery(
    new URLSearchParams(
      "tab=players&q=+Артём+&area=Центр&level=pro&position=DEF&club=x&city=Киев&start=100&end=200&page=2&field=true&budget=1&player_id=hidden&mine=true&following=true",
    ),
    now,
  );
  assert.deepEqual(Object.fromEntries(result.query), {
    q: "Артём",
    area: "Центр",
    level: "pro",
    position: "DEF",
    club: "x",
    city: "Киев",
    start: "100",
    end: "200",
    offset: "30",
  });
  assert.equal(result.dates.day, "interval");
});
it("separates incoming, sent, active friends and both directions of follows, excluding stale invitations", () => {
  const inbound = entry({ kind: "game" }),
    sent = entry({ kind: "club", incoming: false }),
    friend = entry({ state: "active" }),
    follower = entry({ kind: "follow", state: "active" }),
    follow = entry({ kind: "follow", state: "active", incoming: false });
  const lists = contactLists(
    [
      sent,
      friend,
      entry({ expires: new Date(now).toISOString() }),
      follower,
      follow,
      inbound,
      entry({ state: "closed" }),
    ],
    now,
  );
  assert.deepEqual(lists, {
    incoming: 1,
    requests: [inbound, sent],
    friends: [friend],
    following: [follow, follower],
  });
  assert.equal(directorySection("contacts", null, lists), "requests");
  assert.equal(directorySection("contacts", "friends", lists), "friends");
  assert.equal(directorySection("contacts", null, contactLists([follow], now)), "following");
  assert.equal(directorySection("players", null, lists), "players");
  assert.deepEqual([inbound, sent, friend, follow, follower].map(closeLabel), [
    "Отклонить",
    "Отозвать",
    "Убрать из друзей",
    "Отписаться",
    "Удалить подписчика",
  ]);
});
it("intersects invitation rights with managed targets and filters invitations already sent to this player", () => {
  const original = playerActions(me, p, [
    entry({ kind: "club", club_id: "team", incoming: false, user: "else" }),
  ]);
  assert.deepEqual(
    original.games.map((g) => g.id),
    ["match"],
  );
  assert.deepEqual(
    original.clubs.map((c) => c.id),
    ["team"],
  );
  const after = playerActions(me, p, [
    entry({ kind: "game", game: me.games[0], incoming: false }),
    entry({ kind: "club", club_id: "team", incoming: false }),
  ]);
  assert.deepEqual(after.games, []);
  assert.deepEqual(after.clubs, []);
});
it("hides social actions without mutual discovery, keeping direct game permissions separate", () => {
  const privateCard = playerActions({ ...me, card: { ...me.card, scope: "hidden" } }, p, []);
  assert.equal(privateCard.canFriend, false);
  assert.equal(privateCard.canFollow, false);
  assert.equal(privateCard.games.length, 1);
  const noInvites = playerActions(me, { ...p, can_invite: false }, []);
  assert.equal(noInvites.canFriend, false);
  assert.equal(noInvites.canFollow, true);
  assert.deepEqual(noInvites.games, []);
  assert.deepEqual(noInvites.clubs, []);
  const noSocial = playerActions(me, { ...p, social: false }, []);
  assert.equal(noSocial.canFriend, false);
  assert.equal(noSocial.canFollow, false);
});
it("never offers a write without a card or to a limited account", () => {
  for (const account of [
    { ...me, card: null },
    { ...me, limited: true },
  ]) {
    const actions = playerActions(account, p, []);
    assert.equal(actions.canFriend, false);
    assert.equal(actions.canFollow, false);
    assert.deepEqual(actions.games, []);
    assert.deepEqual(actions.clubs, []);
  }
});
it("a follower is different from a subscription and an existing friend request blocks duplicates", () => {
  const request = entry({}),
    incoming = entry({ kind: "follow", state: "active" });
  const follower = playerActions(me, p, [request, incoming]);
  assert.equal(follower.canFollow, true);
  assert.equal(follower.canFriend, false);
  assert.equal(follower.friend, request);
  const mutual = playerActions(me, p, [
    entry({ state: "active" }),
    incoming,
    { ...incoming, incoming: false },
  ]);
  assert.equal(mutual.canFollow, false);
  assert.equal(mutual.canFriend, false);
});
