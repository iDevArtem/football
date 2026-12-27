import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { CircleAlert, Info } from "lucide-react";

type ToastTone = "info" | "error";
const TOAST_DURATION_MS = 2850;
const ERROR_DURATION_MS = 5200;
const TOAST_FADE_MS = 200;

export interface ToastContextValue {
  toast: (msg: string, tone?: ToastTone) => void;
}

export const ToastContext = createContext<ToastContextValue | null>(null);

function resolvePortalTarget(): Element {
  return document.activeElement?.closest("dialog[open]:not([data-leaving])") ?? document.querySelector("dialog[open]:not([data-leaving])") ?? document.body;
}

export function ToastProvider({ children }: { children: ReactNode }) {
  const [message, setMessage] = useState("");
  const [tone, setTone] = useState<ToastTone>("info");
  const Icon = tone === "error" ? CircleAlert : Info;
  const [visible, setVisible] = useState(false);
  const [portalTarget, setPortalTarget] = useState<Element | null>(() =>
    typeof document !== "undefined" ? resolvePortalTarget() : null
  );

  const hideTimerRef = useRef<number | null>(null);
  const clearTimerRef = useRef<number | null>(null);

  const clearTimers = useCallback(() => {
    if (hideTimerRef.current !== null) {
      window.clearTimeout(hideTimerRef.current);
      hideTimerRef.current = null;
    }
    if (clearTimerRef.current !== null) {
      window.clearTimeout(clearTimerRef.current);
      clearTimerRef.current = null;
    }
  }, []);

  const toast = useCallback(
    (msg: string, tone: ToastTone = "info") => {
      if (!msg) return;
      clearTimers();
      if (typeof document !== "undefined") {
        setPortalTarget(resolvePortalTarget());
      }
      setTone(tone);
      setMessage(msg);
      setVisible(true);

      hideTimerRef.current = window.setTimeout(() => {
        setVisible(false);
        hideTimerRef.current = null;
        clearTimerRef.current = window.setTimeout(() => {
          setMessage("");
          clearTimerRef.current = null;
        }, TOAST_FADE_MS);
      }, tone === "error" ? ERROR_DURATION_MS : TOAST_DURATION_MS);
    },
    [clearTimers]
  );

  useEffect(() => {
    return () => {
      clearTimers();
    };
  }, [clearTimers]);

  useEffect(() => {
    if (typeof document === "undefined" || (!visible && !message)) return;

    const syncTarget = () => {
      const next = resolvePortalTarget();
      setPortalTarget((prev) => (prev === next ? prev : next));
    };

    syncTarget();

    const observer = new MutationObserver(syncTarget);
    observer.observe(document.body, {
      subtree: true,
      attributes: true,
      attributeFilter: ["open", "data-leaving"],
      childList: true,
    });

    return () => {
      observer.disconnect();
    };
  }, [visible, message]);

  const value = useMemo<ToastContextValue>(() => ({ toast }), [toast]);

  const target =
    typeof document !== "undefined"
      ? (portalTarget && portalTarget.isConnected ? portalTarget : null) ??
        resolvePortalTarget()
      : null;

  return (
    <ToastContext.Provider value={value}>
      {children}
      {target
        ? createPortal(
            <div
              id="notice"
              role={tone === "error" ? "alert" : "status"}
              data-tone={tone}
              className={visible ? "seen" : undefined}
            >
              {message && <Icon size={20} aria-hidden="true" />}
              <span>{message}</span>
            </div>,
            target
          )
        : null}
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error("useToast must be used within ToastProvider");
  }
  return ctx;
}
