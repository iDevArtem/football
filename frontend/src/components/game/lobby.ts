import type { GameParticipant, GameSummary } from "../../types/domain";
import { calculateMatchCost, gameKinds, isTraining, paymentWhen } from "../../utils/createGame.ts";
import { parseUtcDate } from "../../utils/dates.ts";

export const registrationStatuses = ["gathering", "registration_open", "friends_allowed", "full"];
export const closedRegistration = ["gathering_closed", "registration_closed"];
export const beforeStartStatuses = [...registrationStatuses, ...closedRegistration];
export function gathering(game: Pick<GameSummary, "status">) {
  return game.status === "gathering" || game.status === "gathering_closed";
}

export function canRegister(game: Pick<GameSummary, "status" | "start_at">, now = Date.now()) {
  return registrationStatuses.includes(game.status) && (parseUtcDate(game.start_at)?.getTime() ?? 0) > now;
}

export function noPlaces(game: Pick<GameSummary, "status" | "confirmed_count" | "max_players" | "reserve_limit" | "reserve_count">) {
  return (game.status === "full" || game.confirmed_count >= game.max_players)
    && game.reserve_limit != null && game.reserve_count >= game.reserve_limit;
}

export function gameLabel(game: Pick<GameSummary, "club_name" | "is_public">) {
  return game.club_name?.trim() || (game.is_public ? "Открытый сбор" : "Игра по приглашению");
}

export function invitationPath(game: Pick<GameSummary, "id" | "is_public" | "invite_token">) {
  const invite = !game.is_public && game.invite_token
    ? "&invite=" + encodeURIComponent(game.invite_token)
    : "";
  return "/app?game_id=" + encodeURIComponent(game.id) + invite;
}

export function canManageActiveGame(game: Pick<GameSummary, "can_manage" | "status">) {
  return game.can_manage && game.status !== "cancelled" && game.status !== "closed";
}

export function publicationTargets(ids: number[], limit: number, failedIds?: number[]) {
  const targets = failedIds ? ids.filter(id => failedIds.includes(id)) : ids;
  return targets.length <= limit ? targets : [];
}

export function liveInProgress(game: Pick<GameSummary, "live_summary">) {
  return ["running", "paused", "break_time", "review"].includes(game.live_summary?.state);
}

export function beforeKickoff(game?: GameSummary) {
  return (
    !!game &&
    beforeStartStatuses.includes(game.status) &&
    !game.payment_summary &&
    (!game.live_summary?.state || ["draft", "ready"].includes(game.live_summary.state))
  );
}

export function gameRoster(game?: GameSummary, userId?: string) {
  const participants = game?.participants ?? [];
  const base = participants.filter((p) => p.status === "confirmed");
  const reserve = participants.filter((p) => p.status === "reserve");
  const mine = participants.find(
    (p) =>
      userId &&
      !p.is_masked &&
      p.user_id === userId &&
      p.type === "player" &&
      (p.status === "confirmed" || p.status === "reserve"),
  );
  const friends = participants.filter(
    (p) => userId && !p.is_masked && p.type === "friend" && p.added_by_user_id === userId &&
      (p.status === "confirmed" || p.status === "reserve"),
  );
  const spare = Math.max(0, (game?.max_players ?? 0) - base.length);
  const next = reserve.find((p) => p.queue_number === 1);
  return { base, reserve, mine, spare, next, friends };
}

export function placeLabel(p: GameParticipant, base: GameParticipant[], reserve: GameParticipant[]) {
  if (p.status === "confirmed") return "В основе · № " + (base.indexOf(p) + 1);
  if (p.queue_number === null) return "В ручном резерве";
  if (p.queue_number === undefined) return "В резерве · № " + (reserve.indexOf(p) + 1);
  return "В резерве · № " + p.queue_number;
}

export function directions(game: GameSummary) {
  const { latitude, longitude, address, title } = game.location ?? {};
  const destination =
    Number.isFinite(latitude) && Number.isFinite(longitude)
      ? latitude + "," + longitude
      : address?.trim() || title?.trim()
        ? [game.city?.trim(), address?.trim() || title?.trim()].filter(Boolean).join(", ")
        : "";
  return destination
    ? "https://www.google.com/maps/dir/?api=1&destination=" + encodeURIComponent(destination)
    : null;
}

export function endTime(game: GameSummary) {
  const start = parseUtcDate(game.start_at);
  if (!start || !game.duration_minutes) return "";
  const end = new Date(start.getTime() + game.duration_minutes * 60_000);
  return "–" + end.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
}

export function isFreeGame(game: GameSummary) {
  return !game.price_pending && game.hourly_rate === 0 && !game.price && game.payment_timing !== "before";
}

export function hasTeams(game: Pick<GameSummary, "kind" | "team_format">) {
  return !isTraining(game.kind) && (game.team_format ?? game.kind !== "pickup");
}

export function isLive(game: GameSummary) {
  return game.status === "game_started" && !isTraining(game.kind) && !!game.live_active;
}

export function turnout(game: GameSummary) {
  const target = game.target_players || (!game.flexible_capacity && game.max_players);
  if (!target) return "Открытый набор";
  const missing = target - game.confirmed_count;
  if (missing > 0) return "Нужно ещё " + missing;
  if (gathering(game)) return "Состав набран";
  return isTraining(game.kind) ? "Группа набрана" : "Можно играть";
}

export function countLabel(game: GameSummary) {
  return game.flexible_capacity ? "Собрались · " + game.confirmed_count : game.confirmed_count + " из " + game.max_players;
}

export function gameTerms(game: GameSummary) {
  const seats = game.target_players || game.max_players;
  const price =
    game.price > 0
      ? game.price
      : calculateMatchCost(game.hourly_rate, game.duration_minutes, seats).perPlayer;
  const n = game.players_per_team;
  const format = !hasTeams(game) ? gameKinds[game.kind ?? "match"] : n
    ? game.teams_count > 2
      ? game.teams_count + (game.teams_count < 5 ? " команды по " : " команд по ") + n
      : n + "×" + n
    : game.format_description;
  const cost = game.price_pending ? "Цену уточним" : game.flexible_capacity && !game.target_players && game.hourly_rate > 0 && !game.price
    ? game.hourly_rate + " ₴/ч на всех"
    : price ? (game.price > 0 ? "" : "≈ ") + price + " ₴ с игрока" : "Бесплатно";
  const timing = game.payment_timing && !game.price && game.hourly_rate > 0
    ? " · " + paymentWhen(game.kind, game.payment_timing) : "";
  return { format, cost: cost + timing };
}

export function terms(game: GameSummary) {
  const { format, cost } = gameTerms(game);
  return [format, cost].filter(Boolean).join(" · ");
}
