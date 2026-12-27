// frontend/src/pages/ResetPasswordPage.tsx
import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2 } from "lucide-react";
import { PasswordField } from "../components/entry/EntryForm";
import { entryLink } from "../components/entry/entry";
import { apiRequest } from "../api/client";
import { useAppConfig } from "../hooks/useAppConfig";
import { formatAuthError, passwordHint } from "../utils/authErrors";

export function ResetPasswordPage() {
  const { limits } = useAppConfig();
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() || "";

  // Mode 1: Request reset link by login or email
  const [identifier, setIdentifier] = useState("");
  const [requestSent, setRequestSent] = useState(false);

  // Mode 2: Set new password with token
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [resetDone, setResetDone] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!identifier.trim()) {
      setError("Введите логин или email");
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ identifier: identifier.trim() }),
      });
      setRequestSent(true);
    } catch (err) {
      setError(formatAuthError(err, "Не удалось отправить ссылку для сброса пароля"));
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (limits && Array.from(newPassword).length < limits.min_password_length) {
      setError(passwordHint(limits));
      return;
    }
    if (newPassword !== confirmPassword) {
      setError("Пароли не совпадают");
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest("/auth/reset-password", {
        method: "POST",
        body: JSON.stringify({ token, new_password: newPassword }),
      });
      setResetDone(true);
    } catch (err) {
      setError(formatAuthError(err, "Не удалось обновить пароль. Возможно, ссылка устарела."));
    } finally {
      setSubmitting(false);
    }
  };

  const login = entryLink("/login", searchParams.get("next"));
  const complete = token ? resetDone : requestSent;
  return (
    <>
      <h1>
        {token
          ? resetDone
            ? "Пароль изменён"
            : "Смена пароля"
          : requestSent
            ? "Запрос отправлен"
            : "Сброс пароля"}
      </h1>
      {complete ? (
        <>
          <div className="entry-success" role="status">
            <CheckCircle2 size={27} />
            <p>
              {resetDone
                ? "Теперь можно войти с новым паролем."
                : "Если аккаунт найден, ссылка придёт на привязанную почту или в Telegram."}
            </p>
          </div>
          <Link to={login} className="entry-primary">
            Вернуться ко входу
          </Link>
        </>
      ) : (
        <>
          {!token && (
            <p>
              Укажите логин или почту. Ссылку для сброса пароля отправим на привязанную почту или в Telegram.
            </p>
          )}
          <form onSubmit={token ? handleConfirmReset : handleRequestReset}>
            {token ? (
              <>
                <PasswordField
                  id="reset-new-password"
                  name="new-password"
                  label="Новый пароль"
                  value={newPassword}
                  onChange={setNewPassword}
                  limits={limits}
                  next
                />
                <PasswordField
                  id="reset-confirm-password"
                  name="confirm-password"
                  label="Повторите пароль"
                  value={confirmPassword}
                  onChange={setConfirmPassword}
                  limits={limits}
                  confirm
                />
              </>
            ) : (
              <div className="entry-field">
                <label htmlFor="reset-identifier">Логин или почта</label>
                <input
                  id="reset-identifier"
                  name="identifier"
                  type="text"
                  autoComplete="username"
                  spellCheck={false}
                  autoCapitalize="none"
                  enterKeyHint="done"
                  required
                  value={identifier}
                  onChange={(e) => setIdentifier(e.target.value)}
                  placeholder="Логин или email"
                />
              </div>
            )}
            {error && <p role="alert">{error}</p>}
            <button type="submit" disabled={submitting} className="entry-primary">
              {token
                ? submitting
                  ? "Сохраняем…"
                  : "Сохранить пароль"
                : submitting
                  ? "Отправляем…"
                  : "Получить ссылку"}
            </button>
          </form>
          <Link to={login} className="entry-return">
            Вернуться ко входу
          </Link>
        </>
      )}
    </>
  );
}
