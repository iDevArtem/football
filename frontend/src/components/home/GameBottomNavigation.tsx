import { Link, useLocation } from "react-router-dom";
import { CalendarDays, Megaphone, Radio } from "lucide-react";
import { HexagonActionButton } from "./HexagonActionButton";
import { SoccerBallGlyph } from "./MatchEventCard";
import { prefersReducedMotion } from "./homeUtils";

export function GameBottomNavigation({ onCreateGame }: { onCreateGame: () => void }) {
  const { pathname, search } = useLocation();
  const tab = new URLSearchParams(search).get("tab");
  const calls = pathname === "/cabinet/community" && [null, "calls", "mine", "new"].includes(tab);
  const games = pathname === "/games" || pathname.startsWith("/cabinet/games");

  function scrollToStart() {
    window.scrollTo({ top: 0 });
  }

  return (
    <div className="consoleDock layout">
      <nav className="dk-track" aria-label="Игровая панель">
        <Link
          to="/"
          className="dk-link"
          aria-current={pathname === "/my-field" ? "page" : undefined}
          onClick={() => window.scrollTo({ top: 0, behavior: pathname === "/" && !prefersReducedMotion() ? "smooth" : "instant" })}
        >
          <SoccerBallGlyph />
          <span>Поле</span>
        </Link>
        <Link
          to="/cabinet/live"
          className="dk-link"
          aria-current={pathname.startsWith("/cabinet/live") ? "page" : undefined}
          onClick={scrollToStart}
        >
          <Radio aria-hidden="true" />
          <span>Live</span>
        </Link>
        <HexagonActionButton onClick={() => {
          scrollToStart();
          onCreateGame();
        }} />
        <Link to="/cabinet/community" onClick={scrollToStart} className="dk-link" aria-current={calls ? "page" : undefined}>
          <Megaphone aria-hidden="true" />
          <span>Клич</span>
        </Link>
        <Link to="/games" onClick={scrollToStart} className="dk-link" aria-current={games ? "page" : undefined}>
          <CalendarDays aria-hidden="true" />
          <span>Игры</span>
        </Link>
      </nav>
    </div>
  );
}
