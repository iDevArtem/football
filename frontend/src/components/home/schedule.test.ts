import { it } from "node:test";
import assert from "node:assert/strict";
import type { ClubSummary, GameSummary, GameParticipant } from "../../types/domain";
import type { Lesson } from "../../types/training";
import type { Live } from "../../types/live";
import {
  scheduledLessons, withLessons, personalList,
  boardKind, defaultKind, matchBoard,
  schedule,
  acceptingReserves,
  freePlaces,
  scoreLine,
  type Filters,
} from "./schedule.ts";
import { getHomeMatchCta, formatHomeMatchWhen, personalPaymentLabel } from "./homeUtils.ts";
const now = Date.parse("2026-01-02T21:30:00Z");
const base = {
  id: "a",
  city: "Киев",
  title: "Вечерний футбол",
  club_name: "Заря",
  start_at: "2026-01-02T21:45:00Z",
  location: { title: "Парк", address: "ул. Лесная" },
  status: "registration_open",
  confirmed_count: 8,
  max_players: 10,
} as GameSummary;
const b = { ...base, id: "b", start_at: "2026-01-02T22:00:00Z" };
const live = { ...base, id: "live", live_active: true, status: "game_started", start_at: "2026-01-02T21:00:00Z" };
const done = { ...base, id: "end", status: "payment_collection", start_at: "2026-01-01T12:00:00Z" };
const closed = { ...done, id: "archive", status: "closed", start_at: "2025-12-31T12:00:00Z" };
const filter: Filters = { scope: "upcoming", day: "all", free: false, city: "", search: "" };
const ids = (props: Partial<Filters>) =>
  schedule(
    [b, base, live],
    [done, b],
    [closed, { ...closed, id: "x", status: "cancelled" }],
    { ...filter, ...props },
    now,
  ).map((g) => g.id);
