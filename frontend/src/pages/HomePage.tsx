import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarSearch } from "lucide-react";
import { apiRequest } from "../api/client";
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
import { useToast } from "../components/ui/ToastContext";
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
  const { toast } = useToast();

  const [publicGames, setPublicGames] = useState<GameSummary[]>([]);
  const [myGames, setMyGames] = useState<GameSummary[]>([]);
  const [scope, setScope] = useState<HomeMatchScope>("all");
  const [detailsById, setDetailsById] = useState<Record<string, GameSummary>>(
    {}
  );
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [dayFilter, setDayFilter] = useState<HomeDateFilter>("all");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
  const [draftCity, setDraftCity] = useState(selectedCity);
  const [draftAvailable, setDraftAvailable] = useState(false);

  const listSectionRef = useRef<HTMLElement>(null);
  const detailReqSeqRef = useRef<Record<string, number>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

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

  // Reset scope to "all" when logged out
  useEffect(() => {
    if (!user) {
      setScope("all");
      setMyGames([]);
    }
  }, [user]);

  // Fetch public games (+ user's games when authenticated)
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setDetailsById({});
    setExpandedIds({});

    const publicReq = apiRequest<GameSummary[]>("/games/public");
    const myReq = user
      ? apiRequest<GameSummary[]>("/games/my").catch(() => [] as GameSummary[])
      : Promise.resolve([] as GameSummary[]);

    Promise.all([publicReq, myReq])
      .then(([publicData, myData]) => {
        if (cancelled) return;
        const publicList = sortGamesByStartAt(
          Array.isArray(publicData) ? publicData : []
        );
        const myList = sortGamesByStartAt(Array.isArray(myData) ? myData : []);
        setPublicGames(publicList);
        setMyGames(myList);
        registerCities([...publicList, ...myList].map((g) => g.city));
      })
      .catch((err: unknown) => {
        if (cancelled) return;
        console.error(err);
        const msg =
          err instanceof Error && err.message
            ? err.message
            : "Не удалось загрузить расписание матчей";
        setLoadError(msg);
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user, registerCities]);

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

  const handleToggleExpand = async (game: GameSummary) => {
    const id = game.id;
    const isCurrentlyExpanded = Boolean(expandedIds[id]);

    setExpandedIds((prev) => ({
      ...prev,
      [id]: !isCurrentlyExpanded,
    }));

    if (isCurrentlyExpanded) return;

    const existing = detailsById[id] ?? game;
    if (existing.participants !== undefined) {
      return;
    }

    const nextSeq = (detailReqSeqRef.current[id] || 0) + 1;
    detailReqSeqRef.current[id] = nextSeq;

    try {
      const detail = await apiRequest<GameSummary>(`/games/${id}`);
      if (!mountedRef.current || detailReqSeqRef.current[id] !== nextSeq) {
        return;
      }
      setDetailsById((prev) => ({
        ...prev,
        [id]: detail,
      }));
    } catch (err: unknown) {
      if (!mountedRef.current || detailReqSeqRef.current[id] !== nextSeq) {
        return;
      }
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить состав матча";
      toast(msg);
      setExpandedIds((prev) => ({
        ...prev,
        [id]: false,
      }));
    }
  };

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

  const nearestGame = useMemo(() => {
    const first = filteredGames[0];
    if (!first) return null;
    return detailsById[first.id] ? { ...first, ...detailsById[first.id] } : first;
  }, [filteredGames, detailsById]);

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
                    const mergedGame = detailsById[g.id]
                      ? { ...g, ...detailsById[g.id] }
                      : g;
                    return (
                      <MatchEventCard
                        key={g.id}
                        game={mergedGame}
                        currentUserId={user?.id ?? null}
                        expanded={Boolean(expandedIds[g.id])}
                        onToggleExpand={() => void handleToggleExpand(mergedGame)}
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
