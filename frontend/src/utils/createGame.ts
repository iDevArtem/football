// frontend/src/utils/createGame.ts
import type { ClubLocation, FieldLimits } from "../types/domain";
import type { Call, Me } from "../types/community";

export const FORMAT_PRESETS = [5, 6, 7, 8, 11] as const;

export function canCreateFromCall(row: Call | undefined, me?: Me, now = Date.now()): boolean {
  return !!(row?.mine && !row.linked && ["open", "filled"].includes(row.state) &&
    row.start > now && (!row.club_id || me?.clubs.some(c => c.id === row.club_id && c.manage)));
}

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

export const gameSteps = ["organizer", "place", "schedule", "format", "terms"] as const;
export type GameStep = (typeof gameSteps)[number];

export function gameStepError(
  step: GameStep,
  values: CreateGameFormValues,
  limits: FieldLimits,
  nowMs = Date.now(),
): string | undefined {
  if (step === "organizer") {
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
    if (!values.date || !values.time) return "Укажите дату и время начала матча";
    const start = new Date(`${values.date}T${values.time}:00`);
    if (
      Number.isNaN(start.getTime()) ||
      start.toLocaleDateString("sv-SE") !== values.date ||
      start.toTimeString().slice(0, 5) !== values.time
    )
      return "Некорректная дата или время";
    if (start.getTime() <= nowMs) return "Нельзя создать игру в прошлом";
  }
  const fields = [
    [
      "format",
      values.teamsCount,
      limits.min_teams,
      limits.max_teams,
      "Количество команд должно быть целым числом",
      "",
    ],
    [
      "format",
      values.playersPerTeam,
      limits.min_players_per_team,
      limits.max_players_per_team,
      "Игроков в команде должно быть целым числом",
      "",
    ],
    [
      "format",
      values.maxPlayers,
      limits.min_players,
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

  const payload: CreateGamePayload = {
    title: values.title.trim(),
    start_at: new Date(`${values.date}T${values.time}:00`).toISOString(),
    teams_count: Number(values.teamsCount),
    players_per_team: Number(values.playersPerTeam),
    max_players: Number(values.maxPlayers),
    hourly_rate: Number(values.hourlyRate),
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
  }

  return { ok: true, payload };
}
