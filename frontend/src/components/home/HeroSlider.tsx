import {
  useEffect,
  useRef,
  useState,
  type MouseEvent,
  type TouchEvent,
} from "react";
import { ChevronDown, MapPin } from "lucide-react";
import type { ClubSummary, GameSummary, User } from "../../types/domain";
import { CareerHero } from "./CareerHero";
import { MatchdayHero } from "./MatchdayHero";
import { SquadHero } from "./SquadHero";
import {
  HERO_VIEWS,
  supportsFinePointerHover,
  type HeroVariant,
} from "./homeUtils";

export interface HeroSliderProps {
  activeVariant: HeroVariant;
  onSelectVariant: (variant: HeroVariant) => void;
  selectedCity: string;
  onOpenCityModal: () => void;
  user: User | null;
  primaryClub: ClubSummary | null;
  nearestGame: GameSummary | null;
  hasActiveFilters: boolean;
  onQuickPlay: () => void;
  onOpenGame: (gameId: string) => void;
  onResetFilters: () => void;
  onScrollToFeed: () => void;
  onCreateGame: () => void;
  onOpenProfile: () => void;
  onOpenClub: () => void;
}

export function HeroSlider({
  activeVariant,
  onSelectVariant,
  selectedCity,
  onOpenCityModal,
  user,
  primaryClub,
  nearestGame,
  hasActiveFilters,
  onQuickPlay,
  onOpenGame,
  onResetFilters,
  onScrollToFeed,
  onCreateGame,
  onOpenProfile,
  onOpenClub,
}: HeroSliderProps) {
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  const [ballParallax, setBallParallax] = useState({ x: 0, y: 0 });

  // Desktop keyboard shortcuts: 1, 2, 3 (disabled when dialog open or typing in inputs)
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (
        event.ctrlKey ||
        event.altKey ||
        event.metaKey ||
        event.repeat ||
        document.querySelector("dialog[open]")
      ) {
        return;
      }

      const target = event.target as HTMLElement | null;
      if (
        target?.closest?.("input, textarea, select, [contenteditable='true']")
      ) {
        return;
      }

      if (event.key === "1") onSelectVariant(1);
      else if (event.key === "2") onSelectVariant(2);
      else if (event.key === "3") onSelectVariant(3);
    };

    window.addEventListener("keydown", handleKeyDown);
    return () => window.removeEventListener("keydown", handleKeyDown);
  }, [onSelectVariant]);

  const handleTouchStart = (e: TouchEvent<HTMLElement>) => {
    const touch = e.touches[0];
    if (!touch) return;
    touchStartRef.current = { x: touch.clientX, y: touch.clientY };
  };

  const handleTouchEnd = (e: TouchEvent<HTMLElement>) => {
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const touch = e.changedTouches[0];
    if (!start || !touch) return;

    const dx = touch.clientX - start.x;
    const dy = touch.clientY - start.y;

    if (Math.abs(dx) < 48 || Math.abs(dx) < Math.abs(dy) * 1.25) {
      return;
    }

    if (dx < 0) {
      const next = (activeVariant === 3 ? 1 : activeVariant + 1) as HeroVariant;
      onSelectVariant(next);
    } else {
      const prev = (activeVariant === 1 ? 3 : activeVariant - 1) as HeroVariant;
      onSelectVariant(prev);
    }
  };

  const handleMouseMove = (e: MouseEvent<HTMLElement>) => {
    if (activeVariant !== 2 || !supportsFinePointerHover()) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width - 0.5;
    const ny = (e.clientY - rect.top) / rect.height - 0.5;
    setBallParallax({ x: nx * 14, y: ny * 10 });
  };

  const handleMouseLeave = () => {
    if (ballParallax.x !== 0 || ballParallax.y !== 0) {
      setBallParallax({ x: 0, y: 0 });
    }
  };

  const activeMeta = HERO_VIEWS[activeVariant - 1];

  return (
    <section
      className="gm-hero"
      aria-label={activeMeta.label}
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
    >
      <div className="gm-sky" aria-hidden="true" />
      <div className="gm-art" aria-hidden="true" />

      <button
        type="button"
        className="gm-city"
        onClick={onOpenCityModal}
        aria-label={`Выбрать город: ${selectedCity}`}
      >
        <MapPin size={20} strokeWidth={1.85} className="i" aria-hidden="true" />
        <span>{selectedCity}</span>
        <ChevronDown
          size={16}
          strokeWidth={1.85}
          className="i"
          aria-hidden="true"
        />
      </button>

      <div key={activeVariant} className="gm-slide-stage">
        {activeVariant === 1 ? (
          <CareerHero
            user={user}
            primaryClub={primaryClub}
            nearestGame={nearestGame}
            hasActiveFilters={hasActiveFilters}
            onQuickPlay={onQuickPlay}
            onResetFilters={onResetFilters}
            onScrollToFeed={onScrollToFeed}
            onCreateGame={onCreateGame}
            onOpenProfile={onOpenProfile}
          />
        ) : activeVariant === 2 ? (
          <MatchdayHero
            nearestGame={nearestGame}
            hasActiveFilters={hasActiveFilters}
            ballParallax={ballParallax}
            onQuickPlay={onQuickPlay}
            onOpenGame={onOpenGame}
            onResetFilters={onResetFilters}
            onScrollToFeed={onScrollToFeed}
            onCreateGame={onCreateGame}
          />
        ) : (
          <SquadHero
            primaryClub={primaryClub}
            onOpenClub={onOpenClub}
            onCreateGame={onCreateGame}
          />
        )}
      </div>

      <div className="gm-modes" role="group" aria-label="Вариант главной">
        {HERO_VIEWS.map((view) => {
          const isCurrent = activeVariant === view.id;
          return (
            <button
              key={view.id}
              type="button"
              aria-pressed={isCurrent}
              aria-label={`${view.label}, вариант ${view.id}`}
              aria-keyshortcuts={String(view.id)}
              title={`${view.id} · ${view.label}`}
              onClick={() => onSelectVariant(view.id)}
            >
              <span />
            </button>
          );
        })}
      </div>
    </section>
  );
}
