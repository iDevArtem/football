import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  CalendarDays,
  History,
  LayoutGrid,
  LogIn,
  Send,
  Shield,
} from "lucide-react";
import { resolveMediaUrl } from "../../api/client";
import type { User } from "../../types/domain";
import { getInitials } from "../ui/PlayerAvatar";
import { HexagonActionButton } from "./HexagonActionButton";
import { SoccerBallGlyph } from "./MatchEventCard";
import { prefersReducedMotion, type HeroVariant } from "./homeUtils";

function Brand5x5Logo() {
  return (
    <svg
      width="90"
      height="43"
      viewBox="0 0 108 48"
      fill="currentColor"
      aria-hidden="true"
    >
      <g transform="translate(10 4) skewX(-14)">
        <path d="M0 0H34V9H11L10 15H28L34 20V33L27 40H0V31H22L24 29V25L22 23H0Z" />
        <path d="M70 0H104V9H81L80 15H98L104 20V33L97 40H70V31H92L94 29V25L92 23H70Z" />
        <path
          fill="var(--gm-gold)"
          d="M36 7H47L52 14 58 7H68L57 20 68 34H57L52 27 46 34H36L47 20Z"
        />
      </g>
    </svg>
  );
}

export interface GameBottomNavigationProps {
  user: User | null;
  botUsername: string;
  activeVariant?: HeroVariant;
  onCreateGame: () => void;
  onOpenDevScreens?: () => void;
}

const IS_DEV = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
);

export function GameBottomNavigation({
  user,
  botUsername,
  activeVariant = 1,
  onCreateGame,
  onOpenDevScreens,
}: GameBottomNavigationProps) {
  const location = useLocation();
  const navigate = useNavigate();

  const cleanBotUsername = (botUsername || "mini_football_robot")
    .trim()
    .replace(/^@+/, "");
  const telegramUrl = `https://t.me/${cleanBotUsername}`;

  const resolvedAvatarUrl = user ? resolveMediaUrl(user.avatar_url) : null;
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [resolvedAvatarUrl]);

  const userDisplayName =
    user?.display_name || user?.first_name || user?.email || "Игрок";

  const { pathname } = location;
  const isHome = pathname === "/";
  const isClubs =
    pathname.startsWith("/clubs") || pathname.startsWith("/cabinet/clubs");
  const isHistory = pathname === "/cabinet/games/history";
  const isGames = pathname.startsWith("/cabinet/games") && !isHistory;
  const isUserSection =
    pathname === "/cabinet" ||
    pathname.startsWith("/cabinet/profile") ||
    pathname.startsWith("/cabinet/players") ||
    pathname === "/login" ||
    pathname === "/register" ||
    pathname === "/reset-password" ||
    pathname === "/verify-email";

  const handleLogoClick = () => {
    if (isHome) {
      window.scrollTo({
        top: 0,
        behavior: prefersReducedMotion() ? "auto" : "smooth",
      });
    } else {
      navigate("/");
    }
  };

  const handleFeedClick = () => {
    if (isHome) {
      const listEl = document.getElementById("list");
      if (listEl) {
        listEl.scrollIntoView({
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      } else {
        window.scrollTo({
          top: 0,
          behavior: prefersReducedMotion() ? "auto" : "smooth",
        });
      }
    } else {
      navigate("/");
    }
  };

  return (
    <header className={`consoleDock skin${activeVariant} layout`}>
      <nav className="dk-track" aria-label="Игровая панель">
        <div className="dk-logo">
          <button
            type="button"
            className="brand"
            onClick={handleLogoClick}
            aria-label={isHome ? "Футбол 5 на 5. Наверх" : "Футбол 5 на 5. На главную"}
          >
            <Brand5x5Logo />
          </button>
        </div>

        <button
          type="button"
          className={`dk-link dk-home${isHome ? " dk-active" : ""}`}
          aria-current={isHome ? "page" : undefined}
          onClick={handleFeedClick}
        >
          <SoccerBallGlyph size={36} />
          <span>Афиша</span>
        </button>

        <Link
          to="/clubs"
          className={`dk-link dk-clubs${isClubs ? " dk-active" : ""}`}
          aria-current={isClubs ? "page" : undefined}
        >
          <Shield size={34} strokeWidth={1.85} className="i" aria-hidden="true" />
          <span>Клубы</span>
        </Link>

        <Link
          to={user ? "/cabinet/games" : "/login?next=/cabinet/games"}
          className={`dk-link dk-games${isGames ? " dk-active" : ""}`}
          aria-current={isGames ? "page" : undefined}
        >
          <CalendarDays
            size={34}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span className="dk-games-label-full">
            {user ? "Мои игры" : "Игры"}
          </span>
          <span className="dk-games-label-short">Игры</span>
        </Link>

        <HexagonActionButton onClick={onCreateGame} />

        <a
          href={telegramUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="dk-link dk-tg"
        >
          <Send size={34} strokeWidth={1.85} className="i" aria-hidden="true" />
          <span>Telegram</span>
        </a>

        {IS_DEV && onOpenDevScreens ? (
          <button
            type="button"
            className="dk-link dk-map"
            onClick={onOpenDevScreens}
          >
            <LayoutGrid
              size={34}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>Экраны</span>
          </button>
        ) : (
          <>
            <Link
              to={
                user
                  ? "/cabinet/games/history"
                  : "/login?next=/cabinet/games/history"
              }
              className={`dk-link dk-map dk-map-desktop-only${isHistory ? " dk-active" : ""}`}
              aria-current={isHistory ? "page" : undefined}
            >
              <History
                size={34}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>История</span>
            </Link>
            <a
              href={telegramUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="dk-link dk-map dk-map-mobile-only"
            >
              <Send
                size={34}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Telegram</span>
            </a>
          </>
        )}

        <Link
          to={user ? "/cabinet" : "/login"}
          className={`dk-link dk-user${isUserSection ? " dk-active" : ""}`}
          aria-current={isUserSection ? "page" : undefined}
        >
          {user ? (
            <span className="dk-face" aria-hidden="true">
              {resolvedAvatarUrl && !avatarError ? (
                <img
                  src={resolvedAvatarUrl}
                  alt=""
                  draggable={false}
                  onError={() => setAvatarError(true)}
                />
              ) : (
                getInitials(userDisplayName)
              )}
            </span>
          ) : (
            <LogIn
              size={30}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
          )}
          <span>{user ? "Кабинет" : "Войти"}</span>
        </Link>
      </nav>
    </header>
  );
}
