// frontend/src/components/SocialAuthButtons.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, Loader2, Send, X } from "lucide-react";
import { GoogleButton } from "./GoogleButton";
import { apiRequest } from "../api/client";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { User } from "../types/domain";
import { isStandalonePwa, openTelegramLink } from "../utils/pwa";

interface SocialAuthButtonsProps {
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

export function SocialAuthButtons({ onError }: SocialAuthButtonsProps) {
  const { bot_username, google_client_id, providers, loaded } = useAppConfig();
  const { loginWithGoogle, completeAuthSession } = useAuth();
  const { isTma, hapticNotification } = useTelegram();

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
    onErrorRef.current = onError;
  }, [onError]);

  const cleanBotUsername = bot_username.trim().replace(/^@+/, "");
  const showGoogle =
    loaded && providers.google && Boolean(google_client_id.trim());
  const showTelegram =
    loaded && providers.telegram && Boolean(cleanBotUsername) && !isTma;

  async function signInWithGoogle(credential: string) {
    setGoogleBusy(true);
    try {
      await loginWithGoogle(credential);
    } catch (err: unknown) {
      onErrorRef.current(err instanceof Error ? err.message : "Не удалось войти через Google");
    } finally {
      setGoogleBusy(false);
    }
  }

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
      const res = await apiRequest<TelegramBotStartResponse>(
        "/auth/telegram-bot/start",
        {
          method: "POST",
        }
      );
      if (!mountedRef.current || sessionIdRef.current !== mySession) {
        return;
      }
      setTgToken(res.token);
      setTgDeepLink(res.deep_link);
      setTgExpiresAt(Date.now() + Math.max(1, res.expires_in) * 1000);
      setTgState("waiting");
      openTelegramLink(res.deep_link);
    } catch (err: any) {
      if (!mountedRef.current || sessionIdRef.current !== mySession) {
        return;
      }
      setTgState("idle");
      hapticNotification("error");
      onErrorRef.current(
        err?.message || "Не удалось начать вход через Telegram"
      );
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
      onErrorRef.current(
        "Не удалось скопировать ссылку. Нажмите «Открыть Telegram»."
      );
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
        const res = await apiRequest<TelegramBotPollResponse>(
          "/auth/telegram-bot/poll",
          {
            method: "POST",
            body: JSON.stringify({ token: tgToken }),
          }
        );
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
          onErrorRef.current(
            err?.message || "Потеряна связь с сервером. Попробуйте ещё раз"
          );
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
  }, [
    tgState,
    tgToken,
    tgExpiresAt,
    completeAuthSession,
    hapticNotification,
    resetTelegramFlow,
  ]);

  if (!showGoogle && !showTelegram) {
    return null;
  }

  return (
    <>
      <div className="entry-social">
        {showTelegram ? (
          tgState === "waiting" && tgDeepLink ? (
            <div className="entry-telegram" role="status">
              <span className="blue">
                <Send
                  size={34}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
              </span>
              <b>Ждём подтверждения в боте</b>
              <p className="muted">
                Откройте бота @{cleanBotUsername}, нажмите Start и выберите
                «Подтвердить вход».
              </p>

              <a
                href={tgDeepLink}
                target="_blank"
                rel="noopener noreferrer"
                className="entry-primary"
                onClick={(e) => {
                  if (isStandalonePwa()) {
                    e.preventDefault();
                    openTelegramLink(tgDeepLink);
                  }
                }}
              >
                <ExternalLink
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Открыть Telegram</span>
              </a>

              <div className="entry-telegram-tools">
                <button
                  type="button"
                  onClick={handleCopyDeepLink}
                  className="entry-alt"
                >
                  {copied ? (
                    <>
                      <Check
                        size={18}
                        strokeWidth={1.85}
                        className="i green"
                        aria-hidden="true"
                      />
                      <span>Скопировано</span>
                    </>
                  ) : (
                    <>
                      <Copy
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Ссылка</span>
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={resetTelegramFlow}
                  className="entry-alt"
                >
                  <X
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Отмена</span>
                </button>
              </div>
            </div>
          ) : (
            <button
              type="button"
              onClick={handleStartTelegramLogin}
              disabled={tgState === "starting"}
              className="entry-alt"
            >
              {tgState === "starting" ? (
                <>
                  <Loader2
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Создаём ссылку входа...</span>
                </>
              ) : (
                <>
                  <Send
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Войти через Telegram</span>
                </>
              )}
            </button>
          )
        ) : null}

        {showGoogle ? (
          <div className="entry-google">
            <div
              style={{
                minHeight: 44,
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                opacity: googleBusy ? 0.6 : 1,
                pointerEvents: googleBusy ? "none" : "auto",
              }}
            >
              <GoogleButton
                clientId={google_client_id}
                width={300}
                onCredential={signInWithGoogle}
                onError={onError}
              />
            </div>
            {googleBusy ? (
              <small>Выполняем вход через Google...</small>
            ) : null}
          </div>
        ) : null}
      </div>

      {tgState !== "waiting" && <div className="entry-or">или по логину</div>}
    </>
  );
}
