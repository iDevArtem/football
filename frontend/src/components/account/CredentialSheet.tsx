import { useState, type FormEvent } from "react";
import type { User, FieldLimits } from "../../types/domain";
import { passwordHint, usernameHint } from "../../utils/authErrors";
import { credentialRequest, type CredentialMode } from "./credentials";
import { apiRequest } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { formatAuthError as getErrorMessage } from "../../utils/authErrors";
import { useToast } from "../ui/ToastContext";
import { ModalSheet } from "../ui/ModalSheet";

const failures = {
  email: "Не удалось привязать электронную почту",
  password: "Не удалось сменить пароль",
  login: "Не удалось задать логин",
};

export function CredentialSheet({
  mode,
  user,
  limits,
  onClose,
  onWarning,
}: {
  mode: CredentialMode | null;
  user: User;
  limits?: FieldLimits;
  onClose: () => void;
  onWarning: (message: string | null) => void;
}) {
  const { refreshUser } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const hasPassword = user.providers.password;
  const titles = {
    login: "Задать логин",
    email: user.email ? "Изменить почту" : "Добавить почту",
    password: hasPassword ? "Смена пароля" : "Установка пароля",
  };

  function close() {
    if (saving) return;
    setError(null);
    onClose();
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mode || saving) return;
    const request = credentialRequest(mode, new FormData(event.currentTarget), hasPassword, limits);
    if (typeof request === "string") {
      setError(request);
      return;
    }
    setSaving(true);
    setError(null);
    try {
      const options = { method: "POST", body: JSON.stringify(request.body) };
      if (mode === "email") {
        const res = await apiRequest<{ user: User; verification_sent: boolean | null }>(
          request.path,
          options,
        );
        await refreshUser();
        const failed = !res.user.email_verified && res.verification_sent !== true;
        const message = failed
          ? "Почта сохранена, но письмо не отправлено. Нажмите «Отправить ещё раз»."
          : res.user.email_verified
            ? "Почта сохранена"
            : "Письмо отправлено. Проверьте почту.";
        hapticNotification(failed ? "error" : "success");
        onWarning(failed ? message : null);
        toast(message, failed ? "error" : "info");
      } else {
        await apiRequest(request.path, options);
        await refreshUser();
        hapticNotification("success");
        toast(mode === "login" ? "Логин успешно задан" : "Пароль успешно обновлён");
      }
      onClose();
    } catch (err: unknown) {
      hapticNotification("error");
      setError(getErrorMessage(err, failures[mode]));
    } finally {
      setSaving(false);
    }
  }

  return (
    <ModalSheet
      className="games-sheet pf-sheet board-form ac-sheet"
      open={mode !== null}
      onClose={close}
      title={mode && titles[mode]}
    >
      <form key={mode} className="stack" onSubmit={submit}>
        {mode === "email" && (
          <>
            <p className="muted">
              Почта используется для восстановления пароля и подтверждения профиля при создании клубов.
            </p>
            <label className="field">
              Эл. почта
              <input
                type="email"
                name="email"
                autoComplete="email"
                defaultValue={user.email || ""}
                placeholder="name@example.com"
                required
                disabled={saving}
              />
            </label>
          </>
        )}
        {mode === "login" && (
          <>
            <p className="muted">Логин задаётся один раз и используется для входа вместе с паролем.</p>
            <label className="field">
              Логин
              <input
                type="text"
                autoComplete="username"
                name="username"
                placeholder="alex_99"
                minLength={limits?.min_username_length}
                maxLength={limits?.max_username_length}
                autoCapitalize="none"
                spellCheck={false}
                required
                disabled={saving}
              />
              <small>{usernameHint(limits)}</small>
            </label>
          </>
        )}
        {mode === "password" && hasPassword && (
          <label className="field">
            Текущий пароль
            <input
              type="password"
              autoComplete="current-password"
              name="current"
              required
              disabled={saving}
            />
          </label>
        )}
        {(mode === "password" || (mode === "login" && !hasPassword)) && (
          <label className="field">
            {mode === "login" ? "Пароль" : "Новый пароль"}
            <input
              type="password"
              autoComplete="new-password"
              name="password"
              placeholder={passwordHint(limits)}
              minLength={limits?.min_password_length}
              required
              disabled={saving}
            />
          </label>
        )}
        {mode === "password" && (
          <label className="field">
            Повторите новый пароль
            <input
              type="password"
              autoComplete="new-password"
              name="confirm"
              placeholder="Повторите пароль"
              minLength={limits?.min_password_length}
              required
              disabled={saving}
            />
          </label>
        )}
        {error && (
          <small className="red" role="alert">
            {error}
          </small>
        )}
        <div className="row wrap">
          <button type="submit" className="btn primary" disabled={saving}>
            {saving ? "Сохраняем…" : mode === "password" ? "Сохранить пароль" : "Сохранить"}
          </button>
          <button type="button" className="btn ghost" disabled={saving} onClick={close}>
            Отмена
          </button>
        </div>
      </form>
    </ModalSheet>
  );
}
