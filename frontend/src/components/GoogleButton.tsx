import { useEffect, useRef, useState } from "react";
import { useLeaving } from "./ui/Presence";

interface GoogleIdentity {
  initialize(options: { client_id: string; callback: (data: { credential?: string }) => void }): void;
  renderButton(element: HTMLElement, options: Record<string, string | number>): void;
}

function identity() {
  return (window as Window & { google?: { accounts?: { id?: GoogleIdentity } } }).google?.accounts?.id;
}

export function GoogleButton({
  clientId,
  width,
  onCredential,
  onError,
}: {
  clientId: string;
  width: number;
  onCredential: (credential: string) => Promise<void>;
  onError: (message: string) => void;
}) {
  const container = useRef<HTMLDivElement>(null);
  const leaving = useLeaving();
  const handlers = useRef({ onCredential, onError });
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    handlers.current = { onCredential, onError };
  }, [onCredential, onError]);

  useEffect(() => {
    const element = container.current;
    if (!clientId || !element || leaving) return;
    let active = true;
    setUnavailable(false);
    function render() {
      const gsi = identity();
      if (!gsi) {
        setUnavailable(true);
        return;
      }
      element.replaceChildren();
      gsi.initialize({
        client_id: clientId,
        callback: (data) => {
          if (!active) return;
          if (data?.credential) void handlers.current.onCredential(data.credential);
          else handlers.current.onError("Google не вернул токен авторизации");
        },
      });
      gsi.renderButton(element, {
        theme: "filled_black",
        size: "large",
        shape: "pill",
        text: "continue_with",
        locale: "ru",
        width: Math.min(width, element.clientWidth || width),
      });
    }

    if (identity()) {
      render();
      return () => {
        active = false;
      };
    }
    const existing = document.querySelector<HTMLScriptElement>("#google-gsi-script");
    const script = existing ?? document.createElement("script");
    const failed = () => setUnavailable(true);
    script.addEventListener("load", render);
    script.addEventListener("error", failed);
    if (!existing) {
      script.id = "google-gsi-script";
      script.src = "https://accounts.google.com/gsi/client";
      script.async = true;
      script.defer = true;
      script.addEventListener("error", () => script.remove(), { once: true });
      document.head.appendChild(script);
    }
    return () => {
      active = false;
      script.removeEventListener("load", render);
      script.removeEventListener("error", failed);
    };
  }, [clientId, width, leaving]);

  return (
    <>
      <div ref={container} style={{ width: "100%", maxWidth: width }} hidden={unavailable} />
      {unavailable && <small role="alert">Не удалось загрузить кнопку Google. Проверьте соединение.</small>}
    </>
  );
}
