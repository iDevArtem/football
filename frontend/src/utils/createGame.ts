// frontend/src/utils/createGame.ts
import type { ClubLocation, FieldLimits, GameKind } from "../types/domain";

export const gameKinds = {
  match: "Игра", training: "Тренировка", practice: "Тренировка", pickup: "Игра",
} satisfies Record<GameKind, string>;

export function isTraining(kind?: GameKind) {
  return kind === "training" || kind === "practice";
}

export function paymentWhen(kind: GameKind | undefined, timing?: "before" | "after") {
  const event = isTraining(kind) ? "тренировки" : "игры";
  return (timing === "before" ? "до " : "после ") + event;
}

export function minimumPlayers(kind: GameKind | undefined, limits: FieldLimits) {
  return isTraining(kind) ? 1 : limits.min_players;
}

export const FORMAT_PRESETS = [5, 6, 7, 8, 11] as const;

const RU_MONTHS_GENITIVE = [
  "января",
  "февраля",
  "марта",
  "апреля",
  "мая",
  "июня",
  "июля",
  "августа",
  "сентября",
  "октября",
  "ноября",
  "декабря",
] as const;

export function getDefaultGameDate(now: Date = new Date()): string {
  const d = new Date(now.getTime());
  d.setDate(d.getDate() + 1);
  const year = d.getFullYear();
  const month = String(d.getMonth() + 1).padStart(2, "0");
  const day = String(d.getDate()).padStart(2, "0");
  return `${year}-${month}-${day}`;
}

export function getLocationLabel(
  loc?: ClubLocation | null
): string {
  if (!loc) return "";
  const label = loc.title?.trim() || loc.address?.trim();
  if (label) return label;
  return Number.isFinite(loc.latitude) && Number.isFinite(loc.longitude)
    ? `${loc.latitude}, ${loc.longitude}`
    : "";
}

export function inferFormatFromMaxPlayers(maxPlayers: number, limits: FieldLimits) {
  for (let teamsCount = limits.min_teams; teamsCount <= limits.max_teams; teamsCount++) {
    const playersPerTeam = maxPlayers / teamsCount;
    if (Number.isInteger(playersPerTeam) &&
        playersPerTeam >= limits.min_players_per_team && playersPerTeam <= limits.max_players_per_team) {
      return { teamsCount, playersPerTeam };
    }
  }
  const teamsCount = Math.min(limits.max_teams, Math.max(
    limits.min_teams, Math.ceil(maxPlayers / limits.max_players_per_team)
  ));
  return {
    teamsCount,
    playersPerTeam: Math.max(limits.min_players_per_team, Math.floor(maxPlayers / teamsCount)),
  };
}

export function calculateMatchCost(
  hourlyRate: number | string,
  durationMinutes: number | string,
  maxPlayers: number | string
): { totalRent: number; perPlayer: number } {
  const rate = typeof hourlyRate === "number" ? hourlyRate : Number(hourlyRate);
  const duration =
    typeof durationMinutes === "number"
      ? durationMinutes
      : Number(durationMinutes);
  const max = typeof maxPlayers === "number" ? maxPlayers : Number(maxPlayers);

  if (
    !Number.isFinite(rate) ||
    !Number.isFinite(duration) ||
    rate <= 0 ||
    duration <= 0
  ) {
    return { totalRent: 0, perPlayer: 0 };
  }

  // Python round() on the server rounds exact halves to the nearest even integer.
  const cost = (duration / 60) * rate;
  const floor = Math.floor(cost);
  const totalRent = cost - floor === 0.5 && floor % 2 === 0 ? floor : Math.round(cost);
  if (!Number.isFinite(totalRent)) {
    return { totalRent: 0, perPlayer: 0 };
  }
  const perPlayer =
    Number.isFinite(max) && max > 0 && totalRent > 0
      ? Math.ceil(totalRent / max)
      : 0;

  return {
    totalRent,
    perPlayer: Number.isFinite(perPlayer) ? perPlayer : 0,
  };
}

export function formatPreviewDate(dateStr: string): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return "Дата не указана";
  const monthIdx = Number(match[2]) - 1;
  const day = Number(match[3]);
  if (monthIdx < 0 || monthIdx > 11 || day < 1 || day > 31) {
    return "Дата не указана";
  }
  return `${day} ${RU_MONTHS_GENITIVE[monthIdx]}`;
}

