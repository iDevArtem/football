// frontend/src/utils/dates.ts

/**
 * Parse an ISO-8601 timestamp treating timezone-less strings as UTC.
 * Returns null for invalid or empty inputs.
 */
export function parseUtcDate(isoString?: string | null): Date | null {
  if (!isoString) return null;
  const trimmed = isoString.trim();
  if (!trimmed) return null;
  const hasTimezone = /(?:Z|[+-]\d{2}:\d{2}|[+-]\d{4})$/i.test(trimmed);
  const normalized = hasTimezone ? trimmed : `${trimmed}Z`;
  const d = new Date(normalized);
  return Number.isNaN(d.getTime()) ? null : d;
}

// Match details follow the device clock. The public schedule has its own Kyiv calendar.
export function formatMatchWhen(startAt: string, durationMinutes: number, now = new Date()) {
  const date = parseUtcDate(startAt);
  const duration = `${durationMinutes} мин`;
  if (!date) return { time: "--:--", dayLabel: "Дата уточняется", subLabel: duration };

  const time = date.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  const raw = date.toLocaleDateString("ru-RU", { weekday: "short", day: "numeric", month: "short" })
    .replace(/\.$/, "");
  const shortDate = raw.charAt(0).toUpperCase() + raw.slice(1);
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const start = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  const days = Math.round((start.getTime() - today.getTime()) / 86_400_000);
  const relative = days === 0 ? "Сегодня" : days === 1 ? "Завтра" : "";
  return {
    time,
    dayLabel: relative || shortDate,
    subLabel: relative ? `${shortDate} · ${duration}` : duration,
  };
}
