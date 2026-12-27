import { useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../api/client";
import type { Live, Revision, LiveSummary, Send } from "../types/live";
import { watchGameData } from "../utils/gameRefresh";
import { accept, anchorTime } from "../utils/liveClock";
import { getTelegramWebApp } from "../utils/pwa";

type Read = Live | (Revision & { unchanged: true });
type Pending = { url: string; body: string };

function denied(error: unknown) {
  return error instanceof ApiError && [401, 403, 404].includes(error.status);
}

async function request<T>(url: string, body?: string, signal?: AbortSignal) {
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener("abort", abort);
  const timeout = window.setTimeout(abort, 8000);
  try {
    return await apiRequest<T>(url, {
      method: body ? "POST" : "GET",
      body,
      cache: "no-store",
      signal: controller.signal,
    });
  } finally {
    window.clearTimeout(timeout);
    signal?.removeEventListener("abort", abort);
  }
}

export function useLiveSession(
  gameId: string,
  summary: LiveSummary,
  visible: boolean,
  refresh: () => Promise<void>,
) {
  const path = "/games/" + gameId + "/live";
  const [live, setLive] = useState<Live | null>(null);
  const current = useRef<Live | null>(null);
  const watcher = useRef<ReturnType<typeof watchGameData>>();
  const [offset, setOffset] = useState(0);
  const [syncTime, setSyncTime] = useState(0);
  const [busy, setBusy] = useState(false);
  const [retry, setRetry] = useState<Pending | null>(null);
  const [message, setMessage] = useState("");
  const [stale, setStale] = useState(!navigator.onLine || !!summary.can_open);
  const lock = useRef(false);
  const generation = useRef(0);
  const lastGoal = useRef(-Infinity);
  const alive = useRef(true);
  const needsRead = useRef(true);

  function hide() {
    current.current = null;
    setLive(null);
    setRetry(null);
    setStale(true);
    setMessage("Нет доступа к табло");
    void refresh();
  }

  function receive(data: Read, start: number) {
    if (!accept(current.current, data)) return;
    const end = performance.now();
    setOffset(anchorTime(data.server_now, start, end));
    setSyncTime(end);
    setStale(!navigator.onLine || document.hidden || getTelegramWebApp()?.isActive === false);
    if (!("unchanged" in data)) {
      const before = current.current?.state;
      current.current = data;
      setLive(data);
      if (before !== data.state && (before || !summary.can_open || summary.state !== data.state))
        void refresh();
    }
  }

  useEffect(() => {
    alive.current = true;
    const tg = getTelegramWebApp();
    const offline = () => {
      needsRead.current = true;
      setStale(true);
    };
    const online = () => {
      if (!current.current && !summary.can_open) setStale(false);
    };
    const hidePage = () => {
      if (document.hidden) offline();
      else online();
    };
    window.addEventListener("offline", offline);
    window.addEventListener("online", online);
    document.addEventListener("visibilitychange", hidePage);
    const mini = tg?.isVersionAtLeast("8.0") ? tg : null;
    mini?.onEvent("deactivated", offline);
    mini?.onEvent("activated", online);
    return () => {
      alive.current = false;
      window.removeEventListener("offline", offline);
      window.removeEventListener("online", online);
      document.removeEventListener("visibilitychange", hidePage);
      mini?.offEvent("deactivated", offline);
      mini?.offEvent("activated", online);
    };
  }, [summary.can_open]);

  useEffect(() => {
    if (!visible || !summary.can_open) return;
    needsRead.current = true;
    setStale(true);
    let failures = 0;
    const poll = watchGameData(
      async (signal) => {
        const before = current.current;
        const query =
          before && !needsRead.current
            ? "?after_version=" + before.version + "&view_revision=" + before.view_revision
            : "";
        const start = performance.now();
        const seq = generation.current;
        return { start, seq, data: await request<Read>(path + query, undefined, signal) };
      },
      ({ data, start, seq }) => {
        if (seq !== generation.current || lock.current) return;
        failures = 0;
        needsRead.current = false;
        receive(data, start);
      },
      (error) => {
        failures++;
        needsRead.current = true;
        if (denied(error)) hide();
        else setStale(true);
      },
      () => Math.min(30000, 2500 * 2 ** failures) + Math.random() * 400,
      getTelegramWebApp(),
    );
    watcher.current = poll;
    return () => {
      poll.dispose();
      watcher.current = undefined;
    };
  }, [visible, path, summary.can_open]);

  async function execute(command: Pending) {
    if (lock.current || !navigator.onLine || !alive.current) return;
    lock.current = true;
    generation.current++;
    setBusy(true);
    setMessage("");
    const start = performance.now();
    try {
      const result = await request<{ snapshot: Live; replayed: boolean }>(command.url, command.body);
      if (!alive.current) return;
      setRetry(null);
      receive(result.snapshot, start);
      if (result.replayed) setMessage("Команда уже учтена. Счёт сверен.");
      return result.snapshot;
    } catch (error) {
      if (!alive.current) return;
      if (denied(error)) {
        hide();
        return;
      }
      if (error instanceof ApiError && error.status < 500 && error.status !== 429) {
        setRetry(null);
        setMessage(error.message);
        if (error.status === 409) {
          setStale(!!current.current);
          void refresh();
        }
      } else {
        setRetry(command);
        setStale(true);
      }
      needsRead.current = true;
      queueMicrotask(() => void watcher.current?.refresh());
    } finally {
      generation.current++;
      lock.current = false;
      setBusy(false);
    }
  }

  const send: Send = async (type, payload = {}) => {
    if (
      lock.current ||
      retry ||
      stale ||
      current.current !== live ||
      document.hidden ||
      getTelegramWebApp()?.isActive === false
    )
      return;
    if (type === "RecordGoal") {
      if (performance.now() - lastGoal.current < 500) return;
      lastGoal.current = performance.now();
    }
    const command_id = Array.from(crypto.getRandomValues(new Uint32Array(4)), (n) =>
      n.toString(16).padStart(8, "0"),
    ).join("");
    const body = live
      ? { command_id, type, payload, session_id: live.session_id, expected_version: live.version }
      : { command_id, expected_roster_key: summary.roster_key };
    return execute({ url: live ? path + "/commands" : path, body: JSON.stringify(body) });
  };
  return {
    live,
    send,
    busy,
    message,
    stale,
    syncTime,
    offset,
    disabled: stale || busy || !!retry,
    reconnect: () => {
      needsRead.current = true;
      void watcher.current?.refresh();
    },
    retry: retry ? () => void execute(retry) : null,
    clear: () => setMessage(""),
  };
}
