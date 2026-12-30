import { Presence, PreviewSlot } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useState, useEffect, useMemo, useRef } from "react";
import { Link, useSearchParams, useLocation, useNavigate } from "react-router-dom";
import {
  ArrowRight,
  CalendarSearch,
  ChevronDown,
  LayoutGrid,
  MapPin,
} from "lucide-react";
import { useGameData, usePublicGames } from "../hooks/useGameData";
import { useCompactBoard } from "../hooks/useCompactBoard";
import { useAuth } from "../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import type { ClubSummary, GameSummary } from "../types/domain";
import { personalLiveGame } from "../components/home/field";
import { GameDock } from "../components/home/GameBottomNavigation";
import { GameTopNavigation } from "../components/home/GameTopNavigation";
import type { ScheduledLesson } from "../types/training";
import { LessonRow, MatchEventCard } from "../components/home/MatchEventCard";
import { MatchFilters, GamesFilterSheet } from "../components/home/MatchFilters";
import { MatchPreview, MatchRoster } from "../components/home/MatchPreview";
import { formatHomeMatchWhen, HOME_DATE_TABS } from "../components/home/homeUtils";
import { boardKind, defaultKind, matchBoard, personalList, schedule, scheduledLessons, withLessons, scopes, type Scope, type Filters } from "../components/home/schedule";
import { personalGamesPath } from "../components/home/navigation";
import { ModalSheet } from "../components/ui/ModalSheet";
import "../styles/overhead.css";
import "../styles/games.css";

export interface HomePageProps {
  onCreateGame: () => void;
  mode?: "my" | "archive" | "boards";
}

const empty: Record<Scope, string> = {
  upcoming: "Ближайших игр пока нет",
  my: "У вас пока нет игр",
  live: "Сейчас нет матчей в эфире",
  results: "Здесь появятся итоги игр",
};
const reset = { free: false, day: "all", city: "", search: "" } as const;

