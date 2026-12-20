import { useGameData } from "../hooks/useGameData";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarSearch } from "lucide-react";
import { HomeHero } from "../components/home/HomeHero";
import { MatchEventCard } from "../components/home/MatchEventCard";
import { MatchFilters, type HomeMatchScope } from "../components/home/MatchFilters";
import {
  getKyivDayDiff,
  isKyivWeekend,
  prefersReducedMotion,
  sortGamesByStartAt,
  type HomeDateFilter,
} from "../components/home/homeUtils";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import type { GameSummary } from "../types/domain";
import { parseUtcDate } from "../utils/dates";

export interface HomePageProps {
  onCreateGame: () => void;
  onGoToCabinet: (gameId?: string) => void;
}

export function HomePage({ onCreateGame, onGoToCabinet }: HomePageProps) {
  const { user } = useAuth();
  const { selectedCity, setSelectedCity, availableCities, registerCities } =
    useCityFilter();
  const [scope, setScope] = useState<HomeMatchScope>("all");
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [dayFilter, setDayFilter] = useState<HomeDateFilter>("all");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draftCity, setDraftCity] = useState(selectedCity);
  const [draftAvailable, setDraftAvailable] = useState(false);

  const listSectionRef = useRef<HTMLElement>(null);

  // Mark document for Home-specific hero spacing rules while on /
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    html.classList.add("arena-home");
    body.classList.add("arena-home");

    return () => {
      html.classList.remove("arena-home");
      body.classList.remove("arena-home");
    };
  }, []);

  const publicFeed = useGameData<GameSummary[]>("/games/public");
  const myFeed = useGameData<GameSummary[]>(user ? "/games/my" : null);
  const loading = publicFeed.loading || myFeed.loading;
  const loadError = scope === "my" ? myFeed.error : publicFeed.error;
  const publicGames = useMemo(() => sortGamesByStartAt(publicFeed.data ?? []), [publicFeed.data]);
  const myGames = useMemo(() => sortGamesByStartAt(myFeed.data ?? []), [myFeed.data]);

  useEffect(() => {
    if (!user) setScope("all");
    setExpandedIds({});
  }, [user?.id]);

  useEffect(() => {
    registerCities([...publicGames, ...myGames].map((g) => g.city));
  }, [publicGames, myGames, registerCities]);

  const games = useMemo(() => {
    if (scope === "my" && user) {
      return myGames;
    }
    if (!user || myGames.length === 0) {
      return publicGames;
    }
    const byId = new Map<string, GameSummary>();
    for (const g of publicGames) byId.set(g.id, g);
    for (const g of myGames) byId.set(g.id, g);
    return sortGamesByStartAt(Array.from(byId.values()));
  }, [scope, user, publicGames, myGames]);

  const cityOptions = useMemo(() => {
    const unique = new Set<string>([ALL_CITIES, ...availableCities]);
    if (selectedCity && selectedCity !== ALL_CITIES) {
      unique.add(selectedCity);
    }
    if (draftCity && draftCity !== ALL_CITIES) {
      unique.add(draftCity);
    }
    return Array.from(unique);
  }, [availableCities, selectedCity, draftCity]);

  const filteredGames = useMemo(() => {
    const normalizedCity = selectedCity.trim().toLowerCase();
    const filterByCity =
      Boolean(normalizedCity) && selectedCity.trim() !== ALL_CITIES;

    return games.filter((g) => {
      if (filterByCity) {
        const gameCity = (g.city || "").trim().toLowerCase();
        if (gameCity !== normalizedCity) return false;
      }

      if (onlyAvailable && g.confirmed_count >= g.max_players) {
        return false;
      }

      if (dayFilter !== "all") {
        const dt = parseUtcDate(g.start_at);
        if (!dt) return false;
        if (dayFilter === "today" && getKyivDayDiff(dt) !== 0) {
          return false;
        }
        if (dayFilter === "tomorrow" && getKyivDayDiff(dt) !== 1) {
          return false;
        }
        if (dayFilter === "weekend" && !isKyivWeekend(dt)) {
          return false;
        }
      }

      return true;
    });
  }, [games, selectedCity, onlyAvailable, dayFilter]);

  const nearestGame = filteredGames[0] ?? null;

  const handleScrollToFeed = useCallback(() => {
    listSectionRef.current?.scrollIntoView({
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, []);

  const handleQuickPlay = useCallback(() => {
    if (nearestGame) {
      onGoToCabinet(nearestGame.id);
    } else {
      handleScrollToFeed();
    }
  }, [nearestGame, onGoToCabinet, handleScrollToFeed]);

  const openFiltersModal = () => {
    setDraftCity(selectedCity);
    setDraftAvailable(onlyAvailable);
    setFiltersOpen(true);
  };

  const handleApplyFilters = () => {
    setSelectedCity(draftCity);
    setOnlyAvailable(draftAvailable);
    setFiltersOpen(false);
  };

  const handleResetFilters = useCallback(() => {
    setSelectedCity(ALL_CITIES);
    setOnlyAvailable(false);
    setDayFilter("all");
    setDraftCity(ALL_CITIES);
    setDraftAvailable(false);
    setFiltersOpen(false);
  }, [setSelectedCity]);

  const hasActiveModalFilters =
    onlyAvailable || selectedCity.trim() !== ALL_CITIES;
  const hasAnyActiveFilters = hasActiveModalFilters || dayFilter !== "all";

  return (
    <>
      <div className="layout content isArena">
        <main className="public">
          <div className="gm-home">
            <HomeHero
              nearestGame={nearestGame}
              hasActiveFilters={hasAnyActiveFilters}
              onQuickPlay={handleQuickPlay}
              onResetFilters={handleResetFilters}
              onScrollToFeed={handleScrollToFeed}
              onCreateGame={onCreateGame}
            />

            <section id="list" className="gm-list" ref={listSectionRef}>
              <MatchFilters
                dayFilter={dayFilter}
                onDayFilterChange={setDayFilter}
                hasActiveFilters={hasActiveModalFilters}
                onOpenFilters={openFiltersModal}
                showScopeBar={Boolean(user)}
                scope={scope}
                onScopeChange={setScope}
                myGamesCount={myGames.length}
              />

              {loadError ? (
                <div className="panel stack" role="alert">
                  <p className="red">{loadError}</p>
                </div>
              ) : loading ? (
                <div className="panel quiet">Загружаем актуальные матчи...</div>
              ) : games.length === 0 ? (
                scope === "my" ? (
                  <EmptyState
                    icon={CalendarSearch}
                    title="Вы пока не записаны на матчи"
                    description="Выберите ближайшую игру в общем списке или создайте свою."
                    action={
                      <button
                        type="button"
                        className="btn primary"
                        onClick={() => setScope("all")}
                      >
                        Смотреть все матчи
                      </button>
                    }
                  />
                ) : (
                  <EmptyState
                    icon={CalendarSearch}
                    title="Активных сборов пока нет"
                    description="Организатор опубликует следующий матч в ближайшее время."
                    action={
                      user ? (
                        <button
                          type="button"
                          className="btn primary"
                          onClick={onCreateGame}
                        >
                          Создать игру
                        </button>
                      ) : (
                        <Link
                          to="/login?next=%2Fgames%2Fnew"
                          className="btn primary"
                        >
                          Создать игру
                        </Link>
                      )
                    }
                  />
                )
              ) : filteredGames.length === 0 ? (
                <EmptyState
                  icon={CalendarSearch}
                  title="Нет подходящих матчей"
                  description="Выберите другую дату или город."
                  action={
                    <button
                      type="button"
                      className="btn primary"
                      onClick={handleResetFilters}
                    >
                      Сбросить фильтры
                    </button>
                  }
                />
              ) : (
                <div className="gm-board">
                  {filteredGames.map((g) => {
                    return (
                      <MatchEventCard
                        key={g.id}
                        game={g}
                        currentUserId={user?.id ?? null}
                        expanded={Boolean(expandedIds[g.id])}
                        onToggleExpand={() => setExpandedIds((prev) => ({ ...prev, [g.id]: !prev[g.id] }))}
                        onOpen={() => onGoToCabinet(g.id)}
                      />
                    );
                  })}
                </div>
              )}
            </section>
          </div>
        </main>
      </div>

      <ModalSheet
        open={filtersOpen}
        onClose={() => setFiltersOpen(false)}
        title="Фильтры матчей"
      >
        <label className="field">
          Город
          <select
            value={draftCity}
            onChange={(e) => setDraftCity(e.target.value)}
          >
            {cityOptions.map((city) => (
              <option key={city} value={city}>
                {city}
              </option>
            ))}
          </select>
        </label>

        <label className="row">
          <input
            type="checkbox"
            checked={draftAvailable}
            onChange={(e) => setDraftAvailable(e.target.checked)}
          />
          <span>Только со свободными местами</span>
        </label>

        <button
          type="button"
          className="btn primary"
          onClick={handleApplyFilters}
        >
          Показать игры
        </button>

        <button
          type="button"
          className="btn ghost"
          onClick={handleResetFilters}
        >
          Сбросить фильтры
        </button>
      </ModalSheet>
    </>
  );
}
