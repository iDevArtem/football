import { useCallback, useEffect, useRef, useState } from "react";
import { apiRequest } from "../../api/client";

// The workspace is keyed by account and club. Ignore superseded badge and tab requests.
export function useClubData<T>(path: string | null, refreshKey = false) {
  const [data, setData] = useState<T>();
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(Boolean(path));
  const current = useRef<AbortController>();

  const refresh = useCallback(async () => {
    current.current?.abort();
    if (!path) {
      setData(undefined);
      setLoading(false);
      setError("");
      return;
    }
    const controller = new AbortController();
    current.current = controller;
    const { signal } = controller;
    setLoading(true);
    setError("");
    try {
      const value = await apiRequest<T>(path, { signal });
      if (!signal.aborted) setData(value);
    } catch (err) {
      if (!signal.aborted) {
        setError(err instanceof Error && err.message || "Не удалось загрузить данные клуба");
      }
    } finally {
      if (!signal.aborted) setLoading(false);
    }
  }, [path]);

  useEffect(() => {
    void refresh();
    return () => current.current?.abort();
  }, [refresh, refreshKey]);

  function replace(value: T) {
    current.current?.abort();
    setData(value);
    setLoading(false);
    setError("");
  }
  return { data, setData, replace, loading, error, refresh };
}
