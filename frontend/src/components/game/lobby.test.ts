import { test } from "node:test";
import assert from "node:assert/strict";
import type { GameParticipant, GameSummary } from "../../types/domain";
import {
  beforeKickoff, canManageActiveGame, canRegister, directions, endTime, gameLabel,
  gameRoster, invitationPath, liveInProgress, placeLabel, publicationTargets, terms, turnout, isLive, hasTeams, isFreeGame,
} from "./lobby.ts";

function game(fields: Partial<GameSummary> = {}) {
  return {
    status: "registration_open",
    participants: [],
    max_players: 10,
    teams_count: 2,
    players_per_team: 5,
    price: 0,
    duration_minutes: 90,
    hourly_rate: 800,
    ...fields,
  } as GameSummary;
}

test("Ссылка содержит токен только для приватной игры с выданным приглашением", () => {
  const details = { id: "game", invite_token: "a&b?=#", is_public: false };
  assert.equal(invitationPath(details), "/app?game_id=game&invite=a%26b%3F%3D%23");
  assert.equal(invitationPath({ ...details, is_public: true }), "/app?game_id=game");
  assert.equal(invitationPath({ id: "game", is_public: false }), "/app?game_id=game");
});

test("Управление и публикация доступны только организатору до отмены или архива", () => {
  for (const status of ["registration_open", "registration_closed", "game_started", "finished", "payment_collection"]) {
    assert.equal(canManageActiveGame({ status, can_manage: false }), false);
    assert.equal(canManageActiveGame({ status, can_manage: true }), true);
  }
  for (const status of ["closed", "cancelled"]) {
    assert.equal(canManageActiveGame({ status, can_manage: true }), false);
  }
});

test("Группы сверх лимита выбирают вручную, для повтора остаются только неудачные адресаты", () => {
  const groups = [-1, -2, -3];
  assert.deepEqual(publicationTargets(groups, 3), groups);
  assert.deepEqual(publicationTargets(groups, 2), []);
  assert.deepEqual(publicationTargets([-1, -3], 2, [-2, -3]), [-3]);
  assert.deepEqual(publicationTargets(groups, 3, []), []);
});

test("Пока идёт LIVE или проверка результата, завершение матча остаётся на табло", () => {
  assert.equal(liveInProgress(game()), false);
  for (const state of ["running", "paused", "break_time", "review", "draft", "ready", "final", "aborted"] as const) {
    const live_summary = { state } as GameSummary["live_summary"];
    assert.equal(liveInProgress({ live_summary }), ["running", "paused", "break_time", "review"].includes(state));
  }
});

test("В мои приглашения попадают только активные друзья без маскировки в порядке списка", () => {
  const friend = { type: "friend", added_by_user_id: "me", status: "confirmed" };
  const participants = [
    { ...friend, id: "a" },
    { ...friend, id: "b", is_masked: true },
    { ...friend, id: "c", status: "reserve", queue_number: null },
    { ...friend, id: "d", status: "cancelled" },
    { ...friend, id: "e", added_by_user_id: "other" },
  ] as GameParticipant[];
  assert.deepEqual(gameRoster(game({ participants }), "me").friends.map(p => p.id), ["a", "c"]);
  assert.deepEqual(gameRoster(game({ participants })).friends, []);
});

test("Подпись игры различает клуб, афишу и приватное приглашение независимо от стадии", () => {
  for (const status of ["registration_open", "payment_collection", "closed"]) {
    assert.equal(gameLabel(game({ status, is_public: false })), "Игра по приглашению");
    assert.equal(gameLabel(game({ status, is_public: true })), "Открытый сбор");
    assert.equal(gameLabel(game({ status, is_public: false, club_name: "Факел" })), "Факел");
  }
});

test("Запись и выход закрываются в момент старта даже до смены статуса", () => {
  const start_at = "2030-04-13T15:00:00";
  const now = Date.parse(start_at + "Z");
  for (const status of ["registration_open", "friends_allowed", "full"]) {
    assert.equal(canRegister(game({ status, start_at }), now - 1), true);
    assert.equal(canRegister(game({ status, start_at }), now), false);
  }
  assert.equal(canRegister(game({ status: "registration_closed", start_at }), now - 1), false);
});

test("Поле доступно до старта, в том числе после закрытия записи и при подготовке LIVE", () => {
  assert.equal(beforeKickoff(undefined), false);
  for (const status of ["registration_open", "friends_allowed", "full", "registration_closed"]) {
    assert.equal(beforeKickoff(game({ status })), true);
  }
  for (const status of ["game_started", "finished", "payment_collection", "closed", "cancelled"]) {
    assert.equal(beforeKickoff(game({ status })), false);
  }
  assert.equal(beforeKickoff(game({ live_summary: { can_create: true } })), true);
  for (const state of [
    "draft",
    "ready",
    "running",
    "paused",
    "break_time",
    "review",
    "final",
    "aborted",
  ] as const) {
    assert.equal(
      beforeKickoff(game({ live_summary: { state, can_open: true } })),
      ["draft", "ready"].includes(state),
    );
  }
  assert.equal(beforeKickoff(game({ payment_summary: {} as GameSummary["payment_summary"] })), false);
});

