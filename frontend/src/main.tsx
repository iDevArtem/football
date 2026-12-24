// frontend/src/main.tsx
import React from "react";
import ReactDOM from "react-dom/client";
import { Shield } from "lucide-react";
import "./styles/game-tokens.css";
import "./styles/base.css";
import "./styles/clubs.css";
import "./styles/players.css";
import "./styles/home-arena.css";
import App from "./App";
import { startMiniAppSession } from "./api/client";
import { OfflinePage } from "./components/OfflineNotice";
import { EmptyState } from "./components/ui/EmptyState";
import { registerPwa } from "./pwa/registerPwa";
import { getTelegramLaunchMode, getTelegramWebApp, rememberMiniAppLaunch } from "./utils/pwa";

const root = ReactDOM.createRoot(document.getElementById("root")!);

function renderApp(expectTelegram: boolean) {
  if (getTelegramWebApp()) {
    rememberMiniAppLaunch();
    startMiniAppSession();
  } else if (expectTelegram) {
    // A Mini App with missing launch data must not inherit the browser session.
    root.render(
      <main className="layout offline-start">
        <EmptyState
          icon={Shield}
          title="Не удалось подключиться к Telegram"
          description="Повторите загрузку или заново откройте приложение из Telegram."
          action={
            <button type="button" className="btn primary" onClick={() => location.reload()}>
              Повторить
            </button>
          }
        />
      </main>
    );
    window.Telegram?.WebApp?.ready();
    return;
  }
  root.render(
    <React.StrictMode>
      <App />
    </React.StrictMode>
  );
}

function startApp() {
  registerPwa();

  const mode = getTelegramLaunchMode();
  const expectTelegram = mode === "miniapp";
  if (!window.Telegram?.WebApp && mode !== "browser") {
    // useTelegram reads initData on its first render.
    const sdk = document.createElement("script");
    sdk.src = "https://telegram.org/js/telegram-web-app.js";
    sdk.onload = () => renderApp(expectTelegram);
    sdk.onerror = () => renderApp(expectTelegram);
    document.head.appendChild(sdk);
    return;
  }
  renderApp(expectTelegram);
}

if (navigator.onLine) {
  startApp();
} else {
  // Wait only on cold start. Never unmount an open form on network loss.
  root.render(<OfflinePage />);
  window.addEventListener("online", startApp, { once: true });
}
