// frontend/src/utils/createGame.ts
import type { ClubLocation } from "../types/domain";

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
  loc?: { title?: string | null; address?: string | null } | null
): string {
  if (!loc) return "";
  return loc.title?.trim() || loc.address?.trim() || "";
}

export function inferFormatFromMaxPlayers(maxPlayers: number): {
  teamsCount: number;
  playersPerTeam: number;
} {
  if (maxPlayers === 15) {
    return { teamsCount: 3, playersPerTeam: 5 };
  }
  if (maxPlayers % 2 === 0 && maxPlayers / 2 >= 2 && maxPlayers / 2 <= 15) {
    return { teamsCount: 2, playersPerTeam: maxPlayers / 2 };
  }
  if (maxPlayers % 3 === 0 && maxPlayers / 3 >= 2 && maxPlayers / 3 <= 15) {
    return { teamsCount: 3, playersPerTeam: maxPlayers / 3 };
  }
  return {
    teamsCount: 2,
    playersPerTeam: Math.max(2, Math.min(15, Math.floor(maxPlayers / 2))),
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

  const totalRent = Math.max(0, Math.round((rate * duration) / 60));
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

export function validateCreateGameForm(
  values: CreateGameFormValues,
  nowMs: number = Date.now()
): ValidateCreateGameResult {
  const trimmedTitle = values.title.trim();
  if (!trimmedTitle) {
    return { ok: false, error: "Введите название игры" };
  }

  if (!values.date || !values.time) {
    return { ok: false, error: "Укажите дату и время начала матча" };
  }

  const startDate = new Date(`${values.date}T${values.time}:00`);
  if (Number.isNaN(startDate.getTime())) {
    return { ok: false, error: "Некорректная дата или время" };
  }

  if (startDate.getTime() <= nowMs) {
    return { ok: false, error: "Нельзя создать игру в прошлом" };
  }

  const parsedTeamsCount = Number(values.teamsCount);
  const parsedPlayersPerTeam = Number(values.playersPerTeam);
  const parsedMaxPlayers = Number(values.maxPlayers);
  const parsedHourlyRate = Number(values.hourlyRate);
  const parsedDuration = Number(values.durationMinutes);
  const parsedFriendsHours = Number(values.friendsOpenAfterHours);

  if (
    !Number.isInteger(parsedTeamsCount) ||
    parsedTeamsCount < 2 ||
    parsedTeamsCount > 10
  ) {
    return {
      ok: false,
      error: "Количество команд должно быть целым числом от 2 до 10",
    };
  }
  if (
    !Number.isInteger(parsedPlayersPerTeam) ||
    parsedPlayersPerTeam < 2 ||
    parsedPlayersPerTeam > 15
  ) {
    return {
      ok: false,
      error: "Игроков в команде должно быть целым числом от 2 до 15",
    };
  }
  if (
    !Number.isInteger(parsedMaxPlayers) ||
    parsedMaxPlayers < 2 ||
    parsedMaxPlayers > 60
  ) {
    return {
      ok: false,
      error: "Лимит игроков должен быть целым числом от 2 до 60",
    };
  }
  if (
    values.hourlyRate.trim() === "" ||
    !Number.isInteger(parsedHourlyRate) ||
    parsedHourlyRate < 0 ||
    parsedHourlyRate > 100000
  ) {
    return {
      ok: false,
      error: "Ставка за час должна быть целым числом от 0 до 100000",
    };
  }
  if (
    !Number.isInteger(parsedDuration) ||
    parsedDuration < 15 ||
    parsedDuration > 480
  ) {
    return {
      ok: false,
      error: "Длительность должна быть от 15 до 480 минут",
    };
  }
  if (
    values.friendsOpenAfterHours.trim() === "" ||
    !Number.isInteger(parsedFriendsHours) ||
    parsedFriendsHours < 0 ||
    parsedFriendsHours > 168
  ) {
    return {
      ok: false,
      error: "Задержка открытия друзей должна быть от 0 до 168 часов",
    };
  }

  const payload: CreateGamePayload = {
    title: trimmedTitle,
    start_at: startDate.toISOString(),
    teams_count: parsedTeamsCount,
    players_per_team: parsedPlayersPerTeam,
    max_players: parsedMaxPlayers,
    hourly_rate: parsedHourlyRate,
    duration_minutes: parsedDuration,
    friends_open_after_hours: parsedFriendsHours,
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
