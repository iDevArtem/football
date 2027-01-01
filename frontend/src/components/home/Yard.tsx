import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronLeft, SlidersHorizontal, WifiOff, ChevronDown, ChevronRight, MapPin } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import type { usePublicGames } from "../../hooks/useGameData";
import type { FieldEntry } from "../../types/community";
import type { GameSummary } from "../../types/domain";
import { Brand, Launch, Pitch, Faces, CityChoice } from "./HomePitch";
import { DayTabs, YardFilters } from "./YardFilters";
import {
  defaults,
  filterGames,
  groupDays,
  focusGame,
  recentResult,
  distance,
  type Point,
  type Day,
} from "./yardFeed";
import { YardMoment } from "./YardMoment";
import type { Football } from "../../types/football";
import { useGameData } from "../../hooks/useGameData";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { positions } from "../community/shared";
import { callTime } from "../field/players";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { ModalSheet } from "../ui/ModalSheet";
import { YardMatch, YardRow } from "./YardMatch";
import { MapSurface } from "../city/MapSurface";
import { cityData } from "../city/map";
import { beforeKickoff, gameRoster } from "../game/lobby";
import "../city/city.css";
import { MatchPreview, MatchRoster } from "./MatchPreview";
import { PitchIcon } from "./SceneLink";
import { formatHomeMatchWhen, getMatchVenue, prefersReducedMotion } from "./homeUtils";
import { schedule, freePlaces, acceptingReserves } from "./schedule";
import { pitchTimes, playingAt, squad, yardEvent, type YardEvent } from "./yardSchedule";
import { yardHold } from "./yardHold";
import "../../styles/games.css";
import "./yard.css";
import "./pitch.css";

interface Props {
  needsCity: boolean;
  origin?: Point;
  locate: (point: Point) => void;
  city: string;
  chooseCity: (city: string) => void;
  paused: boolean;
  feed: ReturnType<typeof usePublicGames>;
  personal?: GameSummary[];
  pending: boolean;
  error?: string;
  stale?: string;
  refresh: () => Promise<unknown>;
  searching: boolean;
  search: () => void;
  busy: boolean;
  limited?: boolean;
  offset: number;
  page: (offset: number) => void;
  people: FieldEntry[];
  children: ReactNode;
}

const titles = {
  city: "Где играем?",
  filters: "Фильтры",

  fields: "Поля и залы",
  people: "Ищут игру",
  roster: "Состав",
};
const name = (e: YardEvent) => getMatchVenue(e.game);
const clock = (t: number) => formatHomeMatchWhen(new Date(t).toISOString(), 0);
const perPage = 30;
const matchAt = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>("[data-yard-game]")?.dataset.yardGame : undefined;

