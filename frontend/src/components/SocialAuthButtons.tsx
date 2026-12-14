// frontend/src/components/SocialAuthButtons.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, MessageCircle, X } from "lucide-react";
import { apiRequest } from "../api/client";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { User } from "../types/domain";

interface SocialAuthButtonsProps {
  onSuccess: () => void;
  onError: (message: string) => void;
}

interface TelegramBotStartResponse {
  token: string;
  deep_link: string;
  expires_in: number;
}

interface TelegramBotPollResponse {
  status: "pending" | "confirmed" | "cancelled" | "expired";
  access_token?: string;
  token_type?: string;
  user?: User;
}

type TgAuthState = "idle" | "starting" | "waiting";

const POLL_INTERVAL_MS = 2000;
const MAX_CONSECUTIVE_POLL_ERRORS = 5;

export function SocialAuthButtons({ onSuccess, onError }: SocialAuthButtonsProps) {
  const { bot_username, google_client_id, providers, loaded } = useAppConfig();
  const { loginWithGoogle, completeAuthSession } = useAuth();
  const { isTma, hapticNotification } = useTelegram();

  const googleBtnRef = useRef<HTMLDivElement>(null);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  const [googleBusy, setGoogleBusy] = useState(false);

  const [tgState, setTgState] = useState<TgAuthState>("idle");
  const [tgToken, setTgToken] = useState<string | null>(null);
  const [tgDeepLink, setTgDeepLink] = useState<string | null>(null);
  const [tgExpiresAt, setTgExpiresAt] = useState<number>(0);
  const [copied, setCopied] = useState(false);

  const sessionIdRef = useRef(0);
  const inFlightSessionRef = useRef<number | null>(null);
  const consecutiveErrorsRef = useRef(0);
  const copyTimerRef = useRef<number | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      sessionIdRef.current += 1;
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
        copyTimerRef.current = null;
      }
    };
  }, []);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
    onErrorRef.current = onError;
  }, [onSuccess, onError]);

  const cleanBotUsername = bot_username.trim().replace(/^@+/, "");
  const showGoogle = loaded && providers.google && Boolean(google_client_id.trim());
  const showTelegram = loaded && providers.telegram && Boolean(cleanBotUsername) && !isTma;

  // Google Identity Services setup
  useEffect(() => {
    if (!showGoogle || !googleBtnRef.current) return;
    let cancelled = false;

    const renderGoogleButton = () => {
      const gsi = (window as any).google?.accounts?.id;
      if (!gsi || !googleBtnRef.current || cancelled) return;

      googleBtnRef.current.innerHTML = "";
      gsi.initialize({
        client_id: google_client_id,
        callback: async (response: { credential?: string }) => {
          if (!response?.credential) {
            onErrorRef.current("Google не вернул токен авторизации");
            return;
          }
          setGoogleBusy(true);
          try {
            await loginWithGoogle(response.credential);
            onSuccessRef.current();
          } catch (err: any) {
            onErrorRef.current(err?.message || "Не удалось войти через Google");
          } finally {
            setGoogleBusy(false);
          }
        },
      });

      gsi.renderButton(googleBtnRef.current, {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "continue_with",
        locale: "ru",
        width: 300,
      });
    };

    if ((window as any).google?.accounts?.id) {
      renderGoogleButton();
      return () => {
        cancelled = true;
      };
    }

    const existingScript = document.getElementById("google-gsi-script") as HTMLScriptElement | null;
    if (existingScript) {
      existingScript.addEventListener("load", renderGoogleButton);
      return () => {
        cancelled = true;
        existingScript.removeEventListener("load", renderGoogleButton);
      };
    }

    const script = document.createElement("script");
    script.id = "google-gsi-script";
    script.src = "https://accounts.google.com/gsi/client";
    script.async = true;
    script.defer = true;
    script.addEventListener("load", renderGoogleButton);
    document.head.appendChild(script);

    return () => {
      cancelled = true;
      script.removeEventListener("load", renderGoogleButton);
    };
  }, [showGoogle, google_client_id, loginWithGoogle]);

  const resetTelegramFlow = useCallback(() => {
    sessionIdRef.current += 1;
    inFlightSessionRef.current = null;
    consecutiveErrorsRef.current = 0;
    if (copyTimerRef.current !== null) {
      window.clearTimeout(copyTimerRef.current);
      copyTimerRef.current = null;
    }
    setTgState("idle");
    setTgToken(null);
    setTgDeepLink(null);
    setTgExpiresAt(0);
    setCopied(false);
  }, []);

  const handleStartTelegramLogin = async () => {
    const mySession = ++sessionIdRef.current;
    consecutiveErrorsRef.current = 0;
    inFlightSessionRef.current = null;
    setCopied(false);
    setTgState("starting");
    onErrorRef.current("");

    try {
      const res = await apiRequest<TelegramBotStartResponse>("/auth/telegram-bot/start", {
        method: "POST",
      });
      if (!mountedRef.current || sessionIdRef.current !== mySession) {
        return;
      }
      setTgToken(res.token);
      setTgDeepLink(res.deep_link);
      setTgExpiresAt(Date.now() + Math.max(1, res.expires_in) * 1000);
      setTgState("waiting");
      window.open(res.deep_link, "_blank", "noopener,noreferrer");
    } catch (err: any) {
      if (!mountedRef.current || sessionIdRef.current !== mySession) {
        return;
      }
      setTgState("idle");
      hapticNotification("error");
      onErrorRef.current(err?.message || "Не удалось начать вход через Telegram");
    }
  };

  const handleCopyDeepLink = async () => {
    if (!tgDeepLink) return;
    try {
      await navigator.clipboard.writeText(tgDeepLink);
      setCopied(true);
      if (copyTimerRef.current !== null) {
        window.clearTimeout(copyTimerRef.current);
      }
      copyTimerRef.current = window.setTimeout(() => {
        copyTimerRef.current = null;
        if (mountedRef.current) setCopied(false);
      }, 2000);
    } catch {
      onErrorRef.current("Не удалось скопировать ссылку. Нажмите «Открыть Telegram».");
    }
  };

  // Poll backend while waiting for Telegram confirmation
  useEffect(() => {
    if (tgState !== "waiting" || !tgToken) return;

    const mySession = sessionIdRef.current;

    const pollOnce = async () => {
      if (
        inFlightSessionRef.current === mySession ||
        !mountedRef.current ||
        sessionIdRef.current !== mySession
      ) {
        return;
      }
      if (tgExpiresAt > 0 && Date.now() > tgExpiresAt) {
        resetTelegramFlow();
        hapticNotification("error");
        onErrorRef.current("Время ожидания истекло. Попробуйте ещё раз");
        return;
      }

      inFlightSessionRef.current = mySession;
      try {
        const res = await apiRequest<TelegramBotPollResponse>("/auth/telegram-bot/poll", {
          method: "POST",
          body: JSON.stringify({ token: tgToken }),
        });
        if (!mountedRef.current || sessionIdRef.current !== mySession) {
          return;
        }
        consecutiveErrorsRef.current = 0;

        if (res.status === "confirmed" && res.access_token && res.user) {
          resetTelegramFlow();
          completeAuthSession({
            access_token: res.access_token,
            token_type: res.token_type || "bearer",
            user: res.user,
          });
          onSuccessRef.current();
          return;
        }
        if (res.status === "cancelled") {
          resetTelegramFlow();
          hapticNotification("error");
          onErrorRef.current("Вход в Telegram отменён");
          return;
        }
        if (res.status === "expired") {
          resetTelegramFlow();
          hapticNotification("error");
          onErrorRef.current("Время ожидания истекло. Попробуйте ещё раз");
        }
      } catch (err: any) {
        if (!mountedRef.current || sessionIdRef.current !== mySession) {
          return;
        }
        if (err?.status === 401) {
          resetTelegramFlow();
          hapticNotification("error");
          onErrorRef.current(err?.message || "Аккаунт деактивирован");
          return;
        }
        consecutiveErrorsRef.current += 1;
        if (consecutiveErrorsRef.current >= MAX_CONSECUTIVE_POLL_ERRORS) {
          resetTelegramFlow();
          hapticNotification("error");
          onErrorRef.current(err?.message || "Потеряна связь с сервером. Попробуйте ещё раз");
        }
      } finally {
        if (inFlightSessionRef.current === mySession) {
          inFlightSessionRef.current = null;
        }
      }
    };

    const timer = window.setInterval(pollOnce, POLL_INTERVAL_MS);
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        void pollOnce();
      }
    };
    const handleFocus = () => {
      void pollOnce();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("focus", handleFocus);

    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("focus", handleFocus);
    };
  }, [tgState, tgToken, tgExpiresAt, completeAuthSession, hapticNotification, resetTelegramFlow]);

  if (!showGoogle && !showTelegram) {
    return null;
  }

  return (
    <div className="space-y-4">
      <div className="relative flex items-center py-1">
        <div className="flex-grow border-t border-slate-800" />
        <span className="flex-shrink mx-3 text-[11px] uppercase tracking-wider text-slate-500">
          или войти через
        </span>
        <div className="flex-grow border-t border-slate-800" />
      </div>

      {showGoogle && (
        <div className="flex flex-col items-center gap-2">
          <div
            ref={googleBtnRef}
            className={`min-h-[40px] flex items-center justify-center ${
              googleBusy ? "opacity-60 pointer-events-none" : ""
            }`}
          />
          {googleBusy && (
            <p className="text-[11px] text-slate-400">Выполняем вход через Google...</p>
          )}
        </div>
      )}

      {showTelegram && (
        <div>
          {tgState === "waiting" && tgDeepLink ? (
            <div className="p-4 rounded-2xl bg-slate-950/90 border border-sky-500/30 space-y-3">
              <div className="flex items-start gap-2.5">
                <Loader2 className="w-4 h-4 text-sky-400 animate-spin shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs font-semibold text-white">
                    Ожидаем подтверждение в Telegram
                  </p>
                  <p className="text-[11px] text-slate-400 leading-relaxed">
                    Откройте бота @{cleanBotUsername}, нажмите Start и выберите «Подтвердить вход».
                  </p>
                </div>
              </div>

              <a
                href={tgDeepLink}
                target="_blank"
                rel="noreferrer"
                className="w-full py-2.5 px-4 rounded-xl bg-sky-500 hover:bg-sky-400 text-white font-bold text-xs flex items-center justify-center gap-2 transition"
              >
                <ExternalLink className="w-3.5 h-3.5" />
                <span>Открыть Telegram</span>
              </a>

              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={handleCopyDeepLink}
                  className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition"
                >
                  {copied ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-400" />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Скопировать ссылку</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={resetTelegramFlow}
                  className="py-2 px-3 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-300 text-[11px] font-semibold flex items-center justify-center gap-1.5 transition"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Отмена</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleStartTelegramLogin}
              disabled={tgState === "starting"}
              className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 disabled:opacity-60 border border-slate-700 text-slate-100 font-semibold text-xs flex items-center justify-center gap-2 transition"
            >
              {tgState === "starting" ? (
                <>
                  <Loader2 className="w-4 h-4 text-sky-400 animate-spin" />
                  <span>Создаём ссылку входа...</span>
                </>
              ) : (
                <>
                  <MessageCircle className="w-4 h-4 text-sky-400" />
                  <span>Продолжить через Telegram</span>
                </>
              )}
            </button>
          )}
        </div>
      )}
    </div>
  );
}
