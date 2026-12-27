import { useEffect, useState } from "react";
import { apiRequest } from "../api/client";
import type { User } from "../types/domain";
import { useAuth } from "./useAuth";

type DefaultKey = "default_location" | "default_payment_details";

// /auth/me omits private defaults. Keep only the requested part, never in the global auth state.
export function useProfileDefault<K extends DefaultKey>(field: K, enabled = true) {
  const id = useAuth().user?.id;
  const [attempt, setAttempt] = useState(0);
  const key = enabled && id ? [id, field, attempt].join(":") : null;
  const [result, setResult] = useState<{ key: string; value?: User[K]; failed?: boolean }>();
  useEffect(() => {
    if (!key) {
      setResult(undefined);
      return;
    }
    const controller = new AbortController();
    apiRequest<User>("/users/me/profile", { signal: controller.signal, cache: "no-store" }).then(
      (profile) => {
        if (!controller.signal.aborted) setResult({ key, value: profile[field] });
      },
      () => {
        if (!controller.signal.aborted) setResult({ key, failed: true });
      },
    );
    return () => controller.abort();
  }, [key, field]);
  const current = key && result?.key === key ? result : undefined;
  return {
    value: current?.value,
    loading: !!key && !current,
    failed: current?.failed,
    retry: () => setAttempt((n) => n + 1),
    saved: (profile: User) => {
      if (key) setResult({ key, value: profile[field] });
    },
  };
}
