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
