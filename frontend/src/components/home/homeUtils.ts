import type { GameParticipant, GameSummary } from "../../types/domain";
import { parseUtcDate } from "../../utils/dates";

export type HeroVariant = 1 | 2 | 3;
export type HomeDateFilter = "all" | "today" | "tomorrow" | "weekend";

export const HERO_STORAGE_KEY = "football_home_hero_variant";

export const HERO_VIEWS: readonly {
  id: HeroVariant;
  label: string;
  kicker: string;
  titleLine1: string;
  titleLine2: string;
}[] = [
  {
    id: 1,
    label: "Твоя карьера",
    kicker: "Профиль игрока",
    titleLine1: "Твоя",
    titleLine2: "карьера",
  },
  {
    id: 2,
    label: "День матча",
    kicker: "Футбол 5×5",
    titleLine1: "День",
    titleLine2: "матча",
  },
  {
    id: 3,
    label: "Твоя команда",
    kicker: "Клубный режим",
    titleLine1: "Твоя",
    titleLine2: "команда",
  },
];

export const HOME_DATE_TABS: readonly { key: HomeDateFilter; label: string }[] = [
  { key: "all", label: "Все даты" },
  { key: "today", label: "Сегодня" },
  { key: "tomorrow", label: "Завтра" },
  { key: "weekend", label: "Выходные" },
];

export const KYIV_TIMEZONE = "Europe/Kyiv";

export function readStoredHeroVariant(): HeroVariant {
  try {
    const raw = localStorage.getItem(HERO_STORAGE_KEY);
    if (raw === "2") return 2;
    if (raw === "3") return 3;
  } catch {
    // Ignore storage access failures in restricted WebViews
  }
  return 1;
}

export function saveHeroVariant(variant: HeroVariant): void {
  try {
    localStorage.setItem(HERO_STORAGE_KEY, String(variant));
  } catch {
    // Ignore storage access failures
  }
}

interface KyivDateParts {
  year: number;
  month: number;
  day: number;
  weekday: string;
}

function getKyivDateParts(date: Date): KyivDateParts {
  const formatter = new Intl.DateTimeFormat("en-US", {
    timeZone: KYIV_TIMEZONE,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    weekday: "short",
  });
  const parts = formatter.formatToParts(date);
  const byType: Record<string, string> = {};
  for (const part of parts) {
    byType[part.type] = part.value;
  }
  return {
    year: Number(byType.year),
    month: Number(byType.month),
    day: Number(byType.day),
    weekday: byType.weekday || "",
  };
}

export function getKyivDayDiff(target: Date, now: Date = new Date()): number {
  const t = getKyivDateParts(target);
  const n = getKyivDateParts(now);
  const targetUtcDay = Date.UTC(t.year, t.month - 1, t.day);
  const nowUtcDay = Date.UTC(n.year, n.month - 1, n.day);
  return Math.round((targetUtcDay - nowUtcDay) / 86_400_000);
}

export function isKyivWeekend(date: Date): boolean {
  const { weekday } = getKyivDateParts(date);
  return weekday === "Sat" || weekday === "Sun";
}

function formatKyivShortDate(date: Date): string {
  const raw = date
    .toLocaleDateString("ru-RU", {
      timeZone: KYIV_TIMEZONE,
      weekday: "short",
      day: "numeric",
      month: "short",
    })
    .replace(/\.$/, "");
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "";
}

export function formatHomeMatchWhen(
  startAt: string,
  durationMinutes: number
): { time: string; dayLabel: string; durationLabel: string } {
  const dt = parseUtcDate(startAt);
  if (!dt) {
    return {
      time: "--:--",
      dayLabel: "Дата уточняется",
      durationLabel: `${durationMinutes} мин`,
    };
  }

  const time = dt.toLocaleTimeString("ru-RU", {
    timeZone: KYIV_TIMEZONE,
    hour: "2-digit",
    minute: "2-digit",
  });

  const diffDays = getKyivDayDiff(dt);
  const dayLabel =
    diffDays === 0
      ? "Сегодня"
      : diffDays === 1
        ? "Завтра"
        : formatKyivShortDate(dt);

  return {
    time,
    dayLabel,
    durationLabel: `${durationMinutes} мин`,
  };
}

export function sortGamesByStartAt(games: GameSummary[]): GameSummary[] {
  return [...games].sort((a, b) => {
    const da = parseUtcDate(a.start_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    const db = parseUtcDate(b.start_at)?.getTime() ?? Number.MAX_SAFE_INTEGER;
    return da - db;
  });
}

export function getMatchVenue(game: GameSummary): string {
  return (
    game.location?.title?.trim() ||
    game.location?.address?.trim() ||
    game.city?.trim() ||
    "Площадка не указана"
  );
}

const OPEN_REGISTRATION_STATUSES = new Set([
  "registration_open",
  "friends_allowed",
  "full",
]);

export function getHomeMatchCta(
  game: GameSummary,
  currentUserId: string | null
): { label: string; isFull: boolean; isJoined: boolean; isReserve: boolean } {
  const activeRoster = (game.participants ?? []).filter(
    (p) => p.status === "confirmed" || p.status === "reserve"
  );
  const myEntry = currentUserId
    ? activeRoster.find((p) => p.user_id === currentUserId)
    : undefined;

  const isJoined = Boolean(myEntry);
  const isReserve = myEntry?.status === "reserve";
  const isRegistrationOpen = OPEN_REGISTRATION_STATUSES.has(game.status);
  const isFull =
    game.status === "full" || game.confirmed_count >= game.max_players;

  if (game.status === "payment_collection") {
    return { label: "К оплате", isFull, isJoined, isReserve };
  }
  if (!isRegistrationOpen) {
    return { label: "Открыть", isFull, isJoined, isReserve };
  }
  if (isJoined) {
    return {
      label: isReserve ? "Вы в резерве" : "Вы в игре",
      isFull,
      isJoined,
      isReserve,
    };
  }
  return {
    label: isFull ? "В резерв" : "В игру",
    isFull,
    isJoined,
    isReserve,
  };
}

export function isPubliclyVisiblePlayer(participant: GameParticipant): boolean {
  return (
    !participant.is_masked &&
    participant.type === "player" &&
    Boolean(participant.user_id)
  );
}

export function prefersReducedMotion(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(prefers-reduced-motion: reduce)").matches
  );
}

export function supportsFinePointerHover(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !prefersReducedMotion()
  );
}
