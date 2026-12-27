import { hasPendingWrites } from "../api/client.ts";
import { isEntryPath } from "../components/entry/entry.ts";
import { watchGameData } from "../utils/gameRefresh.ts";
import { getTelegramWebApp } from "../utils/pwa.ts";

const lastReload = "football:last-update";
const interval = 60_000;

export function appVersion() {
  return document.querySelector<HTMLMetaElement>('meta[name="app-version"]')?.content;
}

// Some workflows keep choices entirely in React state between steps.
export function protectedScreen({ pathname, search }: Pick<Location, "pathname" | "search">) {
  const path = pathname.replace(/\/$/, "").toLowerCase();
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  return isEntryPath(path) || path.startsWith("/invite/") ||
    path === "/games/new" || path === "/cabinet/profile/edit" || path === "/cabinet/profile/votes" ||
    (path !== "/cabinet/games/history" && /^\/cabinet\/(live|games\/[^/]+|clubs\/[^/]+)(\/|$)/.test(path)) ||
    (path === "/cabinet/community" && (tab === "new" || tab === "settings")) ||
    (path === "/cabinet/profile" && ["personal", "location", "coach"].includes(tab ?? "")) ||
    (!path && params.get("mode") === "demo");
}

export function registerPwa(): void {
  const version = appVersion();
  if (!version) return; // Vite dev server

  // Native registration keeps the old scope without the plugin's unconditional
  // reload on activation. Version checks also work in WebViews without workers.
  async function registerWorker() {
    try {
      return await navigator.serviceWorker?.register("/sw.js", { scope: "/", updateViaCache: "none" });
    } catch {
      // Storage can be blocked by the embedding browser.
      return undefined;
    }
  }
  const worker = registerWorker();

  const tg = getTelegramWebApp();
  const edited = new WeakSet<Element>();
  function rememberEdit(event: Event) {
    if (event.target instanceof Element) edited.add(event.target);
  }
  document.addEventListener("input", rememberEdit, true);
  document.addEventListener("change", rememberEdit, true);

  let reloading = false;
  let chunkFailed = false;
  function reloadIfSafe() {
    if (reloading || document.hidden || !navigator.onLine || tg?.isActive === false || hasPendingWrites()) return;
    const unmounted = chunkFailed && document.getElementById("root")?.childElementCount === 0;
    if ((!unmounted && protectedScreen(location)) || document.querySelector(
      'dialog[open], [role="dialog"], form, [contenteditable="true"], input:focus, select:focus, textarea:focus'
    )) return;
    for (const field of document.querySelectorAll("input, select, textarea")) {
      if (edited.has(field)) return;
    }

    // Avoid a reload loop while different replicas are switching releases.
    try {
      const now = Date.now();
      const previous = Number(sessionStorage.getItem(lastReload));
      if (previous > 0 && now >= previous && now - previous < interval) return;
      sessionStorage.setItem(lastReload, String(now));
    } catch {
      if (performance.now() < interval) return;
    }
    reloading = true;
    location.reload();
  }

  const watcher = watchGameData(
    async signal => {
      const timeout = typeof AbortSignal.any === "function"
        ? AbortSignal.any([signal, AbortSignal.timeout(15_000)])
        : signal;
      const response = await fetch("/version.json", { cache: "no-store", signal: timeout });
      if (!response.ok) return null;
      const data = await response.json();
      return typeof data?.version === "string" && /^[a-f0-9]{12}$/.test(data.version) ? data.version : null;
    },
    latest => {
      if (latest && latest !== version) {
        void worker.then(registration => registration?.update()).catch(() => {});
        reloadIfSafe();
      }
    },
    () => {}, // Keep the current screen during transient outages.
    interval,
    tg,
  );

  // An old tab can request a lazy chunk already removed by the next release.
  // Only reload after confirming the version changed, never on a network error alone.
  window.addEventListener("vite:preloadError", () => {
    chunkFailed = true;
    void watcher.refresh();
  });
}
