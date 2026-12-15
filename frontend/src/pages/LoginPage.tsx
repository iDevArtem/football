// frontend/src/pages/LoginPage.tsx
import React, { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { Eye, EyeOff } from "lucide-react";
import { SocialAuthButtons } from "../components/SocialAuthButtons";
import { useAuth } from "../hooks/useAuth";

export function sanitizeNextPath(
  rawNext: string | null,
  fallback = "/cabinet"
): string {
  if (!rawNext) return fallback;
  const trimmed = rawNext.trim();
  if (!trimmed.startsWith("/") || trimmed.startsWith("//")) {
    return fallback;
  }
  return trimmed;
}

export function LoginPage() {
  const { user, loading: authLoading, loginWithEmail } = useAuth();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const rawNext = searchParams.get("next");
  const nextPath = sanitizeNextPath(rawNext, "/cabinet");
  const registerHref = rawNext
    ? `/register?next=${encodeURIComponent(rawNext)}`
    : "/register";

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
          <h1>Вход в игру</h1>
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
    if (!email.trim() || !password) {
      setError("Введите email и пароль");
      return;
    }

    setSubmitting(true);
    try {
      await loginWithEmail(email.trim(), password);
      navigate(nextPath, { replace: true });
    } catch (err: any) {
      setError(err?.message || "Неверный email или пароль");
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="auth">
      <section className="panel stack">
        <span className="eyebrow">Футбол 5×5</span>
        <h1>Вход в игру</h1>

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
            <label htmlFor="login-email">Электронная почта</label>
            <input
              id="login-email"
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
            <label htmlFor="login-password">Пароль</label>
            <div
              style={{
                position: "relative",
                display: "flex",
                alignItems: "center",
              }}
            >
              <input
                id="login-password"
                name="password"
                type={showPassword ? "text" : "password"}
                autoComplete="current-password"
                enterKeyHint="done"
                required
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Введите пароль"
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
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="btn primary"
          >
            {submitting ? "Входим..." : "Войти"}
          </button>
        </form>

        <div className="row between wrap">
          <Link to="/reset-password" className="btn ghost">
            Забыли пароль?
          </Link>
          <Link to={registerHref} className="btn ghost">
            Регистрация
          </Link>
        </div>
      </section>
    </div>
  );
}
