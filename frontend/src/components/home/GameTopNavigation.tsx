import { useEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ChartNoAxesColumn, CircleUserRound, Dumbbell, Goal, GraduationCap, ListChecks,
  LogIn, MapPin, Menu, Settings, Shield, UserPlus, Users, Wallet, X,
  type LucideIcon,
} from "lucide-react";
import type { User } from "../../types/domain";
import { PlayerAvatar } from "../ui/PlayerAvatar";

type Entry = [string, string, LucideIcon];
const catalog: Entry[] = [
  ["Моё поле", "/my-field", Goal],
  ["Клубы", "/clubs", Shield],
  ["Площадки", "/venues", MapPin],
  ["Игроки", "/cabinet/community?tab=players", Users],
  ["Тренеры", "/training?tab=services&category=coaches", GraduationCap],
  ["Тренировки", "/training", Dumbbell],
  ["Услуги", "/training?tab=services", ListChecks],
];
const profile: Entry[] = [
  ["Мой профиль", "/cabinet/profile", CircleUserRound],
  ["Мои клубы", "/cabinet/clubs", Shield],
  ["Мои игры", "/cabinet/games", ListChecks],
  ["Статистика", "/cabinet/profile?tab=rating", ChartNoAxesColumn],
  ["Финансы", "/cabinet/finance", Wallet],
  ["Доступ и уведомления", "/cabinet/profile?tab=account", Settings],
];
const guest: Entry[] = [
  ["Войти", "/login", LogIn],
  ["Регистрация", "/register", UserPlus],
];

export function GameTopNavigation({ user }: { user: User | null }) {
  const [open, setOpen] = useState<"catalog" | "profile" | null>(null);
  const header = useRef<HTMLElement>(null);
  const name = user?.display_name || user?.first_name || user?.username || user?.email || "Игрок";
  const unverified = user?.email && !user.email_verified;

  useEffect(() => {
    if (!open) return;
    function dismiss(event: Event) {
      if (!header.current?.contains(event.target as Node)) setOpen(null);
    }
    function escape(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      header.current?.querySelector<HTMLButtonElement>('[aria-expanded="true"]')?.focus();
      setOpen(null);
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [open]);

  return (
    <header className="game-top" ref={header}>
      {(["catalog", "profile"] as const).map((id) => {
        const left = id === "catalog";
        const label = left ? "Каталоги" : "Меню профиля";
        const expanded = open === id;
        const entries = left ? catalog : user ? profile : guest;
        return (
          <div key={id} className="game-menu">
            <button
              type="button"
              aria-label={!left && unverified ? label + " — почта не подтверждена" : label}
              aria-expanded={expanded}
              aria-controls={expanded ? id + "-links" : undefined}
              onClick={() => setOpen(expanded ? null : id)}
            >
              {left ? (
                expanded ? <X aria-hidden="true" /> : <Menu aria-hidden="true" />
              ) : user ? (
                <>
                  <PlayerAvatar name={name} avatarUrl={user.avatar_url} />
                  {unverified && <span className="dk-face-dot" />}
                </>
              ) : <CircleUserRound aria-hidden="true" />}
            </button>
            {expanded && (
              <nav id={id + "-links"} aria-label={label}>
                <strong>{left ? label : user ? name : "Профиль"}</strong>
                {entries.map(([title, to, Icon]) => (
                  <Link key={to} to={to} onClick={() => setOpen(null)}>
                    <Icon size={19} aria-hidden="true" />
                    {title}
                  </Link>
                ))}
              </nav>
            )}
          </div>
        );
      })}
    </header>
  );
}
