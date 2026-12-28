import type { GameParticipant, GameSummary } from "../../types/domain";
import { canRegister, gameRoster } from "../game/lobby.ts";
import { parseUtcDate } from "../../utils/dates.ts";

export type HomeDateFilter = "all" | "today" | "tomorrow" | "weekend";

export const HOME_DATE_TABS: readonly { key: HomeDateFilter; label: string }[] = [
  { key: "all", label: "Все даты" },
  { key: "today", label: "Сегодня" },
  { key: "tomorrow", label: "Завтра" },
  { key: "weekend", label: "Выходные" },
];

export const KYIV_TIMEZONE = "Europe/Kyiv";

interface KyivDateParts {
  year: number;
  month: number;
  day: number;
  weekday: string;
}

const dayParts = new Intl.DateTimeFormat("en-US", {
  timeZone: KYIV_TIMEZONE,
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  weekday: "short",
});
const shortDay = new Intl.DateTimeFormat("ru-RU", {
  timeZone: KYIV_TIMEZONE,
  weekday: "short",
  day: "numeric",
  month: "short",
});
const shortTime = new Intl.DateTimeFormat("ru-RU", {
  timeZone: KYIV_TIMEZONE,
  hour: "2-digit",
  minute: "2-digit",
});

function getKyivDateParts(date: Date): KyivDateParts {
  const parts = dayParts.formatToParts(date);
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
  const raw = shortDay.format(date).replace(/\.$/, "");
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "";
}

export function formatHomeMatchWhen(
  startAt: string,
  durationMinutes: number,
  now: Date = new Date(),
): { time: string; dayLabel: string; durationLabel: string } {
  const dt = parseUtcDate(startAt);
  if (!dt) {
    return {
      time: "--:--",
      dayLabel: "Дата уточняется",
      durationLabel: `${durationMinutes} мин`,
    };
  }

  const time = shortTime.format(dt);
  const diffDays = getKyivDayDiff(dt, now);
  const dayLabel =
    diffDays === 0
      ? "Сегодня"
      : diffDays === 1
        ? "Завтра"
        : diffDays === -1
          ? "Вчера"
          : formatKyivShortDate(dt);

  return {
    time,
    dayLabel,
    durationLabel: `${durationMinutes} мин`,
  };
}

export function sortGamesByStartAt<T extends Pick<GameSummary, "id" | "start_at" | "status">>(
  games: T[],
  now = Date.now(),
): T[] {
  const current = (game: T, time: number) =>
    game.status === "game_started" ||
    (time > now && !["closed", "finished", "payment_collection"].includes(game.status));
  return [...games].sort((a, b) => {
    const da = parseUtcDate(a.start_at)?.getTime() ?? 0;
    const db = parseUtcDate(b.start_at)?.getTime() ?? 0;
    const first = current(a, da);
    if (first !== current(b, db)) return first ? -1 : 1;
    return (first ? 1 : -1) * (da - db || a.id.localeCompare(b.id));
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

export function personalPaymentLabel(bill: GameSummary["my_payment"]) {
  if (!bill) return;
  const money = (minor: number) =>
    (minor / 100).toLocaleString("ru-RU", { minimumFractionDigits: minor % 100 ? 2 : 0 }) + " ₴";
  const parts = [];
  if (bill.debt) parts.push("Осталось " + money(bill.debt));
  if (bill.refund_due) parts.push("К возврату " + money(bill.refund_due));
  return parts.join(" · ") || "Оплачено";
}

export function getHomeMatchCta(
  game: GameSummary,
  currentUserId: string | null,
  now = Date.now(),
): { label: string; isFull: boolean; isJoined: boolean; isReserve: boolean } {
  const { mine: myEntry } = gameRoster(game, currentUserId);
  const isJoined = Boolean(myEntry);
  const isReserve = myEntry?.status === "reserve";
  const isRegistrationOpen = canRegister(game, now);
  const isFull = game.status === "full" || game.confirmed_count >= game.max_players;

  if (game.status === "payment_collection") {
    const label = game.can_manage ? "Управлять сбором" : personalPaymentLabel(game.my_payment) || "Сбор открыт";
    return { label, isFull, isJoined, isReserve };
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
    label: !isRegistrationOpen ? "Открыть" : isFull ? "В резерв" : "В игру",
    isFull,
    isJoined,
    isReserve,
  };
}

export function isPubliclyVisiblePlayer(participant: GameParticipant): boolean {
  return !participant.is_masked && participant.type === "player" && Boolean(participant.user_id);
}

export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
}

export function supportsFinePointerHover(): boolean {
  return (
    typeof window !== "undefined" &&
    window.matchMedia("(hover: hover) and (pointer: fine)").matches &&
    !prefersReducedMotion()
  );
}