export function Yard({
  needsCity,
  origin,
  locate,
  city,
  chooseCity,
  paused,
  feed,
  personal,
  pending,
  error,
  stale,
  refresh,
  searching,
  search,
  busy,
  limited,
  offset,
  page,
  people,
  children,
}: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [sheet, setSheet] = useState<keyof typeof titles>();
  const [filters, setFilters] = useState(defaults);
  const { after, pitch: filter } = filters;
  const filtered = !!(after || filter || filters.format || filters.free);
  const [day, setDay] = useState<Day>(0);
  const [dismissed, dismiss] = useState("");
  const [level, setLevel] = useState(params.has("map") ? 0 : 1);
  const cityPrompt = needsCity || params.has("chooseCity") || sheet === "city";
  const available = sheet === "people";
  const [cluster, setCluster] = useState<string[]>([]);
  const drag = useRef<number>();
  const ignoreClick = useRef(false);
  const listTop = useRef(0);
  const [landscape] = useState(() => matchMedia("(orientation: landscape) and (min-width: 540px)"));
  const [wide, setWide] = useState(landscape.matches);
  useEffect(() => {
    const resize = () => setWide(landscape.matches);
    landscape.addEventListener("change", resize);
    return () => landscape.removeEventListener("change", resize);
  }, [landscape]);
  const track = useRef<HTMLDivElement>(null);
  const middle = useRef<HTMLDivElement>(null);
  const board = useRef<HTMLElement>(null);
  const mine = params.has("mine");
  const map = params.has("map");
  const scroll = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<string>();
  const [hold] = useState(() => yardHold(setHighlight));
  const fromField = useRef(false);
  const now = new Date();
  const events = schedule(
    feed.data ?? [],
    personal ?? [],
    [],
    {
      city,
      scope: "upcoming",
      day: "all",
      search: "",
      free: false,
    },
    +now,
  ).map((g) => yardEvent(g, now));
  const selected = events.find((e) => e.game.id === params.get("match"));
  const anchor = events.find((e) => e.pitch && e.game.id === params.get("pitch"));
  const places = new Map<string, YardEvent>();
  for (const event of events) if (event.pitch && !places.has(event.pitch)) places.set(event.pitch, event);
  const source = events.filter((e) => !mine || gameRoster(e.game, user?.id).mine || e.game.can_manage);
  const matches = filterGames(source, filters, +now);
  const groups = groupDays(matches, day, now, filtered, user?.id);
  const nearest = map && matches.find((e) => groups.some((g) => g.rows.includes(e)));
  const activeGame = user && !stale && focusGame(personal ?? [], user.id, +now);
  const stats = useGameData<Football>(
    user && !activeGame && !stale && !map && !mine && !params.has("match") && !params.has("pitch")
      ? "/football/me"
      : null,
    30000,
  );
  const result = !stats.stale && recentResult(stats.data?.history ?? [], +now);
  const moment = activeGame
    ? activeGame.id + ":" + activeGame.status
    : result
      ? result.game_id + ":" + result.revision + ":" + result.closed
      : "";
  function clearCity() {
    if (params.has("chooseCity")) {
      const next = new URLSearchParams(params);
      next.delete("chooseCity");
      setParams(next, { replace: true, state: location.state });
    }
    close();
  }
  const onPitch = anchor ? events.filter((e) => e.pitch === anchor.pitch) : [];
  const times = pitchTimes(onPitch);
  const requested = Number(params.get("at"));
  const time = times.includes(requested) ? requested : anchor?.start;
  const active = anchor ? playingAt(onPitch, time) : [];
  const detail = !!selected || !!anchor;
  const preview =
    selected || !highlight ? undefined : (anchor ? active : matches).find((e) => e.game.id === highlight);
  const display = selected ? [selected] : active;
  const free = people.slice(0, perPage);
  const showingMoment =
    !!moment &&
    dismissed !== moment &&
    location.state?.dismissed !== moment &&
    !cityPrompt &&
    !map &&
    !mine &&
    !detail &&
    !params.has("match") &&
    !params.has("pitch") &&
    !sheet;

  const gamesView = !showingMoment && !cityPrompt && !available && !detail && !map;
  const sliding = gamesView && !wide;
  const covered = sliding && level === 2;

  // The browser owns the gesture. Read the snap offsets from the rendered layout,
  // including safe areas, and keep any scroll beyond the last stop for the return trip.
  function stop(next: number) {
    return next === 0 ? 0 : next === 1 ? middle.current.offsetTop : board.current.offsetTop;
  }
  function moveTo(next: number) {
    if (sliding) {
      track.current.scrollTo({ top: stop(next), behavior: prefersReducedMotion() ? "instant" : "smooth" });
    } else setLevel(next);
  }
  function syncScroll() {
    if (!sliding) {
      if (gamesView) listTop.current = scroll.current.scrollTop;
      return;
    }
    const y = track.current.scrollTop;
    const rest = stop(1);
    const high = stop(2);
    listTop.current = Math.max(0, y - high);
    const next = y < rest / 2 ? 0 : y < (rest + high) / 2 ? 1 : 2;
    if (next !== level) setLevel(next);
  }
  function resetList() {
    listTop.current = 0;
    if (sliding) track.current.scrollTop = stop(level);
    else scroll.current?.scrollTo(0, 0);
  }
  function chooseDay(d: Day) {
    resetList();
    setDay(d);
    if (level === 0) moveTo(1);
  }
  useLayoutEffect(() => {
    if (sliding) track.current.scrollTop = stop(level) + (level === 2 ? listTop.current : 0);
    else scroll.current?.scrollTo(0, detail || available ? 0 : listTop.current);
  }, [sliding, gamesView, selected?.game.id, anchor?.game.id, available, cityPrompt]);
  useLayoutEffect(() => {
    listTop.current = 0;
    setLevel(map ? 0 : 1);
    if (sliding) track.current.scrollTop = stop(1);
    else scroll.current?.scrollTo(0, 0);
    close();
  }, [map, mine]);
  useEffect(() => {
    if (location.state?.yardPlayers && user) {
      if (limited) navigate("/cabinet/community?tab=safety", { replace: true });
      else setSheet("people");
    } else if (location.state?.browse) {
      close();
      if (moment) dismiss(moment);
    }
  }, [location.key]);
  function close() {
    if (sheet === "people" && offset) page(0);
    setSheet(undefined);
  }
  const login = (url: string) => "/login?next=" + encodeURIComponent(url);
  const path = (url: string) => (user ? url : login(url));
  const inCity = "?city=" + encodeURIComponent(city);

  function show(key: "pitch" | "match", event: YardEvent) {
    close();
    setCluster([]);
    if (map && !detail) listTop.current = scroll.current?.scrollTop || 0;
    const next = new URLSearchParams({
      city,
      [key]: event.game.id,
      ...(map && { map: "1" }),
      ...(mine && { mine: "1" }),
    });
    if (key === "pitch") next.set("at", String(event.start));
    setParams(next, { state: { fromYard: true } });
  }
  function back() {
    const next = { city, ...(map && { map: "1" }), ...(mine && { mine: "1" }) };
    if (location.state?.fromYard && !location.state?.switched) navigate(-1);
    else setParams(next, { replace: true });
  }
  useEffect(() => {
    if (sheet === "roster" && !detail) close();
  }, [detail, sheet]);
  useLayoutEffect(() => {
    setHighlight(undefined);
    return hold.cancel;
  }, [selected?.game.id, anchor?.game.id, filters, day, mine, available, level]);

  // Reveal a player's row without moving the list under a hovering pointer.
  useLayoutEffect(() => {
    if (!preview || !fromField.current) return;
    scroll.current?.querySelector('.yard-row[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [preview?.game.id]);

  function interactions(field: boolean): HTMLAttributes<HTMLDivElement> {
    if (selected) return {};
    function highlightGame(id: string) {
      hold.cancel();
      fromField.current = field;
      setHighlight(id);
    }
    return {
      onPointerOver(e) {
        const id = matchAt(e.target);
        if (e.pointerType === "mouse" && id && id !== matchAt(e.relatedTarget)) highlightGame(id);
      },
      onPointerOut(e) {
        const id = matchAt(e.target);
        if (e.pointerType === "mouse" && id && id !== matchAt(e.relatedTarget)) setHighlight(undefined);
      },
      onFocus(e) {
        const id = matchAt(e.target);
        if (id && e.target.matches(":focus-visible")) highlightGame(id);
      },
      onBlur(e) {
        // Moving focus from a held row to its player precedes that player's click.
        if (matchAt(e.target) && !matchAt(e.relatedTarget)) setHighlight(undefined);
      },
      onPointerDown(e) {
        const id = matchAt(e.target);
        if (!e.isPrimary || !id || e.pointerType === "mouse") return hold.cancel();
        fromField.current = field;
        hold.start(e, id);
      },
      onPointerMove: hold.move,
      onPointerUp: hold.end,
      onPointerCancel: hold.cancel,
      onContextMenu(e) {
        if (matchAt(e.target)) e.preventDefault();
      },
      onClickCapture(e) {
        if (e.detail && matchAt(e.target) && hold.consumeClick()) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
    };
  }

  const loadMore = feed.hasMore && (
    <button className="games-text" disabled={feed.busy} onClick={feed.more}>
      {feed.moreLabel}
    </button>
  );
  function card(e: YardEvent, dayLabel?: string) {
    return (
      <div data-yard-game={e.game.id}>
        <YardRow
          day={dayLabel}
          km={distance(origin, e.game)}
          game={e.game}
          uid={user?.id}
          time={e.when.time}
          selected={preview === e}
          open={() => show("match", e)}
        />
      </div>
    );
  }
  function changeTime(t: number) {
    const next = new URLSearchParams(params);
    next.set("at", String(t));
    setParams(next, { replace: true, state: location.state });
  }
  const view = cityPrompt ? "city" : available ? "people" : detail ? 2 : level;
  const spots = map
    ? cityData(
        city,
        [],
        groups.flatMap((g) => g.rows.map((e) => e.game)),
        [],
        +now,
        user?.id,
      ).spots
    : [];
  function mapPick(ids: string[]) {
    const event = matches.find((e) => e.game.id === ids[0]);
    if (ids.length === 1 && event) show("match", event);
    else setCluster(ids);
  }
  const notice = error || stale;
  if (showingMoment)
    return (
      <YardMoment
        key={moment}
        game={activeGame || undefined}
        uid={user.id}
        result={activeGame ? undefined : result}
        city={city}
        origin={origin}
        changeCity={() => setSheet("city")}
        done={() => {
          dismiss(moment);
          setParams(params, { replace: true, state: { ...location.state, dismissed: moment } });
        }}
      />
    );
  function collapse() {
    if (available) close();
    else if (detail) back();
    else moveTo((level + 1) % 3);
  }
  function peopleList() {
    return (
      <>
        <div className="hp-people">
          <h2>
            Ищут игру{" "}
            <small>
              {offset + free.length}
              {people.length > perPage && "+"}
            </small>
          </h2>
          {!limited && (
            <button
              className="hp-search"
              disabled={busy || pending}
              onClick={() => {
                close();
                search();
              }}
            >
              {searching ? "Мой поиск" : "Ищу игру"}
            </button>
          )}
          {pending && <LoadingState />}
          {!pending && !free.length && <p>Сейчас никто не ищет игру.</p>}
          {free.map((p) => (
            <Link key={p.id} to={"/?entry=" + encodeURIComponent(p.id)}>
              <PlayerAvatar name={p.name} size={43} />
              <span>
                {p.mine ? "Мой поиск" : p.name}
                <small>{positions[p.position] || p.position || p.area}</small>
              </span>
              <b>{callTime(p.start)}</b>
              <ChevronRight size={16} />
            </Link>
          ))}
        </div>
        {offset > 0 && (
          <button className="games-text" onClick={() => page(offset - perPage)}>
            Назад
          </button>
        )}
        {people.length > perPage && (
          <button className="games-text" onClick={() => page(offset + perPage)}>
            Дальше
          </button>
        )}
      </>
    );
  }
  function list() {
    if (!events.length && pending)
      return (
        <div className="hp-loading" role="status" aria-label="Загружаем игры">
          {[1, 2, 3].map((i) => (
            <i key={i} />
          ))}
        </div>
      );
    if (!events.length && error)
      return (
        <div className="hp-empty" role="alert">
          <WifiOff />
          <h2>Нет соединения</h2>
          <p>Проверьте интернет и попробуйте ещё раз</p>
          <button className="fb-primary" onClick={refresh}>
            Обновить
          </button>
        </div>
      );
    if (!source.length)
      return (
        <div className="hp-empty">
          <PitchIcon />
          <h2>{mine ? "Нет моих игр" : "Пока нет игр"}</h2>
          <p>{mine ? "Запишитесь на ближайшую игру" : "В этом городе ещё не открыли сбор"}</p>
          {mine ? (
            <Link className="fb-primary" to={"/" + inCity}>
              Все игры
            </Link>
          ) : user && !limited ? (
            <button className="fb-primary" disabled={busy || pending} onClick={search}>
              {searching ? "Мой поиск" : "Ищу игру"}
            </button>
          ) : (
            <button className="fb-primary" onClick={() => setSheet("city")}>
              Выбрать другой город
            </button>
          )}
        </div>
      );
    if (filtered && !groups.some((g) => g.rows.length))
      return (
        <div className="hp-empty">
          <SlidersHorizontal />
          <h2>Таких игр пока нет</h2>
          <p>Измените время или формат игры</p>
          <button className="fb-primary" onClick={() => setFilters(defaults)}>
            Сбросить фильтры
          </button>
        </div>
      );
    return (
      <>
        {groups.map(({ diff, rows }, i) => {
          const label = diff === 0 ? "Сегодня" : diff === 1 ? "Завтра" : rows[0]?.when.dayLabel;
          const pinned = !!(i === 0 && rows.length && gameRoster(rows[0].game, user?.id).mine);
          if (!rows.length)
            return (
              <div className="hp-empty hp-today" key={diff}>
                <h2>{label} игр нет</h2>
                {free.length > 0 && (
                  <>
                    <p>Ищут игру · {free.length}</p>
                    <Faces people={free.slice(0, 7)} />
                    <button className="fb-secondary" onClick={() => setSheet("people")}>
                      Посмотреть игроков
                    </button>
                  </>
                )}
              </div>
            );
          return (
            <div key={diff}>
              {(i > 0 || day === 2) && (
                <div className="hp-day">
                  {label}
                  {i > 0 && day !== 2 && rows.length > 2 && (
                    <button onClick={() => chooseDay(diff === 1 ? 1 : 2)}>
                      Все игры <ChevronRight size={14} />
                    </button>
                  )}
                </div>
              )}
              {rows.slice(0, i > 0 && day !== 2 ? 2 : undefined).map((e, j) => (
                <div key={e.game.id}>
                  {pinned && j === 1 && <div className="hp-day">Ещё {label.toLowerCase()}</div>}
                  {card(e, j === 0 && pinned ? label : undefined)}
                </div>
              ))}
            </div>
          );
        })}
      </>
    );
  }
  return (
    <>
      {!params.toString() && <Launch />}
      <div
        className="yard-scene"
        data-level={gamesView ? "field" : view}
        data-covered={covered || undefined}
        {...interactions(true)}
      >
        {map && !detail && !cityPrompt && !available ? (
          <div className="city-map yard-map">
            <MapSurface
              gameLabel={(g) => {
                const row = matches.find((e) => e.game.id === g.id);
                const free = freePlaces(g, +now);
                return [row?.when.time, free ? "мест " + free : acceptingReserves(g, +now) ? "резерв" : ""]
                  .filter(Boolean)
                  .join(" · ");
              }}
              spots={spots}
              visible={spots}
              demo={false}
              favorites={[]}
              pick={(s) => mapPick(s.activities.map((a) => a.id))}
              cluster={(group) => mapPick(group.flatMap((s) => s.activities.map((a) => a.id)))}
              browse={() => setLevel(2)}
            />
            <button
              className="hp-map-back"
              onClick={() => {
                const next = new URLSearchParams(params);
                next.delete("map");
                setParams(next, { replace: true, state: location.state });
              }}
            >
              <PitchIcon />
              На поле
            </button>
            {!spots.length && (
              <Link to={"/venues" + inCity + "&map=1"}>Игры без координат · Карта площадок</Link>
            )}
          </div>
        ) : detail ? (
          <Brand />
        ) : (
          <Pitch
            full={gamesView}
            empty={
              cityPrompt || !events.length || (!groups[0]?.rows.length && !filtered) || available || !!error
            }
            paused={paused || !!sheet}
            people={people}
            guest={!user}
            available={() =>
              user ? setSheet("people") : navigate(login("/cabinet/community" + inCity + "&tab=players"))
            }
          >
            {preview && !covered ? (
              <button
                className="hp-preview"
                data-yard-game={preview.game.id}
                onClick={() => show("match", preview)}
              >
                <span>
                  {preview.when.time} · {name(preview)}
                  <span>
                    {squad(preview.game, user?.id).map((p) => (
                      <b key={p.key}>{p.name}</b>
                    ))}
                    {!preview.game.confirmed_count && "Пока никто не записался"}
                  </span>
                </span>
              </button>
            ) : null}
          </Pitch>
        )}
      </div>
      <div ref={track} className={sliding ? "yard-track" : "yard-static"} onScroll={syncScroll}>
        {sliding && <div ref={middle} className="yard-stop" />}
        <section
          ref={board}
          className="yard-board"
          data-level={view}
          aria-label={selected ? "Карточка игры" : anchor ? "Расписание поля" : "Встречи во дворе"}
        >
          {cityPrompt ? (
            <div className="yard-scroll">
              <h2>Где играем?</h2>
              <CityChoice
                city={city}
                locate={locate}
                games={[...(feed.data ?? []), ...(personal ?? [])]}
                pick={(c) => {
                  close();
                  chooseCity(c);
                }}
              />
              {!needsCity && (
                <button className="games-text" onClick={clearCity}>
                  Отмена
                </button>
              )}
            </div>
          ) : (
            <>
              <div className="yard-head">
                <button
                  className="yard-grab"
                  aria-label={
                    available
                      ? "К играм"
                      : detail
                        ? "Свернуть игру"
                        : level === 2
                          ? "Показать двор"
                          : "Развернуть список"
                  }
                  onPointerDown={(e) => {
                    ignoreClick.current = false;
                    drag.current = e.clientY;
                    e.currentTarget.setPointerCapture(e.pointerId);
                  }}
                  onPointerCancel={() => {
                    drag.current = undefined;
                  }}
                  onPointerUp={(e) => {
                    const delta = e.clientY - (drag.current ?? e.clientY);
                    drag.current = undefined;
                    if (Math.abs(delta) < 20) return;
                    ignoreClick.current = true;
                    if (available) collapse();
                    else if (detail) {
                      if (delta > 0) back();
                    } else moveTo(Math.max(0, Math.min(2, level - Math.sign(delta))));
                  }}
                  onKeyDown={(e) => {
                    if (!detail && ["ArrowUp", "ArrowDown"].includes(e.key)) {
                      e.preventDefault();
                      moveTo(Math.max(0, Math.min(2, level + (e.key === "ArrowUp" ? 1 : -1))));
                    }
                  }}
                  onClick={(e) => {
                    if (!e.detail || !ignoreClick.current) collapse();
                  }}
                >
                  <i />
                </button>
                <div className="yr-heading">
                  {detail || available ? (
                    <button onClick={collapse}>
                      <ChevronLeft size={16} />К играм
                    </button>
                  ) : (
                    <h2>
                      {mine
                        ? "Мои игры"
                        : level === 0
                          ? map
                            ? "Ближайшая игра"
                            : groups[0]?.rows[0]?.when.dayLabel || "Сегодня"
                          : filtered
                            ? "Игры по фильтру"
                            : "Игры рядом"}
                    </h2>
                  )}
                  <button onClick={() => setSheet("city")}>
                    <MapPin size={14} />
                    <span>{city}</span>
                    <ChevronDown size={14} />
                  </button>
                </div>
                {!available && !detail && (sliding || level !== 0) && (
                  <div className="yard-dates">
                    <DayTabs
                      day={day}
                      choose={chooseDay}
                      filters={filters}
                      set={setFilters}
                      open={() => setSheet("filters")}
                    />
                  </div>
                )}
              </div>
              <div className="yard-scroll" ref={scroll} onScroll={syncScroll} {...interactions(false)}>
                {notice && (!!events.length || !!stale || available) && (
                  <ErrorState retry={refresh}>{notice}</ErrorState>
                )}
                {!pending && !detail && (params.has("match") || params.has("pitch")) && (
                  <div className="games-warning">
                    Встреча недоступна в списке<button onClick={back}>Во двор</button>
                  </div>
                )}
                {available ? (
                  peopleList()
                ) : selected && beforeKickoff(selected.game) ? (
                  <YardMatch
                    key={selected.game.id}
                    initial={selected.game}
                    km={distance(origin, selected.game)}
                    uid={user?.id}
                    refresh={refresh}
                    open={() =>
                      navigate(path("/cabinet/games/" + selected.game.id), { state: { fromSchedule: true } })
                    }
                  />
                ) : selected ? (
                  <MatchPreview
                    key={selected.game.id}
                    game={selected.game}
                    uid={user?.id}
                    now={+now}
                    roster={() => setSheet("roster")}
                    refresh={refresh}
                    open={() =>
                      navigate(path("/cabinet/games/" + selected.game.id), { state: { fromSchedule: true } })
                    }
                  />
                ) : anchor ? (
                  <>
                    <h2>
                      {clock(time).dayLabel} · {clock(time).time}
                    </h2>
                    <div className="yard-times" aria-label="Время на поле">
                      {times.map((t) => {
                        const when = clock(t);
                        return (
                          <button key={t} aria-pressed={time === t} onClick={() => changeTime(t)}>
                            {when.dayLabel !== clock(time).dayLabel && when.dayLabel + " "}
                            {when.time}
                          </button>
                        );
                      })}
                    </div>
                    {active.map((e) => (
                      <div key={e.game.id}>
                        {card(e)}
                        <p className="yard-squad">
                          {squad(e.game, user?.id)
                            .map((p) => p.name)
                            .join(", ") || "Пока никто не записался"}
                        </p>
                      </div>
                    ))}
                    {loadMore}
                  </>
                ) : (
                  <>
                    {children}
                    {level === 0 && map && nearest ? card(nearest) : list()}
                    {loadMore}
                  </>
                )}
              </div>
            </>
          )}
        </section>
      </div>
      <ModalSheet
        open={!!cluster.length}
        title="Игры на карте"
        onClose={() => setCluster([])}
        className="fb-skin"
      >
        {matches
          .filter((e) => cluster.includes(e.game.id))
          .map((e) => (
            <div key={e.game.id}>{card(e)}</div>
          ))}
      </ModalSheet>
      <ModalSheet
        open={!!sheet && !available && !cityPrompt}
        title={titles[sheet]}
        onClose={close}
        className="games-sheet fb-skin"
      >
        {sheet === "filters" && (
          <YardFilters
            filters={filters}
            events={events}
            fields={() => setSheet("fields")}
            count={(f) =>
              groupDays(filterGames(source, f, +now), day, now, true).reduce((n, g) => n + g.rows.length, 0)
            }
            apply={(f) => {
              resetList();
              setFilters(f);
              close();
            }}
          />
        )}
        {sheet === "roster" &&
          display.map((e) => <MatchRoster key={e.game.id} game={e.game} uid={user?.id} />)}
        {sheet === "fields" && (
          <div className="games-cities">
            {Array.from(places.values()).map((e) => (
              <button key={e.pitch} onClick={() => show("pitch", e)}>
                <PitchIcon />
                <span>
                  {name(e)}
                  {e.game.location?.address && e.game.location.title && " · " + e.game.location.address}
                </span>
              </button>
            ))}
            {!places.size && <p>Пока нет встреч с указанным полем.</p>}
            {loadMore}
            <Link className="games-text" to={"/venues" + inCity}>
              Каталог площадок
              <ChevronRight size={16} />
            </Link>
          </div>
        )}
      </ModalSheet>
    </>
  );
}
