// Telegram 8.0 lifecycle events are missing from the installed WebApp types.
declare global {
  interface WebApp {
    readonly isActive?: boolean;
    onEvent(event: "activated" | "deactivated", handler: () => void): void;
    offEvent(event: "activated" | "deactivated", handler: () => void): void;
  }
}

export function staleDelay(interval: number) {
  return Math.max(30_000, interval * 2);
}

export function watchGameData<T>(
  load: (signal: AbortSignal) => Promise<T>,
  receive: (data: T) => void,
  fail: (error: unknown) => void,
  interval: number | (() => number),
  tg?: WebApp | null,
) {
  const miniApp = tg?.isVersionAtLeast("8.0") ? tg : null;
  let active = miniApp?.isActive !== false;
  let timer: number | undefined;
  let current: AbortController | undefined;
  let disposed = false;

  function visible() {
    return !disposed && active && !document.hidden && navigator.onLine !== false;
  }

  function pause() {
    window.clearTimeout(timer);
    current?.abort();
    current = undefined;
  }

  async function refresh() {
    pause();
    if (!visible()) return;
    const request = new AbortController();
    current = request;
    try {
      const data = await load(request.signal);
      if (request === current) receive(data);
    } catch (err) {
      if (request === current) fail(err);
    } finally {
      if (request === current) {
        current = undefined;
        if (visible()) timer = window.setTimeout(refresh, typeof interval === "function" ? interval() : interval);
      }
    }
  }

  function resume() {
    if (!visible()) pause();
    else if (!current) void refresh();
  }
  function activate() {
    active = true;
    resume();
  }
  function deactivate() {
    active = false;
    pause();
  }

  document.addEventListener("visibilitychange", resume);
  window.addEventListener("focus", resume);
  window.addEventListener("pageshow", resume);
  window.addEventListener("online", resume);
  window.addEventListener("offline", pause);
  miniApp?.onEvent("activated", activate);
  miniApp?.onEvent("deactivated", deactivate);
  resume();

  return {
    refresh,
    dispose() {
      disposed = true;
      pause();
      document.removeEventListener("visibilitychange", resume);
      window.removeEventListener("focus", resume);
      window.removeEventListener("pageshow", resume);
      window.removeEventListener("online", resume);
      window.removeEventListener("offline", pause);
      miniApp?.offEvent("activated", activate);
      miniApp?.offEvent("deactivated", deactivate);
    },
  };
}
