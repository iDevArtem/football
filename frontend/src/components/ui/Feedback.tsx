import { useState, type ReactNode } from "react";
import { CircleAlert, LoaderCircle } from "lucide-react";
import "./feedback.css";

export function LoadingState({ children = "Загружаем…" }: { children?: ReactNode }) {
  return (
    <p className="ui-loading" role="status">
      <LoaderCircle size={20} aria-hidden="true" />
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
