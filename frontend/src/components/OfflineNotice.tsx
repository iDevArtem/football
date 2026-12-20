import { useState } from "react";
import { WifiOff } from "lucide-react";
import { EmptyState } from "./ui/EmptyState";

export function OfflinePage() {
  return (
    <main className="layout offline-start" role="status">
      <EmptyState
        icon={WifiOff}
        title="Нет соединения"
        description="Как только появится интернет, эта страница откроется автоматически."
      />
    </main>
  );
}

export function OfflineNotice() {
  const [dismissed, setDismissed] = useState(false);

  if (dismissed) {
    return null;
  }

  return (
    <div className="offline-notice" role="status" aria-live="polite">
      <span className="offline-notice__info">
        <WifiOff
          size={18}
          strokeWidth={2}
          className="offline-notice__icon"
          aria-hidden="true"
        />
        <span>Нет соединения с интернетом</span>
      </span>
      <button
        type="button"
        className="offline-notice__btn"
        onClick={() => setDismissed(true)}
      >
        Скрыть
      </button>
    </div>
  );
}
