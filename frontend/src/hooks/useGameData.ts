import { useCallback, useEffect, useRef, useState } from "react";
import { ApiError, apiRequest } from "../api/client";
import { watchGameData } from "../utils/gameRefresh";
import { getTelegramWebApp } from "../utils/pwa";
import { useAuth } from "./useAuth";

interface Snapshot<T> {
  key: string;
  data?: T;
  error?: string;
}

export function useGameData<T>(path: string | null, interval = 20_000) {
  const { user, loading: authLoading } = useAuth();
  const key = path && !authLoading ? JSON.stringify([user?.id, path]) : null;
  const [snapshot, setSnapshot] = useState<Snapshot<T> | null>(null);
  const reload = useRef<() => Promise<void>>();

  useEffect(() => {
    setSnapshot(null);
    if (!key || !path) return;
    const watcher = watchGameData(
      (signal) => apiRequest<T>(path, { signal, cache: "no-store" }),
      (data) => setSnapshot({ key, data }),
      (err) => {
        const unavailable = err instanceof ApiError && [401, 403, 404].includes(err.status);
        setSnapshot((prev) => {
          if (!unavailable && prev?.key === key && prev.data !== undefined) return prev;
          return { key, error: err instanceof Error ? err.message : "Не удалось обновить матчи" };
        });
      },
      interval,
      getTelegramWebApp(),
    );
    reload.current = watcher.refresh;
    return () => {
      reload.current = undefined;
      watcher.dispose();
    };
  }, [key, path, interval]);

  const refresh = useCallback(async () => { await reload.current?.(); }, []);
  const value = key && snapshot?.key === key ? snapshot : null;
  return {
    data: value?.data,
    loading: authLoading || Boolean(key && !value),
    error: value?.error,
    refresh,
  };
}
