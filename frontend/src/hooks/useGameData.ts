import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../api/client";
import { loadPublicGames } from "../api/publicGames";
import { staleDelay, watchGameData } from "../utils/gameRefresh";
import { getTelegramWebApp } from "../utils/pwa";
import { useAuth } from "./useAuth";

interface Snapshot<T> {
  key: string;
  data?: T;
  updatedAt?: number;
  stale?: string;
  error?: string;
  errorStatus?: number;
}

export function useGameData<T>(
  path: string | null,
  interval: number | ((data: T) => number) = 20_000,
  load?: (signal: AbortSignal) => Promise<T>,
) {
  const { user, loading: authLoading } = useAuth();
  const key = path && !authLoading ? JSON.stringify([user?.id, path]) : null;
  const [snapshot, setSnapshot] = useState<Snapshot<T> | null>(null);
  const reload = useRef<() => Promise<void>>();

  useEffect(() => {
    setSnapshot(null);
    if (!key || !path) return;
    let latest: T;
    let expiry: number | undefined;
    const watcher = watchGameData(
      load ?? ((signal) => apiRequest<T>(path, { signal, cache: "no-store" })),
      (data) => {
        latest = data;
        const updatedAt = Date.now();
        setSnapshot({ key, data, updatedAt });
        // Expire by age even when the browser pauses polling or a request hangs.
        window.clearTimeout(expiry);
        expiry = window.setTimeout(() => {
          const time = new Date(updatedAt).toLocaleString("ru-RU", {
            day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit",
          });
          setSnapshot(prev => prev?.key === key && prev.updatedAt === updatedAt
            ? { ...prev, stale: "Данные устарели · " + time } : prev);
        }, staleDelay(typeof interval === "function" ? interval(data) : interval));
      },
      (err) => {
        const unavailable = err instanceof ApiError && [401, 403, 404].includes(err.status);
        setSnapshot((prev) => {
          if (!unavailable && prev?.key === key && prev.data !== undefined) return prev;
          return {
            key,
            error: err instanceof Error ? err.message : "Не удалось обновить матчи",
            errorStatus: err instanceof ApiError ? err.status : undefined,
          };
        });
      },
      typeof interval === "function" ? () => latest ? interval(latest) : 5_000 : interval,
      getTelegramWebApp(),
    );
    reload.current = watcher.refresh;
    return () => {
      reload.current = undefined;
      window.clearTimeout(expiry);
      watcher.dispose();
    };
  }, [key, path, interval, load]);

  const refresh = useCallback(async () => { await reload.current?.(); }, []);
  const value = key && snapshot?.key === key ? snapshot : null;
  return {
    data: value?.data,
    updatedAt: value?.updatedAt,
    stale: value?.stale,
    loading: authLoading || Boolean(key && !value),
    error: value?.error,
    errorStatus: value?.errorStatus,
    refresh,
  };
}

export function usePublicGames(enabled = true) {
  const { user } = useAuth();
  const pages = useRef(1);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    pages.current = 1;
    setFailed(false);
  }, [user?.id]);

  const load = useCallback(async (signal: AbortSignal) => {
    try {
      const result = await loadPublicGames(pages.current, signal);
      if (!signal.aborted) setFailed(false);
      return result;
    } catch (error) {
      if (!signal.aborted) setFailed(true);
      throw error;
    }
  }, []);
  const feed = useGameData(enabled ? "/games/public" : null, 20_000, load);
  const more = async () => {
    setBusy(true);
    if (!failed) pages.current++;
    try {
      await feed.refresh();
    } finally {
      setBusy(false);
    }
  };
  return {
    ...feed, data: feed.data?.games, hasMore: feed.data?.hasMore, more, busy,
    moreLabel: busy ? "Загружаем…" : failed ? "Повторить загрузку" : "Показать ещё матчи",
  };
}
