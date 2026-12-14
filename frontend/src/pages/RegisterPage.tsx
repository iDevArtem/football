// frontend/src/pages/RegisterPage.tsx
import React, { useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import { AlertCircle, Lock, Mail, User, UserPlus } from "lucide-react";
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
  const loginHref = rawNext ? `/login?next=${encodeURIComponent(rawNext)}` : "/login";

  const [displayName, setDisplayName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400">Проверяем авторизацию...</p>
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
      setError(`Пароль должен содержать минимум ${MIN_PASSWORD_LENGTH} символов`);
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
    <div className="max-w-md mx-auto px-4 py-10 sm:py-14">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 shadow-2xl space-y-6">
        <div className="grid grid-cols-2 gap-1 p-1 rounded-xl bg-slate-950 border border-slate-800 text-xs font-semibold">
          <Link
            to={loginHref}
            className="py-2 text-center rounded-lg text-slate-400 hover:text-slate-100 transition"
          >
            Вход
          </Link>
          <span className="py-2 text-center rounded-lg bg-emerald-500 text-white shadow-sm">
            Регистрация
          </span>
        </div>

        <div className="text-center space-y-2">
          <div className="w-12 h-12 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-400 flex items-center justify-center mx-auto">
            <UserPlus className="w-6 h-6" />
          </div>
          <h2 className="text-xl font-extrabold text-white">Регистрация</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Telegram не обязателен — создайте профиль по email и записывайтесь на матчи прямо в браузере
          </p>
        </div>

        {error && (
          <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-start gap-2">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{error}</span>
          </div>
        )}

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1.5">
              Имя (отображается в составе)
            </label>
            <div className="relative">
              <User className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="text"
                autoComplete="name"
                required
                maxLength={80}
                value={displayName}
                onChange={(e) => setDisplayName(e.target.value)}
                placeholder="Алексей Петров"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1.5">
              Email
            </label>
            <div className="relative">
              <Mail className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="email"
                autoComplete="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="player@example.com"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
          </div>

          <div>
            <label className="text-[11px] font-semibold text-slate-300 block mb-1.5">
              Пароль (минимум {MIN_PASSWORD_LENGTH} символов)
            </label>
            <div className="relative">
              <Lock className="w-4 h-4 text-slate-500 absolute left-3.5 top-1/2 -translate-y-1/2" />
              <input
                type="password"
                autoComplete="new-password"
                required
                minLength={MIN_PASSWORD_LENGTH}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Минимум 8 символов"
                className="w-full pl-10 pr-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500 transition"
              />
            </div>
          </div>

          <button
            type="submit"
            disabled={submitting}
            className="w-full py-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:brightness-110 disabled:opacity-50 text-white font-bold text-xs shadow-lg shadow-emerald-500/20 active:scale-[0.99] transition"
          >
            {submitting ? "Создаём аккаунт..." : "Создать аккаунт"}
          </button>
        </form>

        <SocialAuthButtons
          onSuccess={() => navigate(nextPath, { replace: true })}
          onError={(msg) => setError(msg)}
        />

        <p className="text-center text-xs text-slate-400 pt-2 border-t border-slate-800">
          Уже есть аккаунт?{" "}
          <Link to={loginHref} className="text-emerald-400 hover:text-emerald-300 font-semibold">
            Войти
          </Link>
        </p>
      </div>
    </div>
  );
}