it("keeps running games in the public list and supports old live links", () => {
  assert.deepEqual(ids({}), ["live", "a", "b"]);
  assert.deepEqual(ids({ free: true }), ["a", "b"]);
  assert.deepEqual(ids({ scope: "my" }), ["b", "end"]);
  assert.deepEqual(ids({ scope: "live" }), ["live"]);
  assert.deepEqual(ids({ scope: "results" }), ["end", "archive"]);
});
it("prefers the authenticated record and removes duplicates after a status change", () => {
  const started = { ...base, status: "game_started" };
  assert.deepEqual(schedule([base], [started], [], filter, now), [started]);
  assert.deepEqual(schedule([base], [{ ...base, status: "finished" }], [], filter, now), []);
  assert.deepEqual(
    schedule([base], [{ ...base, confirmed_count: 9 }], [], filter, now).map((g) => g.confirmed_count),
    [9],
  );
});
it("uses Kyiv midnight and weekend even on a device in another zone", () => {
  assert.deepEqual(ids({ day: "today" }), ["live", "a"]);
  assert.deepEqual(ids({ day: "tomorrow" }), ["b"]);
  assert.deepEqual(ids({ day: "weekend" }), ["b"]);
  assert.equal(formatHomeMatchWhen(b.start_at, 60, new Date(now)).dayLabel, "Завтра");
  assert.equal(formatHomeMatchWhen(b.start_at, 60, new Date(now + 1800000)).dayLabel, "Сегодня");
});
it("keeps the refreshed selection when the last place disappears from the filtered list", () => {
  const filled = { ...base, confirmed_count: 10 };
  const board = (id: string | null, compact: boolean) =>
    matchBoard(filterWithFree => schedule([base, b], [filled], [], filterWithFree, now),
      { ...filter, free: true }, id, compact, now);
  assert.deepEqual(board("a", true), { rows: [b], selected: filled });
  assert.equal(board("missing", true).selected, undefined);
  assert.equal(board(null, true).selected, undefined);
  assert.equal(board(null, false).selected, b);
});
it("searches across club, title and address within the selected city", () => {
  assert.deepEqual(ids({ search: "  заря ЛЕСНАЯ парк вечер ", city: " киеВ " }), ["live", "a", "b"]);
  assert.deepEqual(ids({ search: "Стадион" }), []);
  assert.deepEqual(ids({ city: "Кропивницкий" }), []);
});
it("does not promise a place based on the count alone", () => {
  assert.equal(freePlaces(base, now), 2);
  assert.equal(freePlaces({ ...b, status: "friends_allowed" }, now), 2);
  for (const game of [
    live,
    done,
    closed,
    { ...b, status: "registration_closed" },
    { ...b, status: "full" },
    { ...b, confirmed_count: 10 },
    { ...b, start_at: "bad" },
  ]) {
    assert.equal(freePlaces(game, now), 0);
    assert.equal(schedule([], [game], [], { ...filter, scope: "my", free: true }, now).length, 0);
  }
  assert.equal(freePlaces(base, Date.parse(base.start_at)), 0);
  assert.equal(getHomeMatchCta(base, null, Date.parse(base.start_at)).label, "Открыть");
});
it("does not take a friend or masked participant for the signed-in player", () => {
  const me = { user_id: "me", type: "player", status: "reserve" } as GameParticipant;
  assert.equal(getHomeMatchCta({ ...base, participants: [me] }, "me").isReserve, true);
  assert.equal(getHomeMatchCta({ ...done, participants: [me] }, "me").label, "Сбор открыт");
  assert.equal(
    getHomeMatchCta(
      {
        ...base,
        participants: [
          { ...me, is_masked: true },
          { ...me, type: "friend" },
        ],
      },
      "me",
    ).isJoined,
    false,
  );
});
it("shows the viewer's remaining charge separately from refunds and management", () => {
  const paid = { ...done, my_payment: { debt: 0, refund_due: 0, friends: 0 } };
  assert.equal(getHomeMatchCta(paid, "me").label, "Оплачено");
  assert.equal(getHomeMatchCta({ ...paid, can_manage: true }, "me").label, "Управлять сбором");
  assert.equal(personalPaymentLabel({ debt: 2500, refund_due: 0, friends: 0 }), "Осталось 25 ₴");
  assert.equal(personalPaymentLabel({ debt: 0, refund_due: 1250, friends: 1 }), "К возврату 12,50 ₴");
  assert.equal(personalPaymentLabel({ debt: 2500, refund_due: 1500, friends: 1 }),
    "Осталось 25 ₴ · К возврату 15 ₴");
  assert.equal(personalPaymentLabel(undefined), undefined);
});
it("preserves the order of each pair and never adds mini-match scores together", () => {
  const first = { id: 1, pair: ["a", "b"], score: [2, 1] },
    second = { id: 2, pair: ["c", "a"], score: [0, 2], period: 2 };
  const snap = {
    state: "paused",
    teams: [{ id: "a" }, { id: "b" }, { id: "c" }],
    matches: [first],
    current_match: second,
  } as unknown as Live;
  assert.equal(scoreLine(snap).left.id, "c");
  assert.equal(scoreLine(snap).caption, "Пауза · Матч 2 · Тайм 2");
  assert.equal(scoreLine(snap).score, "0 : 2");
  assert.equal(
    scoreLine({
      ...snap,
      current_match: null,
      state: "final",
      matches: [...snap.matches, snap.current_match],
    }).caption,
    "Итог · Матч 2",
  );
  assert.equal(scoreLine({ ...snap, state: "aborted" }), undefined);
  assert.equal(scoreLine({ ...snap, current_match: null, matches: [] }), undefined);
});

it("does not invite a player into the reserve after registration closes", () => {
  const full = { ...base, confirmed_count: 10 };
  assert.equal(acceptingReserves(full, now), true);
  assert.equal(acceptingReserves({ ...full, status: "registration_closed" }, now), false);
  assert.equal(acceptingReserves(full, Date.parse(base.start_at)), false);
  assert.equal(acceptingReserves(done, now), false);
});

