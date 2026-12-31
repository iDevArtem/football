// frontend/src/main.tsx
import React from "react";
import ReactDOM from "react-dom/client";
import "./styles/game-tokens.css";
import "./styles/base.css";
import "./styles/motion.css";
import "./styles/yard-theme.css";
import App from "./App";
import { startMiniAppSession } from "./api/client";
import { OfflinePage } from "./components/OfflineNotice";
import { EntryStatus } from "./components/entry/EntryScene";
import { registerPwa } from "./pwa/registerPwa";
import { getTelegramLaunchMode, getTelegramWebApp, rememberMiniAppLaunch } from "./utils/pwa";

try {
  const theme = localStorage.getItem("football.yard.theme");
  if (theme === "light" || theme === "dark") document.documentElement.dataset.yardTheme = theme;
} catch { /* Use the system theme when storage is unavailable. */ }

const root = ReactDOM.createRoot(document.getElementById("root")!);

function renderApp(expectTelegram: boolean) {
  // Attach the update watcher after the Telegram SDK can report activation.
  registerPwa();
  if (getTelegramWebApp()) {
    rememberMiniAppLaunch();
    startMiniAppSession();
  } else if (expectTelegram) {
    // A Mini App with missing launch data must not inherit the browser session.
    root.render(
      <EntryStatus>
        <h1>Вход через Telegram</h1>
        <p role="alert">Не удалось подключиться. Повторите загрузку или откройте приложение заново из Telegram.</p>
        <button type="button" className="entry-primary" onClick={() => location.reload()}>Повторить</button>
      </EntryStatus>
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
