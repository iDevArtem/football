import type { GameSummary } from "../../types/domain";
import { parseUtcDate } from "../../utils/dates.ts";
import { calculateMatchCost, isTraining, paymentWhen } from "../../utils/createGame.ts";
import { noPlaces, canRegister, gathering, hasTeams } from "./lobby.ts";

export type LimeGame = Pick<
  GameSummary,
  | "title"
  | "status"
  | "start_at"
  | "duration_minutes"
  | "kind"
  | "program"
  | "coach"
  | "location"
  | "city"
  | "club_name"
  | "club_logo_url"
  | "max_players"
  | "target_players"
  | "players_per_team"
  | "team_format"
  | "teams_count"
  | "flexible_capacity"
  | "confirmed_count"
  | "reserve_count"
  | "hourly_rate"
  | "payment_timing"
  | "price"
  | "price_pending"
  | "reserve_limit"
  | "friends_allowed"
  | "friends_allowed_after"
>;

export function limeModel(game: LimeGame, now: number, timeZone?: string) {
  const training = isTraining(game.kind);
  const count = game.confirmed_count;
  const size = hasTeams(game) ? game.players_per_team || 0 : 0;
  const cap = game.max_players;
  const full = count >= cap;
  const goal = game.target_players || (!game.flexible_capacity ? cap : 0);
  const closed = !canRegister(game, now);
  const target = game.flexible_capacity ? goal : cap;
  const waiting = gathering(game);
  const state = noPlaces(game) ? "Мест нет" : closed
    ? "Запись закрыта"
    : full
      ? "Только резерв"
      : waiting
        ? "Сбор игроков"
        : "Запись открыта";
  const turnout = closed
    ? "Запись закрыта"
    : full
      ? "Состав набран"
      : goal > count
        ? "Нужно ещё " + (goal - count)
        : "Есть места";
  const cost = game.price_pending ? "Цену уточним" : game.price
    ? game.price + " ₴"
    : !game.hourly_rate
      ? ""
      : !goal
        ? game.hourly_rate + " ₴/ч"
        : "≈ " + calculateMatchCost(game.hourly_rate, game.duration_minutes, goal).perPlayer + " ₴";
  const start = parseUtcDate(game.start_at);
  const end = start && new Date(start.getTime() + game.duration_minutes * 60000);
  const date = (d: Date) =>
    d.toLocaleDateString("ru-RU", { timeZone, weekday: "short", day: "numeric", month: "long" });
  const time = (d: Date) => d.toLocaleTimeString("ru-RU", { timeZone, hour: "2-digit", minute: "2-digit" });
  const friendsAt = parseUtcDate(game.friends_allowed_after);
  const notes = [
    start && end && date(start) !== date(end) && "Окончание на следующий день",
    waiting && "Ждём подтверждения организатора",
    game.coach && "Тренер · " + game.coach,
    size > 0 &&
      game.teams_count > 3 &&
      game.teams_count + (game.teams_count === 4 ? " команды по " : " команд по ") + size,
    size > 0 &&
      game.teams_count === 2 &&
      !game.flexible_capacity &&
      cap > size * 2 &&
      "Мест для замен · " + (cap - 2 * size),
    goal > 0 &&
      (goal < cap || game.flexible_capacity) &&
      "Минимум " +
        goal +
        (game.flexible_capacity ? " · можно больше" : "") +
        (game.hourly_rate && !game.price ? " · цена при наборе минимума" : ""),
    !closed &&
      (game.friends_allowed
        ? "Можно записать друзей"
        : friendsAt &&
          friendsAt.getTime() > now &&
          "Запись друзей с " + date(friendsAt) + " в " + time(friendsAt)),
  ].filter(Boolean);
  return {
    size,
    training,
    count,
    closed,
    full,
    waiting,
    state,
    turnout,
    goal,
    target,
    cost,
    notes,
    day: start ? date(start) : "Дата уточняется",
    start: start ? time(start) : "–",
    end: end && time(end),
    timing: paymentWhen(game.kind, game.payment_timing),
    format: training ? "Тренировка" : size ? size + "×" + size : "Игра",
  };
}

type Point = [number, number];

export function formation(size: number, training: boolean): Point[] {
  if (!size) {
    const columns = training ? [30, 162, 58, 134, 84, 108] : [30, 162, 74, 118];
    return columns.flatMap((x) => (training ? [35, 93] : [32, 96, 64]).map((y): Point => [x, y]));
  }
  const left: Point[] =
    size === 5
      ? [
          [29, 64],
          [52, 27],
          [52, 101],
          [79, 42],
          [79, 86],
        ]
      : [[27, 64]];
  const columns = size < 5 ? 1 : size < 10 ? 2 : size <= 13 ? 3 : 4;
  for (let j = 0; j < columns; j++) {
    const n = Math.ceil((size - left.length) / (columns - j));
    for (let i = 0; i < n; i++)
      left.push([columns === 1 ? 71 : 44 + (39 * j) / (columns - 1), 13 + ((i + 0.5) * 102) / n]);
  }
  return left.flatMap(([x, y]): Point[] => [
    [x, y],
    [192 - x, 128 - y],
  ]);
}
