import type { Me } from "../../types/community";

const accountRoutes = ["/login", "/register", "/reset-password", "/verify-email"];
export function isEntryPath(pathname: string) {
  return accountRoutes.includes(pathname.replace(/\/$/, "").toLowerCase());
}

// Only app-relative targets can be resumed. Leave the invite, filters and hash
// of the destination intact, never carry the current reset/verification token.
export function sanitizeNextPath(raw: string | null, fallback = "/") {
  const path = raw?.trim();
  if (!path?.startsWith("/") || path.startsWith("//") || /[\\\u0000-\u001f]/.test(path)) return fallback;
  const url = new URL(path, "https://local.invalid");
  if (url.pathname.startsWith("//") || isEntryPath(url.pathname)) return fallback;
  return path;
}

export function entryLink(path: "/login" | "/register" | "/reset-password", raw: string | null) {
  const target = sanitizeNextPath(raw, "");
  return target ? path + "?next=" + encodeURIComponent(target) : path;
}

export function resumeText(target: string) {
  const { pathname, searchParams } = new URL(target, "https://local.invalid");
  if (pathname.startsWith("/invite/")) return "После входа откроется приглашение в клуб.";
  if (pathname === "/games/new") return "После входа вы сможете создать игру.";
  if (pathname.startsWith("/cabinet/live")) return "После входа откроется табло LIVE.";
  if (/^\/cabinet\/games\/(?!history\/?$|pitch\/?$).+/.test(pathname))
    return "После входа откроется ваш матч.";
  if (pathname === "/" && searchParams.has("entry")) return "После входа откроется карточка на поле.";
  if (pathname === "/cabinet/community" && searchParams.get("tab") === "new")
    return "После входа вы сможете включить статус «Ищу игру».";
  if (pathname === "/training") return "После входа вы вернётесь к тренировкам.";
  if (pathname.startsWith("/venues")) return "После входа вы вернётесь к выбору площадки.";
  return "";
}

export function canIntroduce(me: Pick<Me, "card" | "limited"> | undefined, search: string) {
  return me?.card === null && !me.limited && !search;
}

const dismissed = new Set<string>();
const guideKey = (id: string) => "football_guide_v1:" + id;

export function guideSeen(id: string) {
  if (dismissed.has(id)) return true;
  try {
    return localStorage.getItem(guideKey(id)) === "1";
  } catch {
    return false;
  }
}

export function finishGuide(id: string) {
  dismissed.add(id);
  try {
    localStorage.setItem(guideKey(id), "1");
  } catch {
    // Private storage may be disabled. The in-memory flag lasts for this tab.
  }
}
