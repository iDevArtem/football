// frontend/src/hooks/useTelegram.ts
import { useCallback, useMemo } from "react";
import { getTelegramWebApp } from "../utils/pwa";

export function useTelegram() {
  const tg = getTelegramWebApp();

  const hapticImpact = useCallback(
    (style: "light" | "medium" | "heavy" | "rigid" | "soft" = "medium") => {
      try {
        if (tg?.isVersionAtLeast("6.1")) tg.HapticFeedback.impactOccurred(style);
      } catch {}
    },
    [tg]
  );

  const hapticNotification = useCallback(
    (type: "error" | "success" | "warning" = "success") => {
      try {
        if (tg?.isVersionAtLeast("6.1")) tg.HapticFeedback.notificationOccurred(type);
      } catch {}
    },
    [tg]
  );

  const isTma = Boolean(tg);

  const startParam: string | null = useMemo(() => {
    if (tg?.initDataUnsafe?.start_param) {
      return String(tg.initDataUnsafe.start_param);
    }
    if (typeof window !== "undefined") {
      return new URLSearchParams(window.location.search).get("tgWebAppStartParam");
    }
    return null;
  }, [tg]);

  const switchInlineQuery = useCallback(
    (query: string, chatTypes: Parameters<WebApp["switchInlineQuery"]>[1] = ["groups", "users"]): boolean => {
      if (tg?.isVersionAtLeast("6.6")) {
        try {
          tg.switchInlineQuery(query, chatTypes);
          return true;
        } catch {
          return false;
        }
      }
      return false;
    },
    [tg]
  );

  const showConfirm = useCallback(
    (message: string): Promise<boolean> => {
      if (tg?.isVersionAtLeast("6.2")) {
        return new Promise((resolve) => {
          try {
            tg.showConfirm(message, (ok: boolean) => resolve(Boolean(ok)));
          } catch {
            resolve(window.confirm(message));
          }
        });
      }
      return Promise.resolve(window.confirm(message));
    },
    [tg]
  );

  return {
    tg,
    isTma,
    initData: tg?.initData || "",
    initDataUnsafe: tg?.initDataUnsafe || null,
    startParam,
    switchInlineQuery,
    showConfirm,
    hapticImpact,
    hapticNotification,
    themeParams: tg?.themeParams || {},
  };
}
