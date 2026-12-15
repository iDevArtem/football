// frontend/src/utils/pwa.ts

interface NavigatorWithStandalone extends Navigator {
  standalone?: boolean;
}

export function isStandalonePwa(win?: Window): boolean {
  const target = win ?? (typeof window !== "undefined" ? window : undefined);
  if (!target) return false;
  const mediaStandalone =
    typeof target.matchMedia === "function" &&
    target.matchMedia("(display-mode: standalone)").matches;
  const iosStandalone =
    (target.navigator as NavigatorWithStandalone | undefined)?.standalone ===
    true;
  return Boolean(mediaStandalone || iosStandalone);
}

export function isIosDevice(nav?: Navigator): boolean {
  const target =
    nav ?? (typeof navigator !== "undefined" ? navigator : undefined);
  if (!target) return false;
  const ua = target.userAgent || "";
  const isClassicIos = /iPad|iPhone|iPod/i.test(ua);
  const isIpadOs =
    target.platform === "MacIntel" &&
    typeof target.maxTouchPoints === "number" &&
    target.maxTouchPoints > 1;
  return isClassicIos || isIpadOs;
}

function isCoarsePointer(): boolean {
  if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
    return false;
  }
  return window.matchMedia("(pointer: coarse)").matches;
}

export function toTelegramNativeUrl(httpsUrl: string): string | null {
  try {
    const parsed = new URL(httpsUrl);
    const host = parsed.hostname.toLowerCase();
    if (host !== "t.me" && host !== "telegram.me") {
      return null;
    }

    const segments = parsed.pathname.split("/").filter(Boolean);
    if (segments.length === 0) {
      return null;
    }

    if (segments[0] === "share" && segments[1] === "url") {
      const qs = parsed.searchParams.toString();
      return qs ? `tg://msg_url?${qs}` : "tg://msg_url";
    }

    if (segments[0].startsWith("+") && segments.length === 1) {
      const invite = segments[0].slice(1);
      return invite ? `tg://join?invite=${encodeURIComponent(invite)}` : null;
    }

    if (segments[0] === "joinchat" && segments.length === 2 && segments[1]) {
      return `tg://join?invite=${encodeURIComponent(segments[1])}`;
    }

    if (segments.length > 1) {
      return null;
    }

    const domain = segments[0].replace(/^@/, "");
    if (!domain) return null;

    const params = new URLSearchParams();
    params.set("domain", domain);
    parsed.searchParams.forEach((value, key) => {
      if (key.toLowerCase() !== "domain") {
        params.set(key, value);
      }
    });
    return `tg://resolve?${params.toString()}`;
  } catch {
    return null;
  }
}

export interface OpenTelegramLinkOptions {
  openTelegramLink?: (url: string) => void;
  isTma?: boolean;
}

function getTelegramWebApp(): {
  initData?: string;
  openTelegramLink?: (url: string) => void;
} | null {
  if (typeof window === "undefined") return null;
  const tg = (window as unknown as { Telegram?: { WebApp?: { initData?: string; openTelegramLink?: (url: string) => void } } }).Telegram?.WebApp;
  if (tg && tg.initData && tg.initData.length > 0) {
    return tg;
  }
  return null;
}

export function openTelegramLink(
  httpsUrl: string,
  options?: OpenTelegramLinkOptions
): void {
  if (options?.isTma && options.openTelegramLink) {
    options.openTelegramLink(httpsUrl);
    return;
  }

  const tgWebApp = getTelegramWebApp();
  if (tgWebApp && typeof tgWebApp.openTelegramLink === "function") {
    tgWebApp.openTelegramLink(httpsUrl);
    return;
  }

  if (isStandalonePwa()) {
    const nativeUrl = toTelegramNativeUrl(httpsUrl);
    if (nativeUrl) {
      window.location.href = nativeUrl;
      return;
    }
  }

  window.open(httpsUrl, "_blank", "noopener,noreferrer");
}

export interface ShareOrOpenTelegramOptions {
  title: string;
  text: string;
  url: string;
  tgShareUrl: string;
  isTma?: boolean;
  copyToClipboard?: (text: string) => Promise<boolean>;
  _env?: {
    standalone?: boolean;
    mobile?: boolean;
    share?: (data: ShareData) => Promise<void>;
    openFallback?: (url: string) => void;
  };
}

export async function shareOrOpenTelegram(
  options: ShareOrOpenTelegramOptions
): Promise<"shared" | "copied" | "cancelled" | "opened"> {
  const { title, text, url, tgShareUrl, isTma, copyToClipboard, _env } = options;
  const inTma = isTma ?? Boolean(getTelegramWebApp());
  const standalone = _env?.standalone ?? isStandalonePwa();
  const mobile = _env?.mobile ?? isCoarsePointer();
  const shareFn =
    _env && "share" in _env
      ? _env.share
      : typeof navigator !== "undefined" &&
          typeof navigator.share === "function"
        ? (data: ShareData) => navigator.share(data)
        : undefined;

  if (!inTma && shareFn && (standalone || mobile)) {
    try {
      await shareFn({ title, text, url });
      return "shared";
    } catch (err: unknown) {
      const name =
        err && typeof err === "object" && "name" in err
          ? String((err as { name?: unknown }).name)
          : "";
      if (name === "AbortError") {
        return "cancelled";
      }
    }
  }

  if (!inTma && standalone && copyToClipboard) {
    const copied = await copyToClipboard(url);
    if (copied) {
      return "copied";
    }
  }

  if (_env?.openFallback) {
    _env.openFallback(tgShareUrl);
  } else {
    openTelegramLink(tgShareUrl);
  }
  return "opened";
}

export function toAppleMapsUrl(
  mapsUrl: string,
  addressQuery?: string
): string | null {
  const trimmedAddress = addressQuery?.trim();
  if (trimmedAddress) {
    return `maps://?q=${encodeURIComponent(trimmedAddress)}`;
  }

  try {
    const parsed = new URL(mapsUrl);
    const query =
      parsed.searchParams.get("query")?.trim() ||
      parsed.searchParams.get("q")?.trim();
    if (query) {
      return `maps://?q=${encodeURIComponent(query)}`;
    }
  } catch {
    return null;
  }

  return null;
}

export function openMapsLocation(mapsUrl: string, addressQuery?: string): void {
  if (isStandalonePwa() && isIosDevice()) {
    const appleUrl = toAppleMapsUrl(mapsUrl, addressQuery);
    if (appleUrl) {
      window.location.href = appleUrl;
      return;
    }
  }

  window.open(mapsUrl, "_blank", "noopener,noreferrer");
}