it("separates reserve players from managers and other club members in my games", () => {
  const me = { user_id: "me", type: "player", status: "reserve" } as GameParticipant;
  const rows = [
    { ...base, participants: [me] },
    { ...b, can_manage: true },
    {
      ...base,
      id: "club",
      participants: [
        { ...me, type: "friend" },
        { ...me, is_masked: true },
      ],
    },
  ];
  const list = (role: string) => personalList(rows, "me", role, filter, now).map((g) => g.id);
  assert.deepEqual(list("player"), ["a"]);
  assert.deepEqual(list("manager"), ["b"]);
  assert.equal(list("all").length, 3);
});
it("retains cancelled games and filters archive in reverse chronological order", () => {
  const rows = [closed, { ...base, status: "cancelled" }, { ...closed, city: "Львов" }];
  const archive = personalList(
    rows,
    "me",
    "history",
    { ...filter, city: "Киев", search: "Лесная заря" },
    now,
  );
  assert.deepEqual(
    archive.map((g) => g.id),
    ["a", "archive"],
  );
});

it("only lists active club memberships under my clubs, even when invited to another club", () => {
  const clubs = [{ id: "one", my_status: "active" }, { id: "two", my_status: "pending" }] as ClubSummary[];
  const list = personalList([{ ...base, club_id: "one" }, { ...b, club_id: "two" }], "u", "clubs", filter, now, clubs);
  assert.deepEqual(list.map(game => game.id), ["a"]);
});

it("finds practice by program or kind, and keeps it off the LIVE tab", () => {
  const practice: GameSummary = { ...base, kind: "practice", program: "Отработка ударов" };
  assert.deepEqual(schedule([practice], [], [], { ...filter, search: "практика ударов" }, now), [practice]);
  assert.deepEqual(schedule([{ ...live, live_active: false }], [], [], { ...filter, scope: "live" }, now), []);
  assert.deepEqual(schedule([{ ...live, kind: "training" }], [], [], { ...filter, scope: "live" }, now), []);
});

it("opens upcoming games first without hiding personal training or old links", () => {
  const session = { ...base, id: "t", kind: "training" } as GameSummary;
  const rows = [base, session];
  const find = (kind: string | null, picked?: GameSummary) =>
    schedule(rows, [], [], { ...filter, kind: boardKind("upcoming", kind, picked) }, now);
  assert.deepEqual(find(null), [base]);
  assert.deepEqual(find("all"), rows);
  assert.deepEqual(find("training"), [session]);
  assert.deepEqual(find(null, session), [session]);
  assert.equal(defaultKind("my"), undefined);
  assert.equal(defaultKind("results"), undefined);
  assert.equal(boardKind("live", "training"), undefined);
});

it("groups coached and independent training in the same schedule without including regular games", () => {
  const coached = { ...base, id: "coach", kind: "training", coach: "Олег" } as GameSummary;
  const independent = { ...b, kind: "practice" } as GameSummary;
  const all = [base, coached, independent];
  const f = { ...filter, kind: "training" as const };
  assert.deepEqual(schedule(all, [], [], f, now), [coached, independent]);
  assert.deepEqual(schedule(all, [], [], { ...f, search: "олег" }, now), [coached]);
  assert.deepEqual(personalList(all, "me", "history", f, now), [independent, coached]);
  assert.deepEqual(schedule(all, [], [], { ...f, kind: "match" }, now), [base]);
});

it("keeps earlier signups in the same time order and applies date, search and seat filters", () => {
  const row = { id: "old", state: "open", city: "Киев", place: "Парк", host: "Олег", count: 1,
    capacity: 2, start: Date.parse("2026-01-02T22:05:00Z"), can_join: true } as Lesson;
  const f: Filters = { ...filter, kind: "training", day: "tomorrow", city: "Киев", free: true, search: "парк олег" };
  const list = scheduledLessons([row, { ...row, state: "draft" }, { ...row, start: now },
    { ...row, city: "Львов" }, { ...row, count: 2 }, { ...row, can_join: false },
    { ...row, my: { state: "main" } as Lesson["my"] }], f, now);
  assert.deepEqual(list, [row]);
  assert.deepEqual(scheduledLessons(list, filter, now), [row]);
  assert.deepEqual(scheduledLessons(list, { ...filter, kind: "match" }, now), []);
  assert.deepEqual(scheduledLessons(list, { ...f, day: "today" }, now), []);
  assert.deepEqual(scheduledLessons(list, { ...f, scope: "my" }, now), []);
  assert.deepEqual(withLessons([base, { ...b, start_at: "2026-01-02T23:00:00Z" }], list, now)
    .map(x => x.id), ["a", "lesson:old", "b"]);
});
