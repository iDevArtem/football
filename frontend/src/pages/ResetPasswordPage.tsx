// frontend/src/pages/ResetPasswordPage.tsx
import React, { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { CheckCircle2, Eye, EyeOff } from "lucide-react";
import { apiRequest } from "../api/client";

const MIN_PASSWORD_LENGTH = 8;

export function ResetPasswordPage() {
  const [searchParams] = useSearchParams();
  const token = searchParams.get("token")?.trim() || "";

  // Mode 1: Request reset email
  const [email, setEmail] = useState("");
  const [requestSent, setRequestSent] = useState(false);

  // Mode 2: Set new password with token
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showNewPassword, setShowNewPassword] = useState(false);
  const [showConfirmPassword, setShowConfirmPassword] = useState(false);
  const [resetDone, setResetDone] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleRequestReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!email.trim()) {
      setError("Введите email");
      return;
    }

    setSubmitting(true);
    try {
      await apiRequest("/auth/forgot-password", {
        method: "POST",
        body: JSON.stringify({ email: email.trim() }),
      });
      setRequestSent(true);
    } catch (err: any) {
      setError(
        err?.message || "Не удалось отправить письмо для сброса пароля"
      );
    } finally {
      setSubmitting(false);
    }
  };

  const handleConfirmReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (newPassword.length < MIN_PASSWORD_LENGTH) {
      setError(
        `Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`
      );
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
    } catch (err: any) {
      setError(
        err?.message ||
          "Не удалось обновить пароль. Возможно, ссылка устарела."
      );
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth">
      <section className="panel stack">
        <span className="eyebrow">Футбол 5×5</span>
        <h1>{token ? "Новый пароль" : "Сброс пароля"}</h1>

        {error ? (
          <p role="alert" className="red" aria-live="polite">
            {error}
          </p>
        ) : null}

        {!token ? (
          requestSent ? (
            <>
              <div className="callout stack">
                <span className="green">
                  <CheckCircle2
                    size={28}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                </span>
                <b>Письмо отправлено</b>
                <p className="muted">
                  Если аккаунт с адресом <strong>{email}</strong>{" "}
                  зарегистрирован, на него придёт инструкция по смене пароля.
                </p>
              </div>
              <Link to="/login" className="btn primary">
                Вернуться ко входу
              </Link>
            </>
          ) : (
            <>
              <p className="muted">
                Укажите email — мы отправим ссылку для сброса пароля.
              </p>
              <form onSubmit={handleRequestReset} className="stack">
                <div className="field">
                  <label htmlFor="reset-email">Электронная почта</label>
                  <input
                    id="reset-email"
                    name="email"
                    type="email"
                    autoComplete="username"
                    spellCheck={false}
                    autoCapitalize="none"
                    enterKeyHint="done"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="player@example.com"
                  />
                </div>

                <button
                  type="submit"
                  disabled={submitting}
                  className="btn primary"
                >
                  {submitting ? "Отправляем..." : "Получить ссылку"}
                </button>
              </form>
              <Link to="/login" className="btn ghost">
                Вернуться ко входу
              </Link>
            </>
          )
        ) : resetDone ? (
          <>
            <div className="callout stack">
              <span className="green">
                <CheckCircle2
                  size={28}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
              </span>
              <b>Пароль успешно изменён</b>
              <p className="muted">Теперь вы можете войти с новым паролем.</p>
            </div>
            <Link to="/login" className="btn primary">
              Перейти ко входу
            </Link>
          </>
        ) : (
          <>
            <p className="muted">
              Придумайте надёжный новый пароль для вашего аккаунта.
            </p>
            <form onSubmit={handleConfirmReset} className="stack">
              <div className="field">
                <label htmlFor="reset-new-password">Новый пароль</label>
                <div
                  style={{
                    position: "relative",
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  <input
                    id="reset-new-password"
                    name="new-password"
                    type={showNewPassword ? "text" : "password"}
                    autoComplete="new-password"
                    enterKeyHint="next"
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    aria-describedby="reset-password-hint"
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    placeholder="Минимум 8 символов"
                    style={{ paddingRight: 46 }}
                  />
                  <button
                    type="button"
                    className="ib"
                    style={{ position: "absolute", right: 1 }}
                    aria-pressed={showNewPassword}
                    aria-label={
                      showNewPassword ? "Скрыть пароль" : "Показать пароль"
                    }
                    title={
                      showNewPassword ? "Скрыть пароль" : "Показать пароль"
                    }
                    onClick={() => setShowNewPassword((prev) => !prev)}
                  >
                    {showNewPassword ? (
                      <EyeOff
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                    ) : (
                      <Eye
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </div>
                <small id="reset-password-hint">
                  Минимум {MIN_PASSWORD_LENGTH} символов
                </small>
              </div>

              <div className="field">
                <label htmlFor="reset-confirm-password">
                  Повторите пароль
                </label>
                <div
                  style={{
                    position: "relative",
                    display: "flex",
                    alignItems: "center",
                  }}
                >
                  <input
                    id="reset-confirm-password"
                    name="confirm-password"
                    type={showConfirmPassword ? "text" : "password"}
                    autoComplete="new-password"
                    enterKeyHint="done"
                    required
                    minLength={MIN_PASSWORD_LENGTH}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    placeholder="Повторите пароль"
                    style={{ paddingRight: 46 }}
                  />
                  <button
                    type="button"
                    className="ib"
                    style={{ position: "absolute", right: 1 }}
                    aria-pressed={showConfirmPassword}
                    aria-label={
                      showConfirmPassword ? "Скрыть пароль" : "Показать пароль"
                    }
                    title={
                      showConfirmPassword ? "Скрыть пароль" : "Показать пароль"
                    }
                    onClick={() => setShowConfirmPassword((prev) => !prev)}
                  >
                    {showConfirmPassword ? (
                      <EyeOff
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                    ) : (
                      <Eye
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="submit"
                disabled={submitting}
                className="btn primary"
              >
                {submitting ? "Сохраняем..." : "Сохранить пароль"}
              </button>
            </form>
            <Link to="/login" className="btn ghost">
              Вернуться ко входу
            </Link>
          </>
        )}
      </section>
    </div>
  );
}
