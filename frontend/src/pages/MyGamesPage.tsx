import { Presence, PreviewSlot } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useEffect, useState } from "react";
import { Link, useSearchParams, useNavigate } from "react-router-dom";
import { CalendarSearch, SlidersHorizontal, Goal, Radio, LayoutGrid } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useCompactBoard } from "../hooks/useCompactBoard";
import { ALL_CITIES } from "../hooks/useCityFilter";
import { BoardFrame } from "../components/home/BoardFrame";
import { MatchEventCard } from "../components/home/MatchEventCard";
import { MatchPreview, MatchRoster } from "../components/home/MatchPreview";
import { GamesFilterSheet } from "../components/home/MatchFilters";
import { HOME_DATE_TABS, formatHomeMatchWhen } from "../components/home/homeUtils";
import { matchBoard, personalList, type Filters } from "../components/home/schedule";
import { ModalSheet } from "../components/ui/ModalSheet";
import type { GameSummary } from "../types/domain";
import "../styles/personal.css";

const tabs = { all: "Все", player: "Играю", manager: "Организую", history: "История" };
export default function MyGamesPage({ history = false }: { history?: boolean }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const compact = useCompactBoard();
  const [panel, setPanel] = useState<"roster" | "filters">();
  const tab = history
    ? "history"
    : ["player", "manager"].includes(params.get("role"))
      ? params.get("role")
      : "all";
  const filters: Filters = {
    scope: history ? "results" : "my",
    city: params.get("city") || "",
    search: params.get("q") || "",
    free: !history && params.get("free") === "1",
    day: history ? "all" : (HOME_DATE_TABS.find((d) => d.key === params.get("day"))?.key ?? "all"),
  };
  const feed = useGameData<GameSummary[]>(history ? "/games/history" : "/games?scope=my");
  const now = Date.now();
  const filtered = filters.city || filters.search || filters.free || filters.day !== "all";
  const match = params.get("match");
  const { rows, selected } = matchBoard(
    f => personalList(feed.data ?? [], user.id, tab, f, now),
    filters, match, compact, now,
  );
  useEffect(() => {
    if (panel === "roster" && !selected) setPanel(undefined);
  }, [panel, selected]);
  const cities = Array.from(
    new Set([ALL_CITIES, filters.city, ...(feed.data ?? []).map((g) => g.city)].filter(Boolean)),
  );
  function update(patch: Partial<Filters>, id?: string) {
    const f = { ...filters, ...patch };
    const next = new URLSearchParams();
    if (tab === "player" || tab === "manager") next.set("role", tab);
    if (f.city) next.set("city", f.city);
    if (f.search) next.set("q", f.search);
    if (f.day !== "all") next.set("day", f.day);
    if (f.free) next.set("free", "1");
    if (id) next.set("match", id);
    setParams(next, { replace: true });
  }
  const close = () => setPanel(undefined);
  const create = () => navigate("/games/new");
  const card = selected && (
    <MatchPreview
      key={selected.id}
      uid={user.id}
      game={selected}
      now={now}
      refresh={feed.refresh}
      stale={feed.stale}
      pin={!match ? () => update({}, selected.id) : undefined}
      roster={() => {
        update({}, selected.id);
        setPanel("roster");
      }}
      open={() => navigate("/cabinet/games/" + selected.id)}
    />
  );
  let last = "";
  return (
    <BoardFrame
      className="my-games"
      scene={history ? "results" : "my"}
      city={filters.city}
      location={
        <Link className="call-location" to="/games">
          <Goal size={19} />
          <span>Афиша</span>
        </Link>
      }
      shortcut={
        <Link className="games-history" to="/cabinet/live" title="Мои табло" aria-label="Мои табло">
          <Radio size={20} />
        </Link>
      }
      action={{ label: "Создать игру", onClick: create }}
    >
      <section className="games-board" aria-label="Мои игры">
        <header className="games-heading">
          <h1>{history ? "История игр" : "Мои игры"}</h1>
          <button
            className="games-adjust"
            title="Поиск и фильтры"
            aria-label="Поиск и фильтры"
            data-active={!!filtered}
            onClick={() => setPanel("filters")}
          >
            <SlidersHorizontal size={19} />
          </button>
        </header>
        <nav className="games-tabs" aria-label="Мои игры">
          {Object.entries(tabs).map(([key, label]) => (
            <button
              key={key}
              aria-pressed={tab === key}
              onClick={() => {
                if (key === "history" || history)
                  navigate(
                    "/cabinet/games" + (key === "history" ? "/history" : key === "all" ? "" : "?role=" + key),
                  );
                else {
                  const next = new URLSearchParams(params);
                  next.delete("match");
                  key === "all" ? next.delete("role") : next.set("role", key);
                  setParams(next, { replace: true });
                }
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        {filtered && (
          <div className="games-tags">
            <button onClick={() => update({ city: "", search: "", free: false, day: "all" })}>
              Сбросить фильтры ×
            </button>
          </div>
        )}
        <div className="games-list" tabIndex={0} key={tab + JSON.stringify(filters)}>
          {feed.stale && <ErrorState retry={feed.refresh}>{feed.stale}</ErrorState>}
          {feed.loading ? (
            <LoadingState>Загружаем игры…</LoadingState>
          ) : feed.error ? (
            <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
          ) : !rows.length ? (
            <div className="games-empty">
              <CalendarSearch />
              <b>
                {filtered
                  ? "Нет подходящих игр"
                  : history
                    ? "История пока пуста"
                    : tab === "manager"
                      ? "Вы пока не организуете игры"
                      : "Пока нет игр"}
              </b>
              {tab === "manager" ? (
                <button className="games-action" onClick={create}>
                  Создать игру
                </button>
              ) : (
                <Link className="games-action" to="/games">
                  Найти игру
                </Link>
              )}
            </div>
          ) : (
            rows.map((game) => {
              const when = formatHomeMatchWhen(game.start_at, game.duration_minutes, new Date(now));
              const group = when.dayLabel !== last;
              last = when.dayLabel;
              return (
                <div key={game.id}>
                  {group && <h2>{last}</h2>}
                  <MatchEventCard
                    game={game}
                    selected={selected?.id === game.id}
                    uid={user.id}
                    now={now}
                    when={when}
                    onSelect={() => update({}, game.id)}
                  />
                </div>
              );
            })
          )}
          {!history && (
            <Link className="games-text" to="/cabinet/games/pitch">
              <LayoutGrid size={17} />
              Расстановка · Демо
            </Link>
          )}
        </div>
      </section>
      <PreviewSlot>{!compact && card}</PreviewSlot>
      <Presence>{panel === "filters" && (
        <GamesFilterSheet
          value={filters}
          change={update}
          cities={cities}
          panel="filters"
          archive={history}
          close={close}
        />
      )}</Presence>
      <Presence>{panel === "roster" && selected && (
        <ModalSheet open title="Состав" className="games-sheet" onClose={close}>
          <MatchRoster game={selected} uid={user.id} />
        </ModalSheet>
      )}</Presence>
      <Presence>{compact && card && !panel && (
        <ModalSheet
          open
          ariaLabel="Карточка игры"
          className="games-sheet games-picked"
          onClose={() => update({})}
        >
          {card}
        </ModalSheet>
      )}</Presence>
    </BoardFrame>
  );
}