export function pluralizeRu(
  n: number,
  one: string,
  few: string,
  many: string
): string {
  const abs = Math.abs(Math.trunc(n)) % 100;
  const last = abs % 10;
  if (abs >= 11 && abs <= 19) return many;
  if (last === 1) return one;
  if (last >= 2 && last <= 4) return few;
  return many;
}

export interface CreateGameFormValues {
  entryFee?: string | null;
  reserveLimit?: string;
  organizerPlays?: boolean;
  venueSetting?: ClubLocation["setting"] | "";
  venueHint?: string;
  venueAddress?: string;
  status?: "registration_open" | "gathering";
  kind?: GameKind;
  program?: string;
  flexible?: boolean;
  targetPlayers?: string;
  teamFormat?: boolean;
  coach?: string;
  paymentTiming?: "before" | "after";
  title: string;
  date: string;
  time: string;
  venue: string;
  city: string;
  selectedClubId: string;
  teamsCount: string;
  playersPerTeam: string;
  maxPlayers: string;
  hourlyRate: string;
  durationMinutes: string;
  friendsOpenAfterHours: string;
  isPublic: boolean;
  baseDefaultLocation: ClubLocation | null | undefined;
}

export interface CreateGamePayload {
  entry_fee?: number | null;
  reserve_limit?: number;
  organizer_plays?: boolean;
  status?: "registration_open" | "gathering";
  kind?: GameKind;
  program?: string;
  flexible_capacity?: boolean;
  target_players?: number;
  team_format?: boolean;
  coach?: string;
  payment_timing?: "before" | "after";
  location_pending?: boolean;
  title: string;
  start_at: string;
  teams_count: number;
  players_per_team: number;
  max_players: number;
  hourly_rate: number;
  duration_minutes: number;
  friends_open_after_hours: number;
  is_public: boolean;
  club_id?: string;
  city?: string;
  location?: ClubLocation;
}

export type ValidateCreateGameResult =
  | { ok: true; payload: CreateGamePayload }
  | { ok: false; error: string };

export const gameSteps = ["place", "schedule", "format", "organizer", "terms"] as const;
export type GameStep = (typeof gameSteps)[number];

export function gameStepError(
  step: GameStep,
  values: CreateGameFormValues,
  limits: FieldLimits,
  nowMs = Date.now(),
): string | undefined {
  if (step === "organizer") {
    if (isTraining(values.kind) && (values.coach?.trim().length ?? 0) > 80) return "Имя тренера слишком длинное";
    if (isTraining(values.kind) && (values.program?.trim().length ?? 0) > 500) return "Программа может содержать до 500 символов";
    if (!values.title.trim()) return "Введите название игры";
    if (values.title.trim().length > limits.max_game_title_length) {
      return `Название игры может содержать до ${limits.max_game_title_length} символов`;
    }
  }
  if (step === "place") {
    if (!values.selectedClubId && values.city.trim().length > limits.max_city_length)
      return `Город может содержать до ${limits.max_city_length} символов`;
    const addressOnly =
      !values.baseDefaultLocation?.title?.trim() &&
      values.venue.trim() === values.baseDefaultLocation?.address?.trim();
    if (!addressOnly && values.venue.trim().length > limits.max_location_title_length)
      return `Название поля может содержать до ${limits.max_location_title_length} символов`;
  }
  if (step === "schedule") {
    if (!values.date || !values.time) return "Укажите дату и время начала игры";
    const start = new Date(`${values.date}T${values.time}:00`);
    if (
      Number.isNaN(start.getTime()) ||
      start.toLocaleDateString("sv-SE") !== values.date ||
      start.toTimeString().slice(0, 5) !== values.time
    )
      return "Некорректная дата или время";
    if (start.getTime() <= nowMs) return "Нельзя создать игру в прошлом";
  }
  const match = !isTraining(values.kind) && values.teamFormat !== false;
  if (step === "format" && !values.flexible && values.targetPlayers) {
    const target = Number(values.targetPlayers);
    if (!Number.isInteger(target) || target < minimumPlayers(values.kind, limits) || target > Number(values.maxPlayers))
      return "Минимум игроков должен быть от " + minimumPlayers(values.kind, limits) + " до числа мест";
  }
  if (step === "format" && values.reserveLimit != null &&
    (!/^\d+$/.test(values.reserveLimit) || Number(values.reserveLimit) > limits.max_players))
    return "Резерв от 0 до " + limits.max_players;
  if (step === "terms" && values.entryFee != null &&
    (!/^\d+$/.test(values.entryFee) || Number(values.entryFee) > limits.max_hourly_rate))
    return "Взнос от 0 до " + limits.max_hourly_rate + " ₴";
  const fields = [
    [
      "format",
      match ? values.teamsCount : String(limits.min_teams),
      limits.min_teams,
      limits.max_teams,
      "Количество команд должно быть целым числом",
      "",
    ],
    [
      "format",
      match ? values.playersPerTeam : String(limits.min_players_per_team),
      limits.min_players_per_team,
      limits.max_players_per_team,
      "Игроков в команде должно быть целым числом",
      "",
    ],
    [
      "format",
      values.maxPlayers,
      minimumPlayers(values.kind, limits),
      limits.max_players,
      "Лимит игроков должен быть целым числом",
      "",
    ],
    [
      "terms",
      values.hourlyRate,
      limits.min_hourly_rate,
      limits.max_hourly_rate,
      "Ставка за час должна быть целым числом",
      "",
    ],
    [
      "schedule",
      values.durationMinutes,
      limits.min_duration_minutes,
      limits.max_duration_minutes,
      "Длительность должна быть",
      " минут",
    ],
    [
      "terms",
      values.friendsOpenAfterHours,
      limits.min_friends_hours,
      limits.max_friends_hours,
      "Задержка открытия друзей должна быть",
      " часов",
    ],
  ] as const;
  for (const [owner, raw, min, max, label, unit] of fields) {
    if (step !== owner) continue;
    const value = Number(raw);
    if (!raw.trim() || !Number.isInteger(value) || value < min || value > max) {
      return `${label} от ${min} до ${max}${unit}`;
    }
  }
}

