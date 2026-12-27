import { type ReactNode, useState } from "react";
import { createPortal } from "react-dom";
import {
  Bell,
  CalendarDays,
  ChartNoAxesColumn,
  Check,
  ChevronRight,
  CircleUserRound,
  ContactRound,
  Dumbbell,
  Goal,
  GraduationCap,
  History,
  ListChecks,
  LogIn,
  Menu,
  MapPin,
  Radio,
  Settings,
  Shield,
  ShieldCheck,
  Trophy,
  UserPlus,
  Users,
  Wallet,
  type LucideIcon,
} from "lucide-react";
import type { User } from "../../types/domain";
import { ModalSheet } from "../ui/ModalSheet";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { destinations, primary, type Destination } from "./navigation";
import { primaryIcons, SceneLink } from "./SceneLink";
import "../../styles/navigation.css";

type Entry = [Destination, LucideIcon];
const catalog: Entry[] = [
  ["mine", Goal],
  ["live", Radio],
  ["players", Users],
  ["clubs", Shield],
  ["venues", MapPin],
  ["lessons", Dumbbell],
  ["coaches", GraduationCap],
  ["services", ListChecks],
];
const personal: Entry[] = [
  ["inbox", Bell],
  ["myGames", CalendarDays],
  ["history", History],
  ["myClubs", Shield],
  ["rating", ChartNoAxesColumn],
  ["awards", Trophy],
  ["finance", Wallet],
  ["contacts", ContactRound],
  ["safety", ShieldCheck],
  ["account", Settings],
];
const guest: Entry[] = [
  ["login", LogIn],
  ["register", UserPlus],
];
type Tab = "catalog" | "profile";
interface MenuProps {
  user: User | null;
  city?: string;
  catalogExtra?: ReactNode;
  compact?: boolean;
  demoCalls?: () => void;
}

export function GameTopNavigation({ user, city, catalogExtra, compact, demoCalls }: MenuProps) {
  const [tab, setTab] = useState<Tab | null>(null);
  const name = user?.display_name || user?.first_name || user?.username || user?.email || "Игрок";
  const unverified = user?.email && !user.email_verified;
  const close = () => setTab(null);
  const trigger = (id: Tab) => {
    const left = id === "catalog";
    const label = left ? "Игровое меню" : "Меню профиля";
    return (
      <button
        type="button"
        className={compact ? "city-circle" : undefined}
        aria-label={!left && unverified ? label + " — почта не подтверждена" : label}
        aria-haspopup="dialog"
        aria-expanded={tab === id}
        title={label}
        onClick={() => setTab(id)}
      >
        {left ? (
          <Menu aria-hidden="true" />
        ) : user ? (
          <>
            <PlayerAvatar name={name} avatarUrl={user.avatar_url} />
            {unverified && <span className="dk-face-dot" />}
          </>
        ) : (
          <CircleUserRound aria-hidden="true" />
        )}
      </button>
    );
  };
  const sections = tab === "catalog";
  const entries = sections ? catalog : user ? personal : guest;
  return (
    <>
      {compact ? (
        trigger("catalog")
      ) : (
        <header className="game-top">
          <div className="game-menu">{trigger("catalog")}</div>
          <div className="game-menu">{trigger("profile")}</div>
        </header>
      )}
      {createPortal(
        <ModalSheet open={!!tab} className="game-switcher" title="Игровое меню" onClose={close}>
          <div className="switcher-tabs" role="group" aria-label="Вкладки меню">
            <button type="button" aria-pressed={sections} onClick={() => setTab("catalog")}>
              Разделы
            </button>
            <button type="button" aria-pressed={!sections} onClick={() => setTab("profile")}>
              Личное
            </button>
          </div>
          <nav key={tab ?? "closed"} aria-label={sections ? "Разделы" : "Личное"} className="switcher-body">
            {sections ? (
              <div className="switcher-scenes">
                {primary.map((id) => {
                  const Icon = primaryIcons[id];
                  const content = (
                    <>
                      <span>
                        <Icon aria-hidden="true" />
                        {destinations[id][1]}
                      </span>
                      <Check className="switcher-check" size={17} aria-hidden="true" />
                    </>
                  );
                  return id === "calls" && demoCalls ? (
                    <button
                      className="switcher-calls"
                      type="button"
                      key={id}
                      onClick={() => {
                        close();
                        demoCalls();
                      }}
                    >
                      {content}
                    </button>
                  ) : (
                    <SceneLink key={id} id={id} className={"switcher-" + id} city={city} close={close}>
                      {content}
                    </SceneLink>
                  );
                })}
              </div>
            ) : user ? (
              <SceneLink id="profile" city={city} className="switcher-player" close={close}>
                <PlayerAvatar name={name} avatarUrl={user.avatar_url} />
                <span>
                  <strong>{name}</strong>
                  <small>Мой профиль{user.city ? " · " + user.city : ""}</small>
                </span>
                <ChevronRight aria-hidden="true" />
              </SceneLink>
            ) : (
              <div className="switcher-player">
                <CircleUserRound size={40} aria-hidden="true" />
                <span>
                  <strong>Профиль игрока</strong>
                  <small>Войдите, чтобы увидеть свои игры и приглашения</small>
                </span>
              </div>
            )}
            <div className="switcher-links">
              {entries.map(([id, Icon]) => (
                <SceneLink key={id} id={id} city={city} close={close}>
                  <Icon size={20} aria-hidden="true" />
                  {destinations[id][1]}
                </SceneLink>
              ))}
            </div>
            {sections && catalogExtra && (
              <div className="switcher-extra" onClick={close}>
                {catalogExtra}
              </div>
            )}
          </nav>
        </ModalSheet>,
        document.body,
      )}
    </>
  );
}
