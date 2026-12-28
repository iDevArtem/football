import { useEffect, useState } from "react";
import { GoogleButton } from "../GoogleButton";
import { apiRequest } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { formatAuthError as getErrorMessage } from "../../utils/authErrors";
import { useToast } from "../ui/ToastContext";
import { ModalSheet } from "../ui/ModalSheet";

export function GoogleLink({
  open,
  setOpen,
  clientId,
}: {
  open: boolean;
  setOpen: (open: boolean) => void;
  clientId: string;
}) {
  const { refreshUser } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const [googleBusy, setGoogleBusy] = useState(false);
  const [googleModalError, setGoogleModalError] = useState<string | null>(null);

  useEffect(() => {
    if (open) setGoogleModalError(null);
  }, [open]);

  async function link(credential: string) {
    setGoogleBusy(true);
    setGoogleModalError(null);
    try {
      await apiRequest("/auth/link/google", {
        method: "POST",
        body: JSON.stringify({ id_token: credential }),
      });
      await refreshUser();
      hapticNotification("success");
      setOpen(false);
      toast("Аккаунт Google успешно привязан");
    } catch (err: unknown) {
      hapticNotification("error");
      setGoogleModalError(getErrorMessage(err, "Не удалось привязать Google"));
    } finally {
      setGoogleBusy(false);
    }
  }

  return (
    <ModalSheet
      className="games-sheet pf-sheet board-form ac-sheet"
      open={open}
      onClose={() => {
        if (!googleBusy) setOpen(false);
      }}
      title="Привязать Google"
    >
      <div className="stack">
        <p className="muted">Выберите Google-аккаунт для быстрого входа в личный кабинет.</p>
        {clientId ? (
          <GoogleButton clientId={clientId} width={280} onCredential={link} onError={setGoogleModalError} />
        ) : (
          <p className="muted">Google OAuth не настроен для этого окружения.</p>
        )}
        {googleBusy ? <p className="muted">Привязываем аккаунт...</p> : null}
        {googleModalError ? (
          <small className="red" role="alert">
            {googleModalError}
          </small>
        ) : null}
        <div>
          <button type="button" className="btn ghost" disabled={googleBusy} onClick={() => setOpen(false)}>
            Отмена
          </button>
        </div>
      </div>
    </ModalSheet>
  );
}
