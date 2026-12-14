// frontend/src/components/Navbar.tsx
import { Link, NavLink, useNavigate } from "react-router-dom";
import { AppWindow, Calendar, LogIn, LogOut, Shield, Users } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";

export function Navbar() {
  const { user, loading, isAdmin, logout } = useAuth();
  const { isTma } = useTelegram();
  const navigate = useNavigate();

  const displayName =
    user?.display_name || user?.first_name || user?.email || "Игрок";

  const handleLogout = () => {
    logout();
    navigate("/");
  };

  return (
    <header className="sticky top-0 z-50 bg-slate-900/90 backdrop-blur-md border-b border-slate-800">
      <div className="max-w-6xl mx-auto px-4 h-16 flex items-center justify-between gap-3">
        <Link to="/" className="flex items-center gap-3 shrink-0">
          <div className="w-10 h-10 rounded-xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center text-xl shadow-lg shadow-emerald-500/20">
            ⚽
          </div>
          <div className="hidden sm:block">
            <h1 className="font-bold text-base leading-tight tracking-tight text-white">
              Футбол 5х5
            </h1>
            <p className="text-xs text-slate-400">Платформа клубов</p>
          </div>
        </Link>

        {/* Primary Navigation */}
        <nav className="flex items-center bg-slate-800/80 p-1 rounded-xl border border-slate-700/60 text-xs font-medium">
          <NavLink
            to="/"
            end
            className={({ isActive }) =>
              `px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                isActive
                  ? "bg-emerald-500 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`
            }
          >
            <Calendar className="w-3.5 h-3.5" />
            <span>Афиша</span>
          </NavLink>

          <NavLink
            to="/clubs"
            className={({ isActive }) =>
              `px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                isActive
                  ? "bg-emerald-500 text-white shadow-sm"
                  : "text-slate-400 hover:text-slate-200"
              }`
            }
          >
            <Users className="w-3.5 h-3.5" />
            <span>Клубы</span>
          </NavLink>

          {user && (
            <NavLink
              to="/cabinet"
              className={({ isActive }) =>
                `px-3 py-1.5 rounded-lg flex items-center gap-1.5 transition-all ${
                  isActive
                    ? "bg-emerald-500 text-white shadow-sm"
                    : "text-slate-400 hover:text-slate-200"
                }`
              }
            >
              <AppWindow className="w-3.5 h-3.5" />
              <span>Кабинет</span>
            </NavLink>
          )}
        </nav>

        {/* User profile / Login */}
        <div className="shrink-0">
          {loading ? (
            <div className="w-8 h-8 rounded-full border-2 border-emerald-500/20 border-t-emerald-500 animate-spin" />
          ) : user ? (
            <div className="flex items-center gap-2">
              <Link
                to="/cabinet/profile"
                className="text-right hidden sm:block hover:opacity-80 transition"
              >
                <p className="text-xs font-semibold text-slate-200 flex items-center justify-end gap-1">
                  {isAdmin && <Shield className="w-3 h-3 text-emerald-400" />}
                  <span className="max-w-[140px] truncate">{displayName}</span>
                </p>
                <p className="text-[10px] text-slate-400 uppercase tracking-wider">
                  {isAdmin ? "admin" : "player"}
                </p>
              </Link>
              {!isTma && (
                <button
                  type="button"
                  onClick={handleLogout}
                  title="Выйти"
                  className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-red-400 hover:bg-slate-700/60 transition"
                >
                  <LogOut className="w-4 h-4" />
                </button>
              )}
            </div>
          ) : !isTma ? (
            <div className="flex items-center gap-2">
              <Link
                to="/register"
                className="hidden sm:inline-flex px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 text-xs font-semibold transition"
              >
                Регистрация
              </Link>
              <Link
                to="/login"
                className="px-3.5 py-1.5 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 text-white text-xs font-semibold hover:brightness-110 active:scale-95 transition shadow-sm flex items-center gap-1.5"
              >
                <LogIn className="w-3.5 h-3.5" />
                <span>Войти</span>
              </Link>
            </div>
          ) : null}
        </div>
      </div>
    </header>
  );
}
