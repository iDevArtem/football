// frontend/src/pages/RegisterPage.tsx
import React, { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { SocialAuthButtons } from "../components/SocialAuthButtons";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { formatAuthError, passwordHint, usernameHint, validUsername } from "../utils/authErrors";
import { sanitizeNextPath } from "./LoginPage";


export function RegisterPage() {
  const { limits } = useAppConfig();
  const { user, loading: authLoading, registerWithLogin } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const rawNext = searchParams.get("next");
  const nextPath = sanitizeNextPath(rawNext, "/cabinet");
  const loginHref = rawNext
    ? `/login?next=${encodeURIComponent(rawNext)}`
    : "/login";

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (authLoading) {
    return (
      <div className="auth">
        <section className="panel stack">
          <span className="eyebrow">Футбол</span>
          <h1>Регистрация</h1>
          <p className="muted">Проверяем авторизацию...</p>
        </section>
      </div>
    );
  }

  if (user) {
    return <Navigate to={nextPath} replace />;
  }

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    const cleanUsername = username.trim();
    if (!cleanUsername) {
      setError("Придумайте логин");
      return;
    }
    if (!validUsername(cleanUsername, limits)) {
      setError(usernameHint(limits));
      return;
    }
    if (limits && Array.from(password).length < limits.min_password_length) {
      setError(
        passwordHint(limits)
      );
      return;
    }

    setSubmitting(true);
    try {
      await registerWithLogin(cleanUsername, password);
      navigate(nextPath, { replace: true });
    } catch (err: unknown) {
      setError(formatAuthError(err, "Не удалось завершить регистрацию"));
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth">
      <section className="panel stack">
        <span className="eyebrow">Футбол</span>
        <h1>Регистрация</h1>

        <SocialAuthButtons
          onSuccess={() => navigate(nextPath, { replace: true })}
          onError={(msg) => setError(msg || null)}
        />

        {error ? (
          <p role="alert" className="red" aria-live="polite">
            {error}
          </p>
        ) : null}

        <form onSubmit={handleSubmit} className="stack">
          <div className="field">
            <label htmlFor="register-username">Логин</label>
            <input
              id="register-username"
              name="username"
              type="text"
              autoComplete="username"
              spellCheck={false}
              autoCapitalize="none"
              enterKeyHint="next"
              required
              minLength={limits?.min_username_length}
              maxLength={limits?.max_username_length}
              aria-describedby="register-username-hint"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              placeholder="alex_99"
            />
            <small id="register-username-hint">
              {usernameHint(limits)}
            </small>
          </div>

          <div className="field">
            <label htmlFor="register-password">Пароль</label>
            <div
              style={{
                position: "relative",
                display: "flex",
                alignItems: "center",
              }}
            >
              <input
                id="register-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="new-password"
                enterKeyHint="done"
                required
                minLength={limits?.min_password_length}
                aria-describedby="register-password-hint"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder={passwordHint(limits)}
                style={{ paddingRight: 46 }}
              />
              <button
                type="button"
                className="ib"
                style={{ position: "absolute", right: 1 }}
                aria-pressed={showPassword}
                aria-label={showPassword ? "Скрыть пароль" : "Показать пароль"}
                title={showPassword ? "Скрыть пароль" : "Показать пароль"}
                onClick={() => setShowPassword((prev) => !prev)}
              >
                {showPassword ? (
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
            <small id="register-password-hint">
              {passwordHint(limits)}
            </small>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="btn primary"
          >
            {submitting ? "Создаём аккаунт..." : "Зарегистрироваться"}
          </button>
        </form>

        <Link to={loginHref} className="btn ghost">
          Вернуться ко входу
        </Link>
      </section>
    </div>
  );
}
