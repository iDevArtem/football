// frontend/src/components/CabinetLayout.tsx
import React, { useState } from "react";
import { NavLink, Outlet } from "react-router-dom";
import {
  AlertTriangle,
  CalendarDays,
  CheckCircle2,
  LayoutDashboard,
  Mail,
  Shield,
  UserCircle,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";

const CABINET_TABS = [
  { to: "/cabinet", label: "Обзор", icon: LayoutDashboard, end: true },
  { to: "/cabinet/clubs", label: "Клубы", icon: Shield, end: false },
  { to: "/cabinet/games", label: "Игры", icon: CalendarDays, end: false },
  { to: "/cabinet/profile", label: "Профиль", icon: UserCircle, end: false },
] as const;

export function CabinetLayout({ children }: { children?: React.ReactNode }) {
  const { user, isAdmin } = useAuth();
  const [resending, setResending] = useState(false);
  const [resendSuccess, setResendSuccess] = useState(false);
  const [resendError, setResendError] = useState<string | null>(null);

  const showVerifyBanner = Boolean(user && user.email && !user.email_verified);
  const displayName =
    user?.display_name || user?.first_name || user?.email || "Игрок";

  const handleResendVerification = async () => {
    setResending(true);
    setResendError(null);
    setResendSuccess(false);
    try {
      await apiRequest("/auth/resend-verification", { method: "POST" });
      setResendSuccess(true);
    } catch (err: any) {
      setResendError(err?.message || "Не удалось отправить письмо");
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="max-w-6xl mx-auto px-4 py-6 pb-24 md:pb-10">
      <div className="flex flex-col md:flex-row gap-6 items-start">
        {/* Desktop Sidebar */}
        <aside className="hidden md:flex flex-col w-60 shrink-0 sticky top-24 bg-slate-900 border border-slate-800 rounded-3xl p-4 space-y-4">
          <div className="px-3 py-2.5 rounded-2xl bg-slate-950/70 border border-slate-800/80">
            <p className="text-xs font-bold text-white truncate">{displayName}</p>
            <p className="text-[11px] text-slate-400 truncate mt-0.5">
              {user?.email || (user?.telegram_username ? `@${user.telegram_username}` : "Личный кабинет")}
            </p>
            {isAdmin && (
              <span className="mt-2 inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 text-[10px] font-semibold">
                Суперадмин
              </span>
            )}
          </div>

          <nav className="space-y-1">
            {CABINET_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <NavLink
                  key={tab.to}
                  to={tab.to}
                  end={tab.end}
                  className={({ isActive }) =>
                    `flex items-center gap-2.5 px-3.5 py-2.5 rounded-xl text-xs font-semibold transition ${
                      isActive
                        ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                        : "text-slate-400 hover:text-slate-100 hover:bg-slate-800/60 border border-transparent"
                    }`
                  }
                >
                  <Icon className="w-4 h-4 shrink-0" />
                  <span>{tab.label}</span>
                </NavLink>
              );
            })}
          </nav>
        </aside>

        {/* Main Content */}
        <div className="flex-1 min-w-0 w-full space-y-5">
          {showVerifyBanner && (
            <div className="rounded-2xl bg-amber-500/10 border border-amber-500/30 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="flex items-start gap-3">
                <AlertTriangle className="w-5 h-5 text-amber-400 shrink-0 mt-0.5" />
                <div className="space-y-1">
                  <p className="text-xs font-bold text-amber-200">
                    Email не подтверждён ({user?.email})
                  </p>
                  <p className="text-xs text-amber-300/80 leading-relaxed">
                    Подтвердите почту, чтобы создавать новые клубы и безопасно восстанавливать доступ.
                  </p>
                  {resendError && (
                    <p className="text-xs text-red-400 font-medium">{resendError}</p>
                  )}
                  {resendSuccess && (
                    <p className="text-xs text-emerald-400 font-medium flex items-center gap-1">
                      <CheckCircle2 className="w-3.5 h-3.5" />
                      Письмо со ссылкой отправлено! Проверьте почту.
                    </p>
                  )}
                </div>
              </div>

              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resending}
                className="shrink-0 px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 font-bold text-xs flex items-center justify-center gap-1.5 transition"
              >
                <Mail className="w-3.5 h-3.5" />
                {resending ? "Отправляем..." : "Отправить письмо повторно"}
              </button>
            </div>
          )}

          {children ?? <Outlet />}
        </div>
      </div>

      {/* Mobile / TMA Bottom Tab Bar */}
      <nav
        aria-label="Навигация кабинета"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-slate-900/95 backdrop-blur-md border-t border-slate-800 px-2 py-1.5"
      >
        <div className="grid grid-cols-4 gap-1 max-w-md mx-auto">
          {CABINET_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <NavLink
                key={tab.to}
                to={tab.to}
                end={tab.end}
                className={({ isActive }) =>
                  `flex flex-col items-center justify-center gap-1 py-1.5 px-2 rounded-xl text-[11px] font-medium transition ${
                    isActive
                      ? "text-emerald-400 bg-emerald-500/10"
                      : "text-slate-400 hover:text-slate-200"
                  }`
                }
              >
                <Icon className="w-4 h-4" />
                <span>{tab.label}</span>
              </NavLink>
            );
          })}
        </div>
      </nav>
    </div>
  );
}
