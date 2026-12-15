import { Play, Plus, RotateCcw, Search } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { GameButton } from "./GameButton";

export interface HomeHeroProps {
  nearestGame: GameSummary | null;
  hasActiveFilters: boolean;
  onQuickPlay: () => void;
  onResetFilters: () => void;
  onScrollToFeed: () => void;
  onCreateGame: () => void;
}

export function HomeHero({
  nearestGame,
  hasActiveFilters,
  onQuickPlay,
  onResetFilters,
  onScrollToFeed,
  onCreateGame,
}: HomeHeroProps) {
  const nearestIsFull = Boolean(
    nearestGame &&
      (nearestGame.status === "full" ||
        nearestGame.confirmed_count >= nearestGame.max_players)
  );

  return (
    <section className="gm-hero" aria-label="Главный баннер">
      <div className="gm-sky" aria-hidden="true" />
      <div className="gm-art" aria-hidden="true" />

      <div className="gm-ball gm-ball-ambient" aria-hidden="true">
        <img src="/assets/gold/ball.webp" alt="" draggable={false} />
      </div>

      <div className="gm-copy gm-slide-enter">
        <div className="gm-kicker">Футбол</div>
        <h1>
          Футбольнемо, <em>Бейбі ;)</em>
        </h1>
        <p>Матчи, клубы и сборы любого формата</p>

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
    </section>
  );
}
