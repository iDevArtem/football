// frontend/src/components/SocialAuthButtons.tsx
import { useEffect, useRef, useState } from "react";
import { LogIn } from "lucide-react";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";

interface SocialAuthButtonsProps {
  onSuccess: () => void;
  onError: (message: string) => void;
}

export function SocialAuthButtons({ onSuccess, onError }: SocialAuthButtonsProps) {
  const { bot_username, google_client_id, providers, loaded } = useAppConfig();
  const { loginWithGoogle, loginWithWidget } = useAuth();
  const { isTma } = useTelegram();

  const googleBtnRef = useRef<HTMLDivElement>(null);
  const telegramWidgetRef = useRef<HTMLDivElement>(null);
  const onSuccessRef = useRef(onSuccess);
  const onErrorRef = useRef(onError);
  const [googleBusy, setGoogleBusy] = useState(false);

  useEffect(() => {
    onSuccessRef.current = onSuccess;
    onErrorRef.current = onError;
  }, [onSuccess, onError]);

  const showGoogle = loaded && providers.google && Boolean(google_client_id.trim());
  const showTelegram = loaded && providers.telegram && Boolean(bot_username.trim()) && !isTma;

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

  // Telegram Login Widget setup
  useEffect(() => {
    if (!showTelegram || !telegramWidgetRef.current) return;

    (window as any).onTelegramAuth = (telegramUser: any) => {
      loginWithWidget(telegramUser)
        .then(() => onSuccessRef.current())
        .catch((err: any) => {
          onErrorRef.current(err?.message || "Не удалось войти через Telegram");
        });
    };

    const container = telegramWidgetRef.current;
    container.innerHTML = "";
    const script = document.createElement("script");
    script.id = "telegram-login-script";
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", bot_username);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-radius", "12");
    script.setAttribute("data-onauth", "onTelegramAuth(user)");
    script.setAttribute("data-request-access", "write");
    container.appendChild(script);

    return () => {
      delete (window as any).onTelegramAuth;
      container.innerHTML = "";
    };
  }, [showTelegram, bot_username, loginWithWidget]);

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
        <div className="space-y-2.5">
          <div className="flex justify-center" ref={telegramWidgetRef} />
          <a
            href={`https://t.me/${bot_username}`}
            target="_blank"
            rel="noreferrer"
            className="w-full py-2.5 px-4 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 font-semibold text-xs flex items-center justify-center gap-2 transition"
          >
            <LogIn className="w-4 h-4 text-sky-400" />
            <span>Открыть в Telegram (@{bot_username})</span>
          </a>
        </div>
      )}
    </div>
  );
}
