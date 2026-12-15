import { Play, Plus, RotateCcw, Search } from "lucide-react";
import type { ClubSummary, GameSummary, User } from "../../types/domain";
import { GameButton } from "./GameButton";
import { PlayerCollectibleCard } from "./PlayerCollectibleCard";

export interface CareerHeroProps {
  user: User | null;
  primaryClub: ClubSummary | null;
  nearestGame: GameSummary | null;
  hasActiveFilters: boolean;
  onQuickPlay: () => void;
  onResetFilters: () => void;
  onScrollToFeed: () => void;
  onCreateGame: () => void;
  onOpenProfile: () => void;
}

export function CareerHero({
  user,
  primaryClub,
  nearestGame,
  hasActiveFilters,
  onQuickPlay,
  onResetFilters,
  onScrollToFeed,
  onCreateGame,
  onOpenProfile,
}: CareerHeroProps) {
  const firstName = user
    ? (user.display_name || user.first_name || "Игрок")
        .trim()
        .split(/\s+/)[0] || "Игрок"
    : "";

  const caption = user
    ? `С возвращением, ${firstName}!`
    : "Войди, чтобы собрать свою команду.";

  const nearestIsFull = Boolean(
    nearestGame &&
      (nearestGame.status === "full" ||
        nearestGame.confirmed_count >= nearestGame.max_players)
  );

  return (
    <>
      <PlayerCollectibleCard
        user={user}
        primaryClub={primaryClub}
        onClick={onOpenProfile}
      />

      <div className="gm-copy gm-slide-enter">
        <div className="gm-kicker">Профиль игрока</div>
        <h1>
          Твоя<em>карьера</em>
        </h1>
        <p>{caption}</p>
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
