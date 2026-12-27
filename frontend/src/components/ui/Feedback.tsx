import { useState, type ReactNode } from "react";
import { CircleAlert } from "lucide-react";
import "./feedback.css";

// Same first frame as index.html while the initial route chunk loads.
export function SceneLoading({ label = "Загрузка" }: { label?: string }) {
  return (
    <div className="pwa-boot" role="status" aria-label={label}>
      <div className="boot-pitch" aria-hidden="true"><span className="loading-ball" /></div>
      <span>ФУТБОЛ</span>
    </div>
  );
}

export function LoadingState({ children = "Загружаем…" }: { children?: ReactNode }) {
  return (
    <p className="ui-loading" role="status">
      <span className="loading-ball" aria-hidden="true" />
      {children}
    </p>
  );
}

interface ErrorStateProps {
  children: ReactNode;
  retry?: () => void | Promise<unknown>;
}

export function ErrorState({ children, retry }: ErrorStateProps) {
  const [pending, setPending] = useState(false);
  async function repeat() {
    if (!retry || pending) return;
    setPending(true);
    try {
      await retry();
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="ui-error" aria-busy={pending}>
      <p role="alert">
        <CircleAlert size={21} aria-hidden="true" />
        <span>{children}</span>
      </p>
      {retry && (
        <button type="button" disabled={pending} onClick={repeat}>
          {pending ? "Загружаем…" : "Повторить"}
        </button>
      )}
    </div>
  );
}
