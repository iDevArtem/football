import { WifiOff } from "lucide-react";
import { useOnlineStatus } from "../hooks/useOnlineStatus";

export function OfflineNotice() {
  const isOnline = useOnlineStatus();

  if (isOnline) {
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
        onClick={() => window.location.reload()}
      >
        Обновить
      </button>
    </div>
  );
}
