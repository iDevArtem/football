import { useEffect, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { CalendarDays, LogIn, Shield } from "lucide-react";
import { resolveMediaUrl } from "../../api/client";
import type { User } from "../../types/domain";
import { getInitials } from "../ui/PlayerAvatar";
import { HexagonActionButton } from "./HexagonActionButton";
import { SoccerBallGlyph } from "./MatchEventCard";
import { prefersReducedMotion } from "./homeUtils";

function BrandFootballLogo() {
  return (
    <span className="dk-brand-lockup">
      <svg
        width="28"
        height="28"
        viewBox="0 0 32 32"
        fill="none"
        aria-hidden="true"
      >
        <circle
          cx="16"
          cy="16"
          r="13.5"
          stroke="currentColor"
          strokeWidth="2.4"
        />
        <polygon
          points="16,9.5 21.8,13.7 19.6,20.5 12.4,20.5 10.2,13.7"
          fill="var(--gm-gold)"
        />
        <path
          d="M16 9.5V2.8M21.8 13.7L28.2 11.4M19.6 20.5L23.8 26.5M12.4 20.5L8.2 26.5M10.2 13.7L3.8 11.4"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
        />
      </svg>
      <span className="dk-brand-word">ФУТБОЛ</span>
    </span>
  );
}

export interface GameBottomNavigationProps {
  user: User | null;
  onCreateGame: () => void;
}

export function GameBottomNavigation({
  user,
  onCreateGame,
}: GameBottomNavigationProps) {
  const location = useLocation();
  const navigate = useNavigate();

  const resolvedAvatarUrl = user ? resolveMediaUrl(user.avatar_url) : null;
  const [avatarError, setAvatarError] = useState(false);

  useEffect(() => {
    setAvatarError(false);
  }, [resolvedAvatarUrl]);

  const userDisplayName =
    user?.display_name ||
    user?.first_name ||
    user?.username ||
    user?.email ||
    "Игрок";
  const hasUnverifiedEmail = Boolean(user?.email && !user.email_verified);

  const { pathname } = location;
  const isHome = pathname === "/";
  const isClubs =
    pathname.startsWith("/clubs") || pathname.startsWith("/cabinet/clubs");
  const isGames = pathname.startsWith("/cabinet/games");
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
    <header className="consoleDock layout">
      <nav className="dk-track" aria-label="Игровая панель">
        <div className="dk-logo">
          <button
            type="button"
            className="brand"
            onClick={handleLogoClick}
            aria-label={isHome ? "Футбол. Наверх" : "Футбол. На главную"}
          >
            <BrandFootballLogo />
          </button>
        </div>

        <HexagonActionButton onClick={onCreateGame} />

        <button
          type="button"
          className={`dk-link dk-home${isHome ? " dk-active" : ""}`}
          aria-current={isHome ? "page" : undefined}
          onClick={handleFeedClick}
        >
          <SoccerBallGlyph size={34} />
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
          <span>Игры</span>
        </Link>

        <Link
          to={user ? "/cabinet" : "/login"}
          className={`dk-link dk-user${isUserSection ? " dk-active" : ""}`}
          aria-current={isUserSection ? "page" : undefined}
          aria-label={
            user && hasUnverifiedEmail
              ? "Кабинет — почта не подтверждена"
              : undefined
          }
        >
          {user ? (
            <span className="dk-face-wrap" aria-hidden="true">
              <span className="dk-face">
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
              {hasUnverifiedEmail ? <span className="dk-face-dot" /> : null}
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