export function validateCreateGameForm(
  values: CreateGameFormValues,
  limits: FieldLimits,
  nowMs: number = Date.now(),
): ValidateCreateGameResult {
  for (const step of gameSteps) {
    const error = gameStepError(step, values, limits, nowMs);
    if (error) return { ok: false, error };
  }

  const capacity = values.flexible ? limits.max_players : Number(values.maxPlayers);
  const training = isTraining(values.kind);
  const teams = !training && values.teamFormat !== false;
  const format = teams ? values : inferFormatFromMaxPlayers(Number(values.maxPlayers), limits);
  const payload: CreateGamePayload = {
    kind: values.kind ?? "match",
    ...(values.reserveLimit != null && { reserve_limit: Number(values.reserveLimit) }),
    ...(values.organizerPlays && { organizer_plays: true }),
    ...(values.entryFee !== undefined && { entry_fee: values.entryFee === null ? null : Number(values.entryFee) }),
    ...(values.status === "gathering" && { status: values.status }),
    team_format: teams,
    target_players: Number((!values.flexible && values.targetPlayers) || values.maxPlayers),
    ...(values.entryFee === undefined && Number(values.hourlyRate) > 0 && values.paymentTiming === "before" && { payment_timing: "before" as const }),
    ...(training && values.coach?.trim() && { coach: values.coach.trim() }),
    ...(training && values.program?.trim()
      ? { program: values.program.trim() } : {}),
    ...(values.flexible && { flexible_capacity: true }),
    ...(!values.venue.trim() && { location_pending: true }),
    title: values.title.trim(),
    start_at: new Date(`${values.date}T${values.time}:00`).toISOString(),
    teams_count: Number(format.teamsCount),
    players_per_team: Number(format.playersPerTeam),
    max_players: capacity,
    hourly_rate: values.entryFee === undefined ? Number(values.hourlyRate) : 0,
    duration_minutes: Number(values.durationMinutes),
    friends_open_after_hours: Number(values.friendsOpenAfterHours),
    is_public: values.isPublic,
  };

  if (values.selectedClubId) {
    payload.club_id = values.selectedClubId;
  } else if (values.city.trim()) {
    payload.city = values.city.trim();
  }

  const trimmedVenue = values.venue.trim();
  const baseDefaultLabel = getLocationLabel(values.baseDefaultLocation);
  if (trimmedVenue) {
    if (values.baseDefaultLocation && trimmedVenue === baseDefaultLabel) {
      payload.location = values.baseDefaultLocation;
    } else {
      payload.location = { title: trimmedVenue, address: "" };
    }
    const { venueSetting, venueHint, venueAddress } = values;
    payload.location = { ...payload.location };
    if (venueSetting) payload.location.setting = venueSetting;
    if (venueHint?.trim()) payload.location.hint = venueHint.trim();
    if (venueAddress?.trim() && !values.baseDefaultLocation) payload.location.address = venueAddress.trim();
  }

  return { ok: true, payload };
}
