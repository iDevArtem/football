// frontend/src/pages/PublicSchedule.tsx
import { useEffect, useMemo, useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarSearch,
  Plus,
  Search,
  Send,
  SlidersHorizontal,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { CreateGameModal } from "../components/CreateGameModal";
import { getLocalDayDiff, MatchCard } from "../components/MatchCard";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import type { GameSummary } from "../types/domain";
import { parseUtcDate } from "../utils/dates";
import { isStandalonePwa, openTelegramLink } from "../utils/pwa";

type DateFilter = "all" | "today" | "tomorrow" | "weekend";

const DATE_TABS: { key: DateFilter; label: string }[] = [
  { key: "all", label: "Все даты" },
  { key: "today", label: "Сегодня" },
  { key: "tomorrow", label: "Завтра" },
  { key: "weekend", label: "Выходные" },
];

export function PublicSchedule({
  onGoToCabinet,
}: {
  onGoToCabinet: (gameId?: string) => void;
}) {
  const { bot_username } = useAppConfig();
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

  const [dayFilter, setDayFilter] = useState<DateFilter>("all");
  const [onlyAvailable, setOnlyAvailable] = useState(false);
  const [filtersOpen, setFiltersOpen] = useState(false);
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

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setLoadError(null);
    setDetailsById({});
    setExpandedIds({});

    apiRequest<GameSummary[]>("/games/public")
      .then((data) => {
        if (cancelled) return;
        const list = Array.isArray(data) ? data : [];
        setGames(list);
        registerCities(list.map((g) => g.city));
      })
      .catch((e: any) => {
        if (cancelled) return;
        console.error(e);
        setLoadError(e?.message || "Не удалось загрузить расписание матчей");
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id, registerCities]);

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
    } catch (e: any) {
      if (!mountedRef.current || detailReqSeqRef.current[id] !== nextSeq) {
        return;
      }
      toast(e?.message || "Не удалось загрузить состав матча");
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
      Boolean(normalizedCity) &&
      selectedCity.trim() !== ALL_CITIES;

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
        if (dayFilter === "today") {
          if (getLocalDayDiff(dt) !== 0) return false;
        } else if (dayFilter === "tomorrow") {
          if (getLocalDayDiff(dt) !== 1) return false;
        } else if (dayFilter === "weekend") {
          const dayOfWeek = dt.getDay();
          if (dayOfWeek !== 0 && dayOfWeek !== 6) return false;
        }
      }

      return true;
    });
  }, [games, selectedCity, onlyAvailable, dayFilter]);

  const handleFindClick = () => {
    const prefersReducedMotion =
      typeof window !== "undefined" &&
      window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    listSectionRef.current?.scrollIntoView({
      behavior: prefersReducedMotion ? "auto" : "smooth",
    });
  };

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

  const handleResetFilters = () => {
    setSelectedCity(ALL_CITIES);
    setOnlyAvailable(false);
    setDayFilter("all");
    setDraftCity(ALL_CITIES);
    setDraftAvailable(false);
    setFiltersOpen(false);
  };

  const cleanBotUsername = (bot_username || "mini_football_robot")
    .trim()
    .replace(/^@+/, "");

  const hasActiveModalFilters =
    onlyAvailable || selectedCity.trim() !== ALL_CITIES;

  return (
    <>
      <section className="hero">
        <div className="heroCopy">
          <div className="eyebrow">Любительский футбол</div>
          <h1>
            Выходи <br />
            <span>на поле</span>
          </h1>
          <p>Находи матчи рядом и собирай свою команду.</p>
          <div className="row">
            <button
              type="button"
              className="btn primary"
              onClick={handleFindClick}
            >
              <Search
                size={19}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Найти игру</span>
            </button>
            {user ? (
              <button
                type="button"
                className="btn secondary"
                onClick={() => setCreateOpen(true)}
              >
                <Plus
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Создать игру</span>
              </button>
            ) : (
              <Link to="/login?next=/cabinet/games" className="btn secondary">
                <Plus
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Создать игру</span>
              </Link>
            )}
          </div>
        </div>
      </section>

      <section id="list" ref={listSectionRef}>
        <div className="tools">
          <SectionHeading>Афиша матчей</SectionHeading>

          <div className="tabs" role="tablist" aria-label="Фильтр по дате">
            {DATE_TABS.map((tab) => (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={dayFilter === tab.key}
                className={`btn ${dayFilter === tab.key ? "active" : "ghost"}`}
                onClick={() => setDayFilter(tab.key)}
              >
                {tab.label}
              </button>
            ))}
          </div>

          <button
            type="button"
            className={`ib filterBtn ${hasActiveModalFilters ? "lime" : ""}`}
            aria-label="Фильтры матчей"
            title="Фильтры матчей"
            onClick={openFiltersModal}
          >
            <SlidersHorizontal
              size={20}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
          </button>
        </div>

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
                <Link to="/login?next=/cabinet/games" className="btn primary">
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
          <div className="grid3 fixtures">
            {filteredGames.map((g) => {
              const mergedGame = detailsById[g.id]
                ? { ...g, ...detailsById[g.id] }
                : g;
              return (
                <MatchCard
                  key={g.id}
                  game={mergedGame}
                  currentUserId={user?.id ?? null}
                  expanded={Boolean(expandedIds[g.id])}
                  onToggleExpand={() => void handleToggleExpand(mergedGame)}
                  onOpen={() => onGoToCabinet(g.id)}
                  isPublicView
                />
              );
            })}
          </div>
        )}
      </section>

      <section className="callout row between wrap">
        <div className="row">
          <Send
            size={30}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <div>
            <h3>Игры в Telegram</h3>
            <p className="muted">
              Записывайтесь из чата и следите за составом.
            </p>
          </div>
        </div>
        <a
          href={`https://t.me/${cleanBotUsername}`}
          target="_blank"
          rel="noopener noreferrer"
          className="btn secondary"
          onClick={(e) => {
            if (isStandalonePwa()) {
              e.preventDefault();
              openTelegramLink(`https://t.me/${cleanBotUsername}`);
            }
          }}
        >
          Открыть в Telegram
        </a>
      </section>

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

      <CreateGameModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(gameId) => onGoToCabinet(gameId)}
      />
    </>
  );
}
