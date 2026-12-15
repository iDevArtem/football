import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarSearch, MapPin } from "lucide-react";
import { apiRequest } from "../api/client";
import { HeroSlider } from "../components/home/HeroSlider";
import { MatchEventCard } from "../components/home/MatchEventCard";
import { MatchFilters } from "../components/home/MatchFilters";
import {
  getKyivDayDiff,
  isKyivWeekend,
  prefersReducedMotion,
  sortGamesByStartAt,
  type HeroVariant,
  type HomeDateFilter,
} from "../components/home/homeUtils";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";
import { useToast } from "../components/ui/ToastContext";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import type { ClubSummary, GameSummary } from "../types/domain";
import { parseUtcDate } from "../utils/dates";

export interface HomePageProps {
  heroVariant: HeroVariant;
  onSelectVariant: (variant: HeroVariant) => void;
  onCreateGame: () => void;
  onGoToCabinet: (gameId?: string) => void;
  onOpenProfile?: () => void;
  onOpenClub?: () => void;
}

export function HomePage({
  heroVariant,
  onSelectVariant,
  onCreateGame,
  onGoToCabinet,
}: HomePageProps) {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { selectedCity, setSelectedCity, availableCities, registerCities } =
    useCityFilter();
  const { toast } = useToast();

  const [games, setGames] = useState<GameSummary[]>([]);
  const [detailsById, setDetailsById] = useState<Record<string, GameSummary>>(
    {}
  );
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [primaryClub, setPrimaryClub] = useState<ClubSummary | null>(null);

  const [dayFilter, setDayFilter] = useState<HomeDateFilter>("all");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [cityModalOpen, setCityModalOpen] = useState(false);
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

  // Fetch public games
  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setDetailsById({});
    setExpandedIds({});

    apiRequest<GameSummary[]>("/games/public")
      .then((data) => {
        if (cancelled) return;
        const list = sortGamesByStartAt(Array.isArray(data) ? data : []);
        setGames(list);
        registerCities(list.map((g) => g.city));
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
  }, [user?.id, registerCities]);

  // Fetch user's active clubs for Squad Hero & Player Card crest
  useEffect(() => {
    if (!user) {
      setPrimaryClub(null);
      return;
    }

    let cancelled = false;
    apiRequest<ClubSummary[]>("/clubs/my")
      .then((clubs) => {
        if (cancelled) return;
        const list = Array.isArray(clubs) ? clubs : [];
        const active =
          list.find((c) => c.is_active !== false && c.my_status === "active") ??
          null;
        setPrimaryClub(active);
      })
      .catch(() => {
        if (!cancelled) setPrimaryClub(null);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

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
          <div className={`gm-home skin${heroVariant}`}>
            <HeroSlider
              activeVariant={heroVariant}
              onSelectVariant={onSelectVariant}
              selectedCity={selectedCity}
              onOpenCityModal={() => setCityModalOpen(true)}
              user={user}
              primaryClub={primaryClub}
              nearestGame={nearestGame}
              hasActiveFilters={hasAnyActiveFilters}
              onQuickPlay={handleQuickPlay}
              onOpenGame={(id) => onGoToCabinet(id)}
              onResetFilters={handleResetFilters}
              onScrollToFeed={handleScrollToFeed}
              onCreateGame={onCreateGame}
              onOpenProfile={() => {
                if (user) {
                  navigate("/cabinet/profile");
                } else {
                  navigate("/login?next=/cabinet/profile");
                }
              }}
              onOpenClub={() => {
                if (primaryClub) {
                  navigate(`/cabinet/clubs/${primaryClub.id}`);
                } else {
                  navigate("/clubs");
                }
              }}
            />

            <section id="list" className="gm-list" ref={listSectionRef}>
              <MatchFilters
                dayFilter={dayFilter}
                onDayFilterChange={setDayFilter}
                hasActiveFilters={hasActiveModalFilters}
                onOpenFilters={openFiltersModal}
              />

              {loadError ? (
                <div className="panel stack" role="alert">
                  <p className="red">{loadError}</p>
                </div>
              ) : loading ? (
                <div className="panel quiet">Загружаем актуальные матчи...</div>
              ) : games.length === 0 ? (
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
                        to="/login?next=/cabinet/games"
                        className="btn primary"
                      >
                        Создать игру
                      </Link>
                    )
                  }
                />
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
        open={cityModalOpen}
        onClose={() => setCityModalOpen(false)}
        title="Город"
      >
        {cityOptions.map((city) => (
          <button
            key={city}
            type="button"
            className={`btn ${selectedCity === city ? "active" : "secondary"}`}
            onClick={() => {
              setSelectedCity(city);
              setCityModalOpen(false);
            }}
          >
            <MapPin size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
            <span>{city}</span>
          </button>
        ))}
      </ModalSheet>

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
