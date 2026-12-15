import type { CSSProperties } from "react";
import { Play, Plus, RotateCcw, Search } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { GameButton } from "./GameButton";
import { UpcomingMatchTicket } from "./UpcomingMatchTicket";

export interface MatchdayHeroProps {
  nearestGame: GameSummary | null;
  hasActiveFilters: boolean;
  ballParallax: { x: number; y: number };
  onQuickPlay: () => void;
  onOpenGame: (gameId: string) => void;
  onResetFilters: () => void;
  onScrollToFeed: () => void;
  onCreateGame: () => void;
}

export function MatchdayHero({
  nearestGame,
  hasActiveFilters,
  ballParallax,
  onQuickPlay,
  onOpenGame,
  onResetFilters,
  onScrollToFeed,
  onCreateGame,
}: MatchdayHeroProps) {
  const nearestIsFull = Boolean(
    nearestGame &&
      (nearestGame.status === "full" ||
        nearestGame.confirmed_count >= nearestGame.max_players)
  );

  return (
    <>
      <div
        className="gm-ball"
        aria-hidden="true"
        style={
          {
            "--bx": `${ballParallax.x.toFixed(1)}px`,
            "--by": `${ballParallax.y.toFixed(1)}px`,
          } as CSSProperties
        }
      >
        <img src="/assets/gold/ball.webp" alt="" draggable={false} />
      </div>

      <UpcomingMatchTicket
        game={nearestGame}
        onOpenGame={onOpenGame}
        hasActiveFilters={hasActiveFilters}
        onResetFilters={onResetFilters}
      />

      <div className="gm-copy gm-slide-enter">
        <div className="gm-kicker">Футбол 5×5</div>
        <h1>
          День<em>матча</em>
        </h1>
        <div className="gm-actions">
          {nearestGame ? (
            <GameButton
              onClick={onQuickPlay}
              icon={
                <Play
                  size={23}
                  strokeWidth={2}
                  className="i gm-play-icon"
                  aria-hidden="true"
                />
              }
            >
              {nearestIsFull ? "В резерв" : "Быстрая игра"}
            </GameButton>
          ) : hasActiveFilters ? (
            <GameButton
              onClick={onResetFilters}
              icon={
                <RotateCcw
                  size={22}
                  strokeWidth={2}
                  className="i"
                  aria-hidden="true"
                />
              }
            >
              Сбросить фильтры
            </GameButton>
          ) : (
            <GameButton
              onClick={onScrollToFeed}
              icon={
                <Search
                  size={22}
                  strokeWidth={2}
                  className="i"
                  aria-hidden="true"
                />
              }
            >
              Быстрая игра
            </GameButton>
          )}

          <GameButton
            variant="ghost"
            onClick={onCreateGame}
            icon={
              <Plus size={23} strokeWidth={2} className="i" aria-hidden="true" />
            }
          >
            Создать игру
          </GameButton>
        </div>
      </div>
    </>
  );
}
