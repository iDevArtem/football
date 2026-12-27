import { Presence, PreviewSlot } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CalendarSearch,
  ChevronDown,
  Goal,
  History,
  MapPin,
} from "lucide-react";
import { useGameData, usePublicGames } from "../hooks/useGameData";
import { useCompactBoard } from "../hooks/useCompactBoard";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import type { GameSummary } from "../types/domain";
import { GameDock } from "../components/home/GameBottomNavigation";
import { GameTopNavigation } from "../components/home/GameTopNavigation";
import { MatchEventCard } from "../components/home/MatchEventCard";
import { MatchFilters, GamesFilterSheet } from "../components/home/MatchFilters";
import { MatchPreview, MatchRoster } from "../components/home/MatchPreview";
import { formatHomeMatchWhen, HOME_DATE_TABS } from "../components/home/homeUtils";
import { schedule, scopes, type Scope, type Filters } from "../components/home/schedule";
import { ModalSheet } from "../components/ui/ModalSheet";
import "../styles/overhead.css";
import "../styles/games.css";

export interface HomePageProps {
  onCreateGame: () => void;
  onGoToCabinet: (gameId?: string) => void;
}

const empty: Record<Scope, string> = {
  upcoming: "Ближайших игр пока нет",
  my: "У вас пока нет игр",
  live: "Сейчас нет матчей в эфире",
  results: "Здесь появятся итоги игр",
};
const reset = { free: false, day: "all", city: "", search: "" } as const;

