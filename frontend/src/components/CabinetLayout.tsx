// frontend/src/components/CabinetLayout.tsx
import { useState, type ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import {
  CalendarDays,
  LayoutDashboard,
  Mail,
  Shield,
  Tickets,
  UserRound,
} from "lucide-react";
import { ApiError, apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import { Badge, PositionBadge } from "./ui/Badges";
import { PlayerAvatar } from "./ui/PlayerAvatar";
import { useToast } from "./ui/ToastContext";

const CABINET_TABS = [
  { to: "/cabinet", label: "Обзор", icon: LayoutDashboard, end: true },
  { to: "/cabinet/clubs", label: "Клубы", icon: Shield, end: false },
  { to: "/cabinet/games", label: "Игры", icon: CalendarDays, end: false },
  { to: "/cabinet/profile", label: "Профиль", icon: UserRound, end: false },
] as const;

function navLinkClass({ isActive }: { isActive: boolean }): string {
  return isActive ? "navit on" : "navit";
}

export function CabinetLayout({ children }: { children?: ReactNode }) {
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const [resending, setResending] = useState(false);

  const showVerifyBanner = Boolean(user?.email && !user.email_verified);
  const displayName =
    user?.display_name || user?.first_name || user?.email || "Игрок";
  const telegramConnected = Boolean(user?.telegram_id && user?.bot_started);

  const handleResendVerification = async () => {
    setResending(true);
    try {
      await apiRequest("/auth/resend-verification", { method: "POST" });
      hapticNotification("success");
      toast("Письмо со ссылкой отправлено! Проверьте почту.");
    } catch (err: unknown) {
      hapticNotification("error");
      if (err instanceof ApiError && err.status === 429) {
        const secondsMatch = err.message.match(/(\d+)/);
        toast(
          secondsMatch
            ? `Подождите ${secondsMatch[1]} сек. перед повторной отправкой`
            : "Слишком частые запросы. Подождите немного и попробуйте снова"
        );
      } else {
        toast(
          err instanceof Error ? err.message : "Не удалось отправить письмо"
        );
      }
    } finally {
      setResending(false);
    }
  };

  return (
    <>
      <div className="layout content cab">
        <aside className="sidebar">
          <section className="idcard">
            <Link to="/cabinet/profile" className="row">
              <PlayerAvatar
                name={displayName}
                avatarUrl={user?.avatar_url}
                size={50}
              />
              <b>{displayName}</b>
            </Link>
            <div className="row wrap">
              <PositionBadge code={user?.player_profile?.primary_position} />
              <Badge color={telegramConnected ? "green" : "blue"}>
                {telegramConnected ? "Telegram ✓" : "Telegram"}
              </Badge>
            </div>
          </section>

          <nav aria-label="Разделы кабинета">
            {CABINET_TABS.map((tab) => {
              const Icon = tab.icon;
              return (
                <NavLink
                  key={tab.to}
                  to={tab.to}
                  end={tab.end}
                  className={navLinkClass}
                >
                  <Icon
                    size={20}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>{tab.label}</span>
                </NavLink>
              );
            })}
          </nav>

          <div className="sidefoot">
            <NavLink to="/" end className={navLinkClass}>
              <Tickets
                size={20}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Афиша</span>
            </NavLink>
          </div>
        </aside>

        <main>
          {showVerifyBanner ? (
            <div className="verifyBar row between wrap">
              <span style={{ overflowWrap: "anywhere" }}>
                Подтвердите почту ({user?.email}) для создания клуба
              </span>
              <button
                type="button"
                className="btn secondary"
                onClick={handleResendVerification}
                disabled={resending}
              >
                <Mail
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>{resending ? "Отправляем..." : "Подтвердить"}</span>
              </button>
            </div>
          ) : null}

          {children ?? <Outlet />}
        </main>
      </div>

      <nav className="bottom" aria-label="Навигация кабинета">
        {CABINET_TABS.map((tab) => {
          const Icon = tab.icon;
          return (
            <NavLink
              key={tab.to}
              to={tab.to}
              end={tab.end}
              className={navLinkClass}
            >
              <Icon
                size={20}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>{tab.label}</span>
            </NavLink>
          );
        })}
      </nav>
    </>
  );
}
