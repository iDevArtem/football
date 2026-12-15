// frontend/src/pages/RegisterPage.tsx
import React, { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { SocialAuthButtons } from "../components/SocialAuthButtons";
import { useAuth } from "../hooks/useAuth";
import { sanitizeNextPath } from "./LoginPage";

const MIN_PASSWORD_LENGTH = 8;

export function RegisterPage() {
  const { user, loading: authLoading, registerWithEmail } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const rawNext = searchParams.get("next");
  const nextPath = sanitizeNextPath(rawNext, "/cabinet");
  const loginHref = rawNext
    ? `/login?next=${encodeURIComponent(rawNext)}`
    : "/login";

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (authLoading) {
    return (
      <div className="auth">
        <section className="panel stack">
          <span className="eyebrow">Футбол 5×5</span>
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

    const cleanName = displayName.trim();
    const cleanEmail = email.trim();
    if (!cleanName) {
      setError("Укажите ваше имя");
      return;
    }
    if (!cleanEmail) {
      setError("Укажите email");
      return;
    }
    if (password.length < MIN_PASSWORD_LENGTH) {
      setError(
        `Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`
      );
      return;
    }

    setSubmitting(true);
    try {
      await registerWithEmail(cleanEmail, password, cleanName);
      navigate(nextPath, { replace: true });
    } catch (err: any) {
      setError(err?.message || "Не удалось завершить регистрацию");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth">
      <section className="panel stack">
        <span className="eyebrow">Футбол 5×5</span>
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
            <label htmlFor="register-name">Ваше имя</label>
            <input
              id="register-name"
              name="name"
              type="text"
              autoComplete="name"
              enterKeyHint="next"
              required
              maxLength={80}
              value={displayName}
              onChange={(e) => setDisplayName(e.target.value)}
              placeholder="Алексей Петров"
            />
          </div>

          <div className="field">
            <label htmlFor="register-email">Электронная почта</label>
            <input
              id="register-email"
              name="email"
              type="email"
              autoComplete="username"
              spellCheck={false}
              autoCapitalize="none"
              enterKeyHint="next"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="player@example.com"
            />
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
                minLength={MIN_PASSWORD_LENGTH}
                aria-describedby="register-password-hint"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Минимум 8 символов"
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
              Минимум {MIN_PASSWORD_LENGTH} символов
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