export function HomePage({ onCreateGame, onGoToCabinet }: HomePageProps) {
  const { user, loading: authLoading } = useAuth();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedCity, setSelectedCity, availableCities, registerCities } = useCityFilter();
  const city = params.get("city")?.trim() || selectedCity;
  const scope = (Object.keys(scopes) as Scope[]).find((k) => k === params.get("tab")) ?? "upcoming";
  const filters: Filters = {
    scope,
    city: city === ALL_CITIES ? "" : city,
    search: params.get("q")?.trim() || "",
    day: HOME_DATE_TABS.find((t) => t.key === params.get("day"))?.key || "all",
    free: params.get("free") === "1" && (scope === "upcoming" || scope === "my"),
  };
  const [sheet, setSheet] = useState<"city" | "filters" | "dates" | "roster">();
  const narrow = useCompactBoard();
  const scroller = useRef<HTMLDivElement>(null);
  const publicFeed = usePublicGames();
  const personal = useGameData<GameSummary[]>(user ? "/games/my" : null);
  const history = useGameData<GameSummary[]>(
    user && scope === "results" ? "/games/history" : null,
    60000,
  );
  const guest = scope === "my" && !user && !authLoading;
  const feeds = scope === "my" ? [personal] : [publicFeed, personal, history];
  const loading = feeds.some((feed) => feed.loading);
  const errors = feeds.filter((feed) => feed.error);
  const more = scope !== "my" && publicFeed.hasMore;
  // Re-evaluate midnight and kickoff on each feed update, even if the visible rows haven't changed.
  const now = Date.now();
  const games = schedule(publicFeed.data ?? [], personal.data ?? [], history.data ?? [], filters, now);
  const picked = params.get("match");
  const selected = picked ? games.find((g) => g.id === picked) : !narrow ? games[0] : undefined;
  const cities = useMemo(
    () => Array.from(new Set([ALL_CITIES, city, ...availableCities])),
    [city, availableCities],
  );
  const filterActive = !!(filters.city || filters.search || filters.free || filters.day !== "all");
  const hasLive =
    schedule(
      publicFeed.data ?? [],
      personal.data ?? [],
      [],
      { ...filters, scope: "live", day: "all", free: false },
      now,
    ).length > 0;

  useEffect(() => {
    registerCities(
      [...(publicFeed.data ?? []), ...(personal.data ?? []), ...(history.data ?? [])].map((g) => g.city),
    );
  }, [publicFeed.data, personal.data, history.data, registerCities]);
  useEffect(() => {
    if (!selected && sheet === "roster") setSheet(undefined);
  }, [selected, sheet]);

  function update(values: Record<string, string>, preview = false) {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(values)) v ? next.set(k, v) : next.delete(k);
    setParams(next, { replace: !preview, state: preview ? { fromGames: true } : null });
  }
  function closePreview() {
    if (location.state?.fromGames) navigate(-1);
    else update({ match: "" });
  }
  function change(patch: Partial<Filters>) {
    const next = { ...filters, ...patch };
    if (patch.city !== undefined) setSelectedCity(next.city || ALL_CITIES);
    update({
      tab: next.scope === "upcoming" ? "" : next.scope,
      day: next.day === "all" ? "" : next.day,
      free: next.free ? "1" : "",
      city: next.city,
      q: next.search,
      match: "",
    });
    scroller.current?.scrollTo(0, 0);
  }
  function close() {
    setSheet(undefined);
  }
  const preview = selected && (
    <MatchPreview
      key={user?.id + ":" + selected.id}
      game={selected}
      uid={user?.id}
      now={now}
      roster={() => {
        if (!picked) update({ match: selected.id });
        setSheet("roster");
      }}
      open={() => onGoToCabinet(selected.id)}
    />
  );
  let lastDay = "";
  return (
    <main className="overhead games-page" data-scene={games.length ? scope : "empty"}>
      <div className="games-park" aria-hidden="true" />
      <GameTopNavigation user={user} city={filters.city} />
      <button
        className="call-location"
        onClick={() => setSheet("city")}
        aria-haspopup="dialog"
        aria-label={"Выбрать город · " + city}
      >
        <MapPin size={18} />
        <span>{city}</span>
        <ChevronDown size={16} />
      </button>
      <GameDock city={filters.city} action={{ label: "Создать игру", onClick: onCreateGame }} />
      {user && (
        <Link
          className="games-history"
          aria-label="История игр"
          title="История игр"
          to="/cabinet/games/history"
        >
          <History size={21} />
        </Link>
      )}
      <section className="games-board" id="list" aria-label="Афиша игр">
        <MatchFilters value={filters} change={change} hasLive={hasLive} open={setSheet} />
        <div className="games-list" ref={scroller} tabIndex={0} aria-label="Список игр">
          {guest ? (
            <div className="games-empty">
              <Goal />
              <b>Ваши игры</b>
              <p>Войдите, чтобы увидеть свои матчи и встречи клубов.</p>
              <Link
                className="games-action"
                to={"/login?next=" + encodeURIComponent("/games?" + params)}
              >
                Войти
              </Link>
            </div>
          ) : (
            <>
              {!!errors.length && (
                <ErrorState retry={() => Promise.all(errors.map((feed) => feed.refresh()))}>
                  {games.length ? "Не все игры загрузились" : errors[0].error}
                </ErrorState>
              )}
              {picked && !selected && !loading && !!games.length && (
                <div className="games-warning" role="status">
                  Встречи больше нет в списке
                  <button onClick={() => update({ match: "" })}>К играм</button>
                </div>
              )}
              {games.map((game) => {
                const when = formatHomeMatchWhen(game.start_at, game.duration_minutes, new Date(now));
                const date = when.dayLabel;
                const first = date !== lastDay;
                lastDay = date;
                return (
                  <div key={game.id}>
                    {first && <h2>{date}</h2>}
                    <MatchEventCard
                      game={game}
                      when={when}
                      uid={user?.id}
                      now={now}
                      selected={game.id === selected?.id}
                      onSelect={() => update({ match: game.id }, narrow)}
                    />
                  </div>
                );
              })}
              {loading && (
                <LoadingState>Загружаем игры…</LoadingState>
              )}
              {!loading && !errors.length && !games.length && (
                <div className="games-empty" role="status">
                  <CalendarSearch />
                  <b>{filterActive ? "Нет подходящих игр" : empty[scope]}</b>
                  {more && <p>В списке есть ещё матчи. Загрузите следующую страницу.</p>}
                  {filterActive ? (
                    <button className="games-action" onClick={() => change(reset)}>
                      Сбросить фильтры
                    </button>
                  ) : scope === "upcoming" ? (
                    <button className="games-action" onClick={onCreateGame}>
                      Создать игру
                    </button>
                  ) : (
                    <button className="games-action" onClick={() => change({ scope: "upcoming" })}>
                      Смотреть сборы
                    </button>
                  )}
                </div>
              )}
              {more && (
                <button className="games-text" disabled={publicFeed.busy} onClick={publicFeed.more}>
                  {publicFeed.moreLabel}
                </button>
              )}
              {scope === "live" && user && (
                <Link className="games-text" to="/cabinet/live">
                  Мои табло и подготовка
                  <ArrowRight size={17} />
                </Link>
              )}
            </>
          )}
        </div>
      </section>
      <PreviewSlot>{!narrow && preview}</PreviewSlot>
      <Presence>{(sheet === "filters" || sheet === "city" || sheet === "dates") && (
        <GamesFilterSheet value={filters} change={change} cities={cities} panel={sheet} close={close} />
      )}</Presence>
      <Presence>{sheet === "roster" && selected && (
        <ModalSheet open onClose={close} title="Состав" className="games-sheet">
          <MatchRoster game={selected} uid={user?.id} />
        </ModalSheet>
      )}</Presence>
      <Presence>{narrow && !!preview && !sheet && (
        <ModalSheet
          open
          onClose={closePreview}
          ariaLabel="Карточка игры"
          className="games-sheet games-picked"
        >
          {preview}
        </ModalSheet>
      )}</Presence>
    </main>
  );
}
