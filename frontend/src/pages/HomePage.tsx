import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarSearch, MapPin, Send } from "lucide-react";
import { apiRequest } from "../api/client";
import { CreateGameModal } from "../components/CreateGameModal";
import { GameBottomNavigation } from "../components/home/GameBottomNavigation";
import { HeroSlider } from "../components/home/HeroSlider";
import { MatchEventCard } from "../components/home/MatchEventCard";
import { MatchFilters } from "../components/home/MatchFilters";
import {
  getKyivDayDiff,
  HERO_VIEWS,
  isKyivWeekend,
  prefersReducedMotion,
  readStoredHeroVariant,
  saveHeroVariant,
  sortGamesByStartAt,
  type HeroVariant,
  type HomeDateFilter,
} from "../components/home/homeUtils";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import "../styles/game-tokens.css";
import "../styles/home-arena.css";
import type { ClubSummary, GameSummary } from "../types/domain";
import { parseUtcDate } from "../utils/dates";

export interface HomePageProps {
  onGoToCabinet: (gameId?: string) => void;
}

const IS_DEV = Boolean((import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV);

export function HomePage({ onGoToCabinet }: HomePageProps) {
  const navigate = useNavigate();
  const { bot_username } = useAppConfig();
  const { user } = useAuth();
  const { selectedCity, setSelectedCity, availableCities, registerCities } =
    useCityFilter();
  const { toast } = useToast();

  const [heroVariant, setHeroVariant] = useState<HeroVariant>(
    readStoredHeroVariant
  );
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
  const [devScreensOpen, setDevScreensOpen] = useState(false);
  const [draftCity, setDraftCity] = useState(selectedCity);
  const [draftAvailable, setDraftAvailable] = useState(false);
  const [createOpen, setCreateOpen] = useState(false);

  const listSectionRef = useRef<HTMLElement>(null);
  const detailReqSeqRef = useRef<Record<string, number>>({});
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  // Scope dark-purple arena theme strictly to the Home route
  useEffect(() => {
    const html = document.documentElement;
    const body = document.body;
    html.classList.add("arena-home");
    body.classList.add("arena-home");

    const themeMeta = document.querySelector('meta[name="theme-color"]');
    const prevThemeColor = themeMeta?.getAttribute("content") ?? "#090d12";
    themeMeta?.setAttribute("content", "#100b1f");

    return () => {
      html.classList.remove("arena-home");
      body.classList.remove("arena-home");
      themeMeta?.setAttribute("content", prevThemeColor);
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

  const handleSelectVariant = useCallback((variant: HeroVariant) => {
    setHeroVariant(variant);
    saveHeroVariant(variant);
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }, []);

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

  const handleScrollToTop = useCallback(() => {
    window.scrollTo({
      top: 0,
      behavior: prefersReducedMotion() ? "auto" : "smooth",
    });
  }, []);

  const handleCreateGame = useCallback(() => {
    if (user) {
      setCreateOpen(true);
    } else {
      navigate("/login?next=/cabinet/games");
    }
  }, [user, navigate]);

  const handleOpenProfile = useCallback(() => {
    if (user) {
      navigate("/cabinet/profile");
    } else {
      navigate("/login?next=/cabinet/profile");
    }
  }, [user, navigate]);

  const handleOpenClub = useCallback(() => {
    if (primaryClub) {
      navigate(`/cabinet/clubs/${primaryClub.id}`);
    } else {
      navigate("/clubs");
    }
  }, [primaryClub, navigate]);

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

  const cleanBotUsername = (bot_username || "mini_football_robot")
    .trim()
    .replace(/^@+/, "");

  return (
    <>
      <div className="layout content isArena">
        <main className="public">
          <div className={`gm-home skin${heroVariant}`}>
            <HeroSlider
              activeVariant={heroVariant}
              onSelectVariant={handleSelectVariant}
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
              onCreateGame={handleCreateGame}
              onOpenProfile={handleOpenProfile}
              onOpenClub={handleOpenClub}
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
                        onClick={() => setCreateOpen(true)}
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

      <GameBottomNavigation
        user={user}
        botUsername={bot_username}
        activeVariant={heroVariant}
        onScrollToTop={handleScrollToTop}
        onScrollToFeed={handleScrollToFeed}
        onCreateGame={handleCreateGame}
        onOpenDevScreens={IS_DEV ? () => setDevScreensOpen(true) : undefined}
      />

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

      {IS_DEV ? (
        <ModalSheet
          open={devScreensOpen}
          onClose={() => setDevScreensOpen(false)}
          title="Экраны (Dev)"
        >
          <p className="muted">
            Переключение вариантов главного баннера и быстрый переход по разделам.
          </p>
          <div className="stack">
            {HERO_VIEWS.map((view) => (
              <button
                key={view.id}
                type="button"
                className={`btn ${heroVariant === view.id ? "active" : "secondary"}`}
                onClick={() => {
                  handleSelectVariant(view.id);
                  setDevScreensOpen(false);
                }}
              >
                <span>
                  0{view.id} · {view.label}
                </span>
              </button>
            ))}
          </div>
          <div className="stack">
            <Link
              to="/clubs"
              className="btn secondary"
              onClick={() => setDevScreensOpen(false)}
            >
              Каталог клубов
            </Link>
            <Link
              to="/cabinet"
              className="btn secondary"
              onClick={() => setDevScreensOpen(false)}
            >
              Личный кабинет
            </Link>
            <a
              href={`https://t.me/${cleanBotUsername}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn secondary"
            >
              <Send size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>Открыть Telegram-бот</span>
            </a>
          </div>
        </ModalSheet>
      ) : null}

      <CreateGameModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(gameId) => onGoToCabinet(gameId)}
      />
    </>
  );
}
