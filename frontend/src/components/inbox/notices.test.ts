import { it } from "node:test";
import assert from "node:assert/strict";
import {
  dateLabel,
  decisions,
  description,
  destination,
  gameDecision,
  heading,
  inTab,
  matchesTopic,
  tabFor,
} from "./notices.ts";
import type { Notice } from "../../types/inbox.ts";

const base = {
  id: "a",
  name: "Артём Соколов",
  target: "g",
  at: 123,
  read: false,
  title: "Вечерняя игра",
  start: 450,
};
const game = {
  id: "match",
  title: "Вечерний футзал",
  duration: 90,
  rate: 800,
  price: 130,
  area: "Парк",
  start: 450,
  capacity: 10,
  reserve: true,
  version: "v1",
};
const invite: Notice = { ...base, kind: "game", group: "invites", game };
const reply: Notice = {
  ...base,
  kind: "reply",
  group: "requests",
  key: "k",
  available: true,
  city: "Киев",
  area: "Парк",
  price: 0,
  payer: "player",
};

it("separates outgoing requests from the main inbox, search and unread views", () => {
  const sent: Notice = { ...invite, group: "sent", read: true };
  assert.equal(inTab(invite, "invites", true, "  ФУТЗАЛ "), true);
  assert.equal(inTab(invite, "all", false, "соколов"), true);
  assert.equal(inTab(invite, "requests", false, ""), false);
  assert.equal(inTab(sent, "all", false, ""), false);
  assert.equal(inTab(sent, "sent", false, ""), true);
  assert.equal(inTab({ ...reply, read: true }, "requests", true, ""), false);
  assert.equal(tabFor("constructor"), "all");
});

it("requires a separate game confirmation with the current offer and correct invitation", () => {
  assert.equal(decisions(invite).yes, undefined);
  const direct = gameDecision(invite);
  assert.deepEqual(direct, { offer: game, path: "/community/contacts/g/accept", body: { pending_at: 123 } });
  assert.ok(direct.offer.reserve);
  assert.equal(gameDecision({ ...invite, group: "sent" }), null);
  const accepted: Notice = { ...reply, kind: "call", group: "updates", state: "accepted", game };
  assert.deepEqual(gameDecision(accepted)?.body, { key: "k" });
  assert.equal(gameDecision(accepted)?.path, "/community/calls/g/action/join");
  assert.equal(gameDecision({ ...accepted, state: "rejected" }), null);
  assert.equal(
    destination({ ...accepted, game: undefined, training: "t" })?.[1],
    "/training?tab=mine&lesson=t",
  );
});

it("does not offer a place in a full group and passes the private reply key", () => {
  const full = decisions({ ...reply, available: false });
  assert.equal(full.yes, undefined);
  assert.deepEqual(full.no?.body, { key: "k" });
  assert.equal(decisions(reply).yes?.path, "/community/calls/g/action/accept");
  assert.equal(destination(reply)?.[1], "/?call=g");
  assert.equal(
    decisions({ ...reply, kind: "call", group: "sent", state: "pending" }).no?.path,
    "/community/calls/g/action/withdraw",
  );
});

it("a friendship update is read only and cannot turn into an unfriend action", () => {
  const friend: Notice = { ...base, kind: "friend", group: "requests", target: "friend:a:b:" };
  assert.deepEqual(decisions(friend).no?.body, { pending_at: 123 });
  assert.equal(decisions(friend).yes?.path, "/community/contacts/friend%3Aa%3Ab%3A/accept");
  assert.deepEqual(decisions({ ...friend, group: "updates" }), {});
  assert.equal(decisions({ ...friend, group: "sent" }).yes, undefined);
});

it("routes club applications by role, pins the displayed request and distinguishes an outcome", () => {
  const incoming: Notice = { ...base, kind: "membership", group: "requests", club: "c", state: "pending" };
  assert.equal(decisions(incoming).yes?.path, "/clubs/c/requests/g/approve?pending_at=123");
  assert.equal(decisions(incoming).no?.path, "/clubs/c/requests/g/reject?pending_at=123");
  assert.equal(decisions({ ...incoming, group: "sent" }).no?.method, "DELETE");
  assert.deepEqual(decisions({ ...incoming, group: "updates", state: "active" }), {});
  assert.equal(destination({ ...incoming, group: "updates", state: "rejected" }), null);
  assert.ok(description(incoming).includes(incoming.name));
});

it("opens only the requested order, booking, training or match", () => {
  assert.equal(
    destination({ ...base, kind: "booking", group: "requests", venue: "v", state: "cancel" })?.[1],
    "/venues/v?tab=bookings&work=1&booking=g",
  );
  assert.equal(
    destination({ ...base, kind: "order", group: "requests", state: "held" })?.[1],
    "/training?tab=mine&player=1&order=g",
  );
  assert.equal(
    destination({ ...base, kind: "order", group: "requests", state: "requested" })?.[1],
    "/training?tab=mine&work=1&order=g",
  );
  assert.equal(
    destination({ ...base, kind: "lesson", group: "invites" })?.[1],
    "/training?tab=mine&player=1&lesson=g",
  );
  const match: Notice = { ...base, kind: "match", group: "updates", state: "reserve" };
  assert.equal(destination(match)?.[1], "/cabinet/games/g");
  assert.equal(heading(match), "Вы в резерве");
  assert.equal(heading({ ...match, previous_start: 100 }), "Игра перенесена");
  assert.equal(heading({ ...match, state: "confirmed", place_changed: true }), "Вы в основном составе");
  const cancelled: Notice = { ...match, state: "cancelled" };
  assert.equal(heading(cancelled), "Игра отменена");
  assert.equal(destination(cancelled)?.[1], "/cabinet/games/g");
});

it("uses calendar days across midnight and respects missing legacy invitation dates", () => {
  const now = new Date(2026, 0, 1, 0, 3).getTime();
  assert.equal(dateLabel(now - 60000, now), "Сегодня");
  assert.equal(dateLabel(now - 300000, now), "Вчера");
  assert.equal(dateLabel(0, now), "Ранее");
});

it("scopes club requests to the selected club without mixing in invitations", () => {
  const row: Notice = { ...base, kind:"membership", group:"requests", club:"a", state:"pending" };
  assert.ok(matchesTopic(row, "clubs", "a"));
  assert.ok(!matchesTopic(row, "clubs", "b"));
  assert.ok(!matchesTopic(row, "people"));
  assert.ok(matchesTopic(reply, "calls"));
  assert.ok(!matchesTopic(reply, "games"));
});
