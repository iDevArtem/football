import { useEffect, useRef, useState } from "react";
import { Check, Copy, ExternalLink, RefreshCw } from "lucide-react";
import { copyToClipboard } from "../../utils/clipboard";
import { apiRequest } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { formatAuthError as getErrorMessage } from "../../utils/authErrors";
import { useToast } from "../ui/ToastContext";
import { ModalSheet } from "../ui/ModalSheet";
import { isStandalonePwa, openTelegramLink } from "../../utils/pwa";

export function TelegramLink({
  open,
  setOpen,
  bot,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  bot: string;
}) {
  const { user, refreshUser } = useAuth();
  const { isTma, hapticNotification } = useTelegram();
  const { toast } = useToast();
  const [checkingRefresh, setCheckingRefresh] = useState(false);
  const [tgBusy, setTgBusy] = useState(false);
  const [tgDeepLink, setTgDeepLink] = useState<string | null>(null);
  const [tgCopied, setTgCopied] = useState(false);
  const [tgModalError, setTgModalError] = useState<string | null>(null);
  const tgWidgetRef = useRef<HTMLDivElement>(null);
  const [widgetUnavailable, setWidgetUnavailable] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [generating, setGenerating] = useState(false);

  useEffect(() => {
    if (!open) return;
    const controller = new AbortController();
    const { signal } = controller;
    setGenerating(true);
    setTgDeepLink(null);
    setTgModalError(null);
    setTgCopied(false);
    apiRequest<{ deep_link: string }>("/auth/link/telegram-token", { method: "POST", signal })
      .then(({ deep_link }) => {
        if (!signal.aborted) setTgDeepLink(deep_link);
      })
      .catch((err: unknown) => {
        if (!signal.aborted) {
          setTgModalError(getErrorMessage(err, "Не удалось создать ссылку для подключения Telegram"));
        }
      })
      .finally(() => {
        if (!signal.aborted) setGenerating(false);
      });
    return () => controller.abort();
  }, [open, attempt]);

  useEffect(() => {
    if (user?.providers.telegram && open) {
      setOpen(false);
      setTgDeepLink(null);
      setTgModalError(null);
      hapticNotification("success");
      toast("Telegram успешно подключён");
    }
  }, [user?.providers.telegram, open, setOpen, hapticNotification, toast]);

  useEffect(() => {
    if (!open || !bot || isTma || !tgWidgetRef.current) {
      return;
    }

    const container = tgWidgetRef.current;
    setWidgetUnavailable(false);
    container.innerHTML = "";

    const callbackName = "__onTelegramLinkWidgetAuth";
    const widget = window as Window & {
      __onTelegramLinkWidgetAuth?: (data: Record<string, unknown>) => Promise<void>;
    };
    widget[callbackName] = async (authData) => {
      setTgBusy(true);
      setTgModalError(null);
      try {
        await apiRequest("/auth/link/telegram-widget", {
          method: "POST",
          body: JSON.stringify(authData),
        });
        await refreshUser();
      } catch (err: unknown) {
        hapticNotification("error");
        setTgModalError(getErrorMessage(err, "Не удалось подключить Telegram через виджет"));
      } finally {
        setTgBusy(false);
      }
    };

    const script = document.createElement("script");
    script.onerror = () => setWidgetUnavailable(true);
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", bot);
    script.setAttribute("data-size", "medium");
    script.setAttribute("data-request-access", "write");
    script.setAttribute("data-onauth", `${callbackName}(user)`);
    container.appendChild(script);

    return () => {
      script.onerror = null;
      container.innerHTML = "";
      delete widget[callbackName];
    };
  }, [open, bot, isTma, refreshUser, hapticNotification]);

  const handleCopyDeepLink = async () => {
    if (!tgDeepLink) return;
    const ok = await copyToClipboard(tgDeepLink);
    if (ok) {
      setTgCopied(true);
      toast("Ссылка скопирована");
      window.setTimeout(() => setTgCopied(false), 2000);
    } else {
      setTgModalError("Не удалось скопировать ссылку. Скопируйте её вручную.");
    }
  };

  const handleRefreshLinkStatus = async () => {
    setCheckingRefresh(true);
    setTgModalError(null);
    try {
      await refreshUser();
    } finally {
      setCheckingRefresh(false);
    }
  };

  return (
    <ModalSheet
      className="games-sheet pf-sheet board-form ac-sheet"
      open={open}
      onClose={() => !tgBusy && setOpen(false)}
      title="Привязать Telegram"
    >
      <div className="stack">
        <p className="muted">
          Перейдите по ссылке в Telegram и нажмите <strong>Start</strong> в боте, затем нажмите «Проверить
          подключение».
        </p>

        {generating ? <p className="muted">Генерируем ссылку...</p> : null}

        {tgDeepLink ? (
          <div className="stack">
            <div className="row">
              <input type="text" aria-label="Ссылка для привязки Telegram" readOnly value={tgDeepLink} />
              <button type="button" className="btn secondary" onClick={handleCopyDeepLink}>
                {tgCopied ? (
                  <Check size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                ) : (
                  <Copy size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                )}
                {tgCopied ? "Скопировано" : "Копия"}
              </button>
            </div>

            <div className="row wrap">
              <a
                href={tgDeepLink}
                target="_blank"
                rel="noreferrer"
                className="btn primary"
                onClick={(e) => {
                  if (isStandalonePwa() || isTma) {
                    e.preventDefault();
                    openTelegramLink(tgDeepLink);
                  }
                }}
              >
                <ExternalLink size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                Открыть в Telegram
              </a>
              <button
                type="button"
                className="btn secondary"
                disabled={checkingRefresh || tgBusy}
                onClick={handleRefreshLinkStatus}
              >
                <RefreshCw size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
                {checkingRefresh ? "Проверяем..." : "Проверить подключение"}
              </button>
            </div>
          </div>
        ) : null}

        {bot && !isTma ? (
          <div className={widgetUnavailable ? undefined : "stack"} hidden={widgetUnavailable}>
            <div className="ac-or">или виджет Telegram</div>
            <div ref={tgWidgetRef} />
          </div>
        ) : null}

        {tgModalError ? (
          <small className="red" role="alert">
            {tgModalError}
          </small>
        ) : null}

        <div className="row wrap">
          {!tgDeepLink && !generating && !tgBusy ? (
            <button type="button" className="btn secondary" onClick={() => setAttempt((n) => n + 1)}>
              Повторить
            </button>
          ) : null}
          <button type="button" className="btn ghost" disabled={tgBusy} onClick={() => setOpen(false)}>
            Закрыть
          </button>
        </div>
      </div>
    </ModalSheet>
  );
}
