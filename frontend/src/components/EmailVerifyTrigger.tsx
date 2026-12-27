// frontend/src/components/EmailVerifyTrigger.tsx
import { useState } from "react";
import { Link } from "react-router-dom";
import { Mail } from "lucide-react";
import { ApiError, apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import { ModalSheet } from "./ui/ModalSheet";
import { useToast } from "./ui/ToastContext";

export interface EmailVerifyTriggerProps {
  className?: string;
}

export function EmailVerifyTrigger({ className }: EmailVerifyTriggerProps) {
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [resending, setResending] = useState(false);

  const hasUnverifiedEmail = Boolean(user?.email && !user.email_verified);
  if (!hasUnverifiedEmail || !user?.email) {
    return null;
  }

  const handleResendVerification = async () => {
    setResending(true);
    try {
      await apiRequest("/auth/resend-verification", { method: "POST" });
      hapticNotification("success");
      toast("Письмо со ссылкой отправлено! Проверьте почту.");
    } catch (err: unknown) {
      hapticNotification("error");
      if (err instanceof ApiError && err.status === 429) {
        const secondsMatch = err.message.match(/(\d+)/);
        toast(
          secondsMatch
            ? `Подождите ${secondsMatch[1]} сек. перед повторной отправкой`
            : "Слишком частые запросы. Подождите немного и попробуйте снова",
          "error",
        );
      } else {
        toast(err instanceof Error ? err.message : "Не удалось отправить письмо", "error");
      }
    } finally {
      setResending(false);
    }
  };

  return (
    <>
      <button
        type="button"
        className={`ib verifyIconBtn${className ? ` ${className}` : ""}`}
        aria-label="Подтвердить почту"
        title="Почта не подтверждена"
        onClick={() => setOpen(true)}
      >
        <Mail size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
        <span className="verifyDot" aria-hidden="true" />
      </button>

      <ModalSheet
        className="games-sheet pf-sheet"
        open={open}
        onClose={() => {
          if (!resending) setOpen(false);
        }}
        title="Подтвердите почту"
      >
        <p>
          Адрес <strong>{user.email}</strong> ещё не подтверждён. Подтверждённая почта нужна для
          восстановления пароля, создания клубов и публикации открытых игр.
        </p>

        <button
          type="button"
          className="games-action"
          onClick={handleResendVerification}
          disabled={resending}
        >
          <Mail size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
          {resending ? "Отправляем…" : "Отправить ещё раз"}
        </button>
        <Link to="/cabinet/profile?tab=account" onClick={() => setOpen(false)} className="games-secondary">
          Изменить почту
        </Link>
      </ModalSheet>
    </>
  );
}
