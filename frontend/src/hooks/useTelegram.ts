// frontend/src/hooks/useTelegram.ts
import { useCallback, useEffect, useMemo } from "react";

export function useTelegram() {
  const tg = useMemo(() => {
    return typeof window !== "undefined" ? (window as any).Telegram?.WebApp : null;
  }, []);

  useEffect(() => {
    if (tg) {
      try {
        tg.ready();
        tg.expand();
      } catch {
        // ignore
      }
    }
  }, [tg]);

  const hapticImpact = useCallback(
    (style: "light" | "medium" | "heavy" | "rigid" | "soft" = "medium") => {
      try {
        tg?.HapticFeedback?.impactOccurred(style);
      } catch {}
    },
    [tg]
  );

  const hapticNotification = useCallback(
    (type: "error" | "success" | "warning" = "success") => {
      try {
        tg?.HapticFeedback?.notificationOccurred(type);
      } catch {}
    },
    [tg]
  );

  const isTma = Boolean(tg && tg.initData && tg.initData.length > 0);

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
    (query: string, chatTypes: string[] = ["groups", "users"]): boolean => {
      if (isTma && typeof tg?.switchInlineQuery === "function") {
        try {
          tg.switchInlineQuery(query, chatTypes);
          return true;
        } catch {
          return false;
        }
      }
      return false;
    },
    [isTma, tg]
  );

  const showConfirm = useCallback(
    (message: string): Promise<boolean> => {
      if (isTma && typeof tg?.showConfirm === "function") {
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
    [isTma, tg]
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