export function HomePage({ onCreateGame, mode }: HomePageProps) {
  const { user } = useAuth();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const location = useLocation();
  const { selectedCity, setSelectedCity, availableCities, registerCities } = useCityFilter();
  const archive = mode === "archive";
  const boards = mode === "boards";
  const role = ["manager", "player", "clubs"].includes(params.get("role")) ? params.get("role") : "all";
  const city = params.get("city")?.trim() || (mode ? ALL_CITIES : selectedCity);
  const scope: Scope = archive ? "results" : boards ? "live" : mode ? "my" : (Object.keys(scopes) as Scope[]).find((k) => k === params.get("tab")) ?? "upcoming";
  const picked = params.get("match");
  const publicFeed = usePublicGames(!mode);
  const personal = useGameData<GameSummary[]>(user && !archive ? boards ? "/games/my?live_only=true" : mode ? "/games?scope=my" : "/games/my" : null);
  const linked = picked ? personal.data?.find(g => g.id === picked) ?? publicFeed.data?.find(g => g.id === picked) : undefined;
  const filters: Filters = {
    scope,
    kind: boardKind(scope, params.get("kind"), linked),
    city: city === ALL_CITIES ? "" : city,
    search: params.get("q")?.trim() || "",
    day: archive ? "all" : HOME_DATE_TABS.find((t) => t.key === params.get("day"))?.key || "all",
    free: params.get("free") === "1" && (scope === "upcoming" || scope === "my"),
  };
  const [sheet, setSheet] = useState<"city" | "filters" | "dates" | "roster">();
  const narrow = useCompactBoard();
  const scroller = useRef<HTMLDivElement>(null);
  const history = useGameData<GameSummary[]>(
    user && scope === "results" ? "/games/history" : null,
    60000,
  );
  const clubs = useGameData<ClubSummary[]>(mode === "my" && role === "clubs" ? "/clubs/my" : null, 60000);
  const prior = useGameData<ScheduledLesson[]>(user && filters.kind !== "match" && scope !== "live" ? "/training/schedule?player=1" : null, 60000);
  const feeds = [publicFeed, personal, history, clubs, prior];
  const loading = feeds.some((feed) => feed.loading);
  const errors = feeds.filter((feed) => feed.error);
  const stale = feeds.find(feed => feed.stale);
  const more = publicFeed.hasMore;
  // Re-evaluate midnight and kickoff on each feed update, even if the visible rows haven't changed.
  const now = Date.now();
  const { rows: games, selected } = matchBoard(
    f => mode
      ? personalList((archive ? history : personal).data ?? [], user.id,
          archive ? "history" : boards ? "all" : role, f, now, clubs.data)
      : schedule(publicFeed.data ?? [], personal.data ?? [], history.data ?? [], f, now),
    filters, picked, narrow, now,
  );
  const entries = withLessons(games, scheduledLessons(prior.data ?? [], filters, now, role), now);
  const cities = useMemo(
    () => Array.from(new Set([ALL_CITIES, city, ...availableCities])),
    [city, availableCities],
  );
  const filterActive = !!(filters.kind !== defaultKind(scope) || filters.city || filters.search || filters.free || filters.day !== "all");
  const playing = archive || boards ? undefined
    : user && !personal.stale ? personalLiveGame(personal.data ?? [], user.id) ?? null : null;

  useEffect(() => {
    registerCities(
      [...(publicFeed.data ?? []), ...(personal.data ?? []), ...(history.data ?? []), ...(prior.data ?? [])].map((g) => g.city),
    );
  }, [publicFeed.data, personal.data, history.data, prior.data, registerCities]);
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
    if (patch.scope && patch.scope !== scope) {
      const query = new URLSearchParams(params);
      for (const key of ["match", "tab", "role", "day"]) query.delete(key);
      if (patch.scope === "live") query.delete("kind");
      if (!patch.free) query.delete("free");
      if (patch.scope === "my") return navigate(personalGamesPath(query));
      if (patch.scope !== "upcoming") query.set("tab", patch.scope);
      navigate("/games" + (query.size ? "?" + query : ""));
      return;
    }
    const next = { ...filters, ...patch };
    if (!mode && patch.city !== undefined) setSelectedCity(next.city || ALL_CITIES);
    update({
      tab: mode || next.scope === "upcoming" ? "" : next.scope,
      day: next.day === "all" ? "" : next.day,
      free: next.free ? "1" : "",
      city: next.city,
      q: next.search,
      kind: next.kind === defaultKind(scope) ? "" : next.kind || "all",
      match: "",
    });
    scroller.current?.scrollTo(0, 0);
  }
  function togglePersonal() {
    const query = new URLSearchParams(params);
    for (const key of ["match", "tab", "role"]) query.delete(key);
    if (!mode && scope === "results") query.delete("day");
    if (mode) query.set("tab", scope);
    const path = mode ? "/games" : scope === "live" ? "/cabinet/live" : "/cabinet/games/history";
    navigate(path + (query.size ? "?" + query : ""));
  }
  function close() {
    setSheet(undefined);
  }
  const training = filters.kind === "training";
  const create = training
    ? () => navigate("/games/new?kind=training", { state: { city: filters.city } })
    : onCreateGame;
  const createLabel = training ? "Создать тренировку" : "Создать игру";
  const preview = selected && (
    <MatchPreview
      key={user?.id + ":" + selected.id}
      game={selected}
      uid={user?.id}
      now={now}
      refresh={() => Promise.all(feeds.map(feed => feed.refresh()))}
      stale={stale?.stale}
      pin={!picked ? () => update({ match: selected.id }) : undefined}
      roster={() => {
        if (!picked) update({ match: selected.id });
        setSheet("roster");
      }}
      open={() => navigate((boards ? "/cabinet/live/" : "/cabinet/games/") + selected.id, { state: { fromSchedule: true } })}
    />
  );
  let lastDay = "";
  return (
    <main className="overhead games-page" data-scene={entries.length ? scope : "empty"}>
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
      <GameDock playing={playing} city={filters.city} action={{ label: createLabel, onClick: create }} />
      <section className="games-board" id="list" aria-label="Расписание игр">
        <MatchFilters value={filters} change={change} archive={archive} open={setSheet} />
        <div className="games-list" ref={scroller} tabIndex={0} aria-label="Список игр">
          {scope === "my" && (
            <div className="schedule-options" role="group" aria-label="Роль в игре">
              {Object.entries({ all: "Все", player: "Играю", manager: "Организую", clubs: "Мои клубы" }).map(([key, label]) =>
                <button key={key} aria-pressed={role === key}
                  onClick={() => update({ role: key === "all" ? "" : key, match: "" })}>{label}</button>
              )}
            </div>
          )}
          {user && (scope === "live" || scope === "results") && (
            <div className="schedule-options" role="group" aria-label="Какие игры показать">
              <button aria-pressed={!mode} onClick={() => mode && togglePersonal()}>Все</button>
              <button aria-pressed={!!mode} onClick={() => !mode && togglePersonal()}>
                {scope === "live" ? "Мои и подготовка" : "Мои и отменённые"}
              </button>
            </div>
          )}
          {stale && <ErrorState retry={stale.refresh}>{stale.stale}</ErrorState>}
          {!!errors.length && (
            <ErrorState retry={() => Promise.all(errors.map((feed) => feed.refresh()))}>
              {entries.length ? "Не все игры загрузились" : errors[0].error}
            </ErrorState>
          )}
          {picked && !selected && !loading && !!games.length && (
            <div className="games-warning" role="status">
              Встречи больше нет в списке
              <button onClick={() => update({ match: "" })}>К играм</button>
            </div>
          )}
          {entries.map((entry) => {
            const duration = "game" in entry ? entry.game.duration_minutes : entry.lesson.duration;
            const when = formatHomeMatchWhen(entry.start_at, duration, new Date(now));
            const date = when.dayLabel;
            const first = date !== lastDay;
            lastDay = date;
            if ("lesson" in entry) return (
              <div key={entry.id}>
                {first && <h2>{date}</h2>}
                <LessonRow lesson={entry.lesson} now={now} />
              </div>
            );
            const { game } = entry;
            return (
              <div key={game.id}>
                {first && <h2>{date}</h2>}
                <MatchEventCard
                  game={game}
                  when={when}
                  uid={user?.id}
                  now={now}
                  selected={game.id === selected?.id}
                  onSelect={() => {
                    if (!narrow || !user) return update({ match: game.id }, narrow);
                    navigate((boards ? "/cabinet/live/" : "/cabinet/games/") + game.id, { state: { fromSchedule: true } });
                  }}
                />
              </div>
            );
          })}
          {loading && (
            <LoadingState>Загружаем игры…</LoadingState>
          )}
          {!loading && !errors.length && !entries.length && (
            <div className="games-empty" role="status">
              <CalendarSearch />
              <b>{training ? "Нет подходящих тренировок" : filterActive ? "Нет подходящих игр" : empty[scope]}</b>
              {more && <p>В списке есть ещё матчи. Загрузите следующую страницу.</p>}
              {filterActive ? (
                <button className="games-action" onClick={() => change({ ...reset, kind: defaultKind(scope) })}>
                  Сбросить фильтры
                </button>
              ) : scope === "upcoming" ? (
                <button className="games-action" onClick={create}>
                  {createLabel}
                </button>
              ) : (
                <button className="games-action" onClick={() => change({ scope: "upcoming" })}>
                  Ближайшие игры
                </button>
              )}
            </div>
          )}
          {more && (
            <button className="games-text" disabled={publicFeed.busy} onClick={publicFeed.more}>
              {publicFeed.moreLabel}
            </button>
          )}
          {scope === "my" && user && (
            <Link className="games-text" to="/cabinet/games/pitch">
              <LayoutGrid size={17} /> Расстановка · Демо
              <ArrowRight size={17} />
            </Link>
          )}
        </div>
      </section>
      <PreviewSlot>{!narrow && preview}</PreviewSlot>
      <Presence>{(sheet === "filters" || sheet === "city" || sheet === "dates") && (
        <GamesFilterSheet archive={archive} value={filters} change={change} cities={cities} panel={sheet} close={close} />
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
