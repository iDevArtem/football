// frontend/src/components/CabinetLayout.tsx
import type { ReactNode } from "react";
import { Link, NavLink, Outlet } from "react-router-dom";
import {
  CalendarDays,
  LayoutDashboard,
  Shield,
  Tickets,
  UserRound,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { EmailVerifyTrigger } from "./EmailVerifyTrigger";
import { Badge, PositionBadge } from "./ui/Badges";
import { PlayerAvatar } from "./ui/PlayerAvatar";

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

  const hasUnverifiedEmail = Boolean(user?.email && !user.email_verified);
  const displayName =
    user?.display_name ||
    user?.first_name ||
    user?.username ||
    user?.email ||
    "Игрок";
  const telegramConnected = Boolean(user?.telegram_id && user?.bot_started);

  return (
    <>
      <div className="layout content cab">
        <aside className="sidebar">
          <section className="idcard">
            <div className="row between" style={{ gap: 8 }}>
              <Link to="/cabinet/profile" className="row" style={{ minWidth: 0, flex: 1 }}>
                <span className="avatarWrap">
                  <PlayerAvatar
                    name={displayName}
                    avatarUrl={user?.avatar_url}
                    size={50}
                  />
                  {hasUnverifiedEmail ? (
                    <span className="verifyDot" aria-hidden="true" />
                  ) : null}
                </span>
                <b>{displayName}</b>
              </Link>
              <EmailVerifyTrigger />
            </div>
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

        <main>{children ?? <Outlet />}</main>
      </div>
    </>
  );
}