test("Основа, ручной резерв и очередь используют активных участников и место с сервера", () => {
  const participants = [
    { id: "0", user_id: "me", type: "player", status: "removed" },
    { id: "1", user_id: "me", type: "player", status: "reserve", queue_number: null },
    { id: "2", user_id: "a", type: "player", status: "confirmed", is_masked: true },
    { id: "3", user_id: "b", type: "player", status: "confirmed" },
    {
      id: "4",
      user_id: null,
      type: "friend",
      added_by_user_id: "me",
      status: "reserve",
      queue_number: 1,
    },
    { id: "5", user_id: "c", type: "player", status: "reserve", queue_number: 2 },
    { id: "6", user_id: "d", type: "player", status: "declined" },
  ] as GameParticipant[];
  const data = game({ max_players: 2, participants });
  const { base, reserve, mine, next, spare } = gameRoster(data, "me");
  assert.deepEqual(
    base.map((p) => p.id),
    ["2", "3"],
  );
  assert.deepEqual(
    reserve.map((p) => p.id),
    ["1", "4", "5"],
  );
  assert.equal(next.id, "4");
  assert.equal(spare, 0);
  assert.equal(mine.id, "1");
  assert.equal(placeLabel(mine, base, reserve), "В ручном резерве");
  assert.equal(placeLabel(reserve[2], base, reserve), "В резерве · № 2");
  assert.equal(placeLabel(base[1], base, reserve), "В основе · № 2");
  assert.equal(gameRoster(data, "a").mine, undefined);
  assert.equal(gameRoster(data, "d").mine, undefined);
  assert.equal(gameRoster(game(), "me").spare, 10);
});

test("Маршрут строится по координатам, адресу или названию, одного города недостаточно", () => {
  const to = (location: Partial<GameSummary["location"]>) =>
    directions(game({ city: "Киев", location: location as GameSummary["location"] }));
  const destination = (url: string) => new URL(url).searchParams.get("destination");
  assert.equal(destination(to({ latitude: 0, longitude: 31, address: "Корт" })), "0,31");
  assert.equal(destination(to({ title: "Стадион", address: "Зелёная, 1 & 2" })), "Киев, Зелёная, 1 & 2");
  assert.equal(destination(to({ title: "Арена" })), "Киев, Арена");
  assert.equal(to({ latitude: 0 }), null);
  assert.equal(to(null), null);
});

test("Формат, оценка стоимости полного состава и продолжительность берутся из игры", () => {
  assert.equal(terms(game()), "5×5 · ≈ 120 ₴ с игрока");
  assert.equal(terms(game({ teams_count: 3, price: 110 })), "3 команды по 5 · 110 ₴ с игрока");
  assert.equal(terms(game({ teams_count: 5, hourly_rate: 0 })), "5 команд по 5 · Бесплатно");
  const end = new Date("2026-12-28T00:30Z").toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
  assert.equal(endTime(game({ start_at: "2026-12-27T23:00:00" })), "–" + end);
  assert.equal(endTime(game({ start_at: "" })), "");
});

test("Для практики с открытым набором показывается общая ставка и скрыт формат команд", () => {
  assert.equal(terms(game({ kind: "practice", flexible_capacity: true })), "Тренировка · 800 ₴/ч на всех");
  assert.equal(terms(game({ kind: "pickup", hourly_rate: 0 })), "Игра · Бесплатно");
  assert.equal(terms(game({ kind: "training" })), "Тренировка · ≈ 120 ₴ с игрока");
});

test("Без сбора закрывается только бесплатная игра без авансов", () => {
  assert.equal(isFreeGame(game({ hourly_rate: 0 })), true);
  assert.equal(isFreeGame(game({ hourly_rate: 0, payment_timing: "before" })), false);
  assert.equal(isFreeGame(game({ hourly_rate: 0, price: 100 })), false);
  assert.equal(isFreeGame(game()), false);
});

test("Сбор доступен до подтверждения даже при закрытой записи", () => {
  const start_at = "2099-01-01T10:00:00Z";
  for (const status of ["gathering", "gathering_closed"]) {
    const meeting = game({ status, start_at });
    assert.equal(beforeKickoff(meeting), true);
    assert.equal(canRegister(meeting), status === "gathering");
  }
});

test("Набор считается по основе, обычный старт не включает табло", () => {
  const session = game({ team_format: false, confirmed_count: 7, target_players: 8, reserve_count: 2 });
  assert.equal(turnout(session), "Нужно ещё 1");
  assert.equal(turnout({ ...session, confirmed_count: 8 }), "Можно играть");
  assert.equal(turnout({ ...session, confirmed_count: 8, status: "gathering" }), "Состав набран");
  assert.equal(hasTeams(session), false);
  assert.equal(terms({ ...session, payment_timing: "before" }), "Игра · ≈ 150 ₴ с игрока · до игры");
  assert.equal(isLive({ ...session, status: "game_started" }), false);
  assert.equal(isLive({ ...session, status: "game_started", live_active: true }), true);
});
