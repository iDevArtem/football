import type { User } from "../../types/domain";

export const sections = [
  ["account", "Доступ"],
  ["notifications", "Уведомления"],
  ["personal", "Реквизиты"],
  ["location", "Домашняя площадка"],
] as const;
export type AccountTab = (typeof sections)[number][0] | "coach" | "work";

export function accountSection(value: string | null): AccountTab | null {
  return value === "coach" || value === "work" ? value : (sections.find(([key]) => key === value)?.[0] ?? null);
}

export function loginOptions({ providers, username, email }: Pick<User, "providers" | "username" | "email">) {
  const password = providers.password && !!(username || email);
  const methods = [password, providers.google, providers.telegram].filter(Boolean).length;
  return {
    isSoleLoginMethod: methods <= 1,
    canUnlinkEmail: !!email && !!(username ? password : providers.google || providers.telegram),
  };
}

export function formatCardInput(raw: string) {
  return (
    raw
      .replace(/\D/g, "")
      .match(/.{1,4}/g)
      ?.join(" ") ?? ""
  );
}

export function maskedCard(raw: string) {
  const digits = raw.replace(/\D/g, "");
  return digits.length > 4 ? "••••  ••••  ••••  " + digits.slice(-4) : "••••";
}

export function fieldCoordinates(latitude: string, longitude: string) {
  if (!latitude.trim() || !longitude.trim()) return null;
  const lat = Number(latitude),
    lng = Number(longitude);
  if (!Number.isFinite(lat) || !Number.isFinite(lng) || Math.abs(lat) > 90 || Math.abs(lng) > 180)
    return null;
  return { latitude: lat, longitude: lng };
}
