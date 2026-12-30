import { useEffect, useLayoutEffect, useRef, useState, type HTMLAttributes, type ReactNode } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { ArrowLeft, Bell, ChevronDown, ChevronRight, MapPin, Plus, UserRoundSearch, Users } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import type { usePublicGames } from "../../hooks/useGameData";
import type { FieldEntry } from "../../types/community";
import type { GameSummary } from "../../types/domain";
import { isTraining } from "../../utils/createGame";
import { FieldPark, Playground } from "../field/Playground";
import { callTime, group } from "../field/players";
import { Portrait } from "../field/Footballer";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { ModalSheet } from "../ui/ModalSheet";
import { MatchEventCard } from "./MatchEventCard";
import { MatchPreview, MatchRoster } from "./MatchPreview";
import { PitchIcon } from "./SceneLink";
import { formatHomeMatchWhen, getMatchVenue } from "./homeUtils";
import { schedule } from "./schedule";
import { pitchTimes, playingAt, squad, yardEvent, type YardEvent } from "./yardSchedule";
import { yardHold } from "./yardHold";
import "../../styles/games.css";
import "./yard.css";

interface Props {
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
  unread?: number;
  children: ReactNode;
}

const titles = {
  city: "Город", time: "Начало встречи", filter: "Фильтр по полю", fields: "Поля и залы",
  people: "Ищут игру", invite: "Позвать", roster: "Состав",
};
const name = (e: YardEvent) => getMatchVenue(e.game);
const clock = (t: number) => formatHomeMatchWhen(new Date(t).toISOString(), 0);
const perPage = 30;
const matchAt = (target: EventTarget | null) =>
  target instanceof Element ? target.closest<HTMLElement>("[data-yard-game]")?.dataset.yardGame : undefined;

export function Yard({ city, chooseCity, paused, feed, personal, pending, error, stale, refresh,
  searching, search, busy, limited, offset, page, people, unread, children }: Props) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [params, setParams] = useSearchParams();
  const [sheet, setSheet] = useState<keyof typeof titles>();
  const [after, setAfter] = useState("");
  const [filter, setFilter] = useState("");
  const [expanded, setExpanded] = useState(false);
  const scroll = useRef<HTMLDivElement>(null);
  const [highlight, setHighlight] = useState<string>();
  const [hold] = useState(() => yardHold(setHighlight));
  const fromField = useRef(false);
  const now = new Date();
  const events = schedule(feed.data ?? [], personal ?? [], [], {
    city, scope: "upcoming", day: "all", search: "", free: false,
  }, +now).map(g => yardEvent(g, now));
  const selected = events.find(e => e.game.id === params.get("match"));
  const anchor = events.find(e => e.pitch && e.game.id === params.get("pitch"));
  const places = new Map<string, YardEvent>();
  for (const event of events) if (event.pitch && !places.has(event.pitch)) places.set(event.pitch, event);
  const matches = events.filter(e => (!filter || e.pitch === filter) && (!after || e.when.time >= after));
  const onPitch = anchor ? events.filter(e => e.pitch === anchor.pitch) : [];
  const times = pitchTimes(onPitch);
  const requested = Number(params.get("at"));
  const time = times.includes(requested) ? requested : anchor?.start;
  const active = anchor ? playingAt(onPitch, time) : [];
  const detail = !!selected || !!anchor;
  const preview = selected || !highlight ? undefined : (anchor ? active : matches).find(e => e.game.id === highlight);
  const nearby = matches.filter(e => e.game.confirmed_count).slice(0, 2);
  const display = selected ? [selected] : anchor ? active :
    preview && !nearby.includes(preview) ? [preview] : nearby;
  const squads = display.map(e => squad(e.game, user?.id, e.when)).filter(s => s.length);
  const free = people.slice(0, perPage);
  if (!detail && !preview && !squads.length) {
    for (const player of free.slice(0, 2)) squads.push(group(player));
    if (!squads.length) squads.push(group());
  }
  function close() {
    if (sheet === "people" && offset) page(0);
    setSheet(undefined);
  }
  const login = (url: string) => "/login?next=" + encodeURIComponent(url);
  const path = (url: string) => user ? url : login(url);
  const inCity = "?city=" + encodeURIComponent(city);

  function show(key: "pitch" | "match", event: YardEvent) {
    close();
    const next = new URLSearchParams({ city, [key]: event.game.id });
    if (key === "pitch") next.set("at", String(event.start));
    setParams(next, { state: { fromYard: true, nested: detail } });
  }
  function back() {
    if (location.state?.fromYard) navigate(-1);
    else setParams({ city }, { replace: true });
  }
  useEffect(() => {
    if (sheet === "roster" && !detail) close();
  }, [detail, sheet]);
  useEffect(() => {
    scroll.current?.scrollTo(0, 0);
    setHighlight(undefined);
    return hold.cancel;
  }, [params, after, filter]);

  // Reveal a player's row without moving the list under a hovering pointer.
  useLayoutEffect(() => {
    if (!preview || !fromField.current) return;
    if (!anchor && !expanded && matches.indexOf(preview) >= 4) {
      setExpanded(true);
      return;
    }
    scroll.current?.querySelector('.games-row[aria-pressed="true"]')?.scrollIntoView({ block: "nearest" });
  }, [preview?.game.id, expanded]);

  function interactions(field: boolean): HTMLAttributes<HTMLDivElement> {
    if (selected || (field && !anchor && !nearby.length)) return {};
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
      onContextMenu(e) { if (matchAt(e.target)) e.preventDefault(); },
      onClickCapture(e) {
        if (e.detail && matchAt(e.target) && hold.consumeClick()) {
          e.preventDefault();
          e.stopPropagation();
        }
      },
    };
  }

  const loadMore = feed.hasMore && (
    <button className="games-text" disabled={feed.busy} onClick={feed.more}>{feed.moreLabel}</button>
  );
  function card(e: YardEvent) {
    return <div data-yard-game={e.game.id}>
      <MatchEventCard game={e.game} uid={user?.id} now={+now} when={e.when}
        selected={preview === e} onSelect={() => show("match", e)} />
    </div>;
  }
  function pick(id: string) {
    const event = events.find(e => e.game.id === id);
    if (selected) setSheet("roster");
    else if (event) show("match", event);
    else if (id) navigate("/?entry=" + encodeURIComponent(id));
    else if (!busy && !pending) search();
  }
  function changeTime(t: number) {
    const next = new URLSearchParams(params);
    next.set("at", String(t));
    setParams(next, { replace: true, state: location.state });
  }
  const listing = matches.slice(0, expanded ? matches.length : 4);
  const firstDay = listing[0]?.when.dayLabel;
  const multipleDays = matches.some(e => e.when.dayLabel !== firstDay);
  const pitch = selected?.pitch ? selected : anchor;
  const notice = error || stale;
  return (
    <>
      <button className="yard-title" onClick={detail ? back : () => setSheet("city")}>
        {detail ? <><ArrowLeft size={18} />{location.state?.nested ? "Назад" : "Двор"}</>
          : <><b>Двор</b><span>{city}</span><ChevronDown size={15} /></>}
      </button>
      <div className="yard-scene" {...interactions(true)}>
        <FieldPark>
          {!!squads.length && <Playground rows={[]} squads={squads} paused={paused || !!sheet}
            highlightedGame={preview?.game.id} select={pick} />}
        </FieldPark>
        {preview && !preview.game.confirmed_count && <span className="yard-no-players">Пока никто не записался</span>}
        <div className="yard-links">
          {selected ? null : anchor ? (
            <button onClick={() => setSheet("roster")}><Users size={17} />Состав · {display.reduce((n,e) => n + e.game.confirmed_count, 0)}</button>
          ) : user && !limited ? (
            <button onClick={() => { page(0); setSheet("people"); }}>
              <i />Ищут игру{!offset && free.length > 0 && (" · " + free.length + (people.length > perPage ? "+" : ""))}
            </button>
          ) : <Link to={user ? "/cabinet/games" : login("/" + inCity)}>{user ? "Мои игры" : "Войти"}</Link>}
          <button onClick={() => selected && pitch ? show("pitch", pitch) : setSheet("fields")}>
            <PitchIcon /><span>{pitch ? name(pitch) : "Поля"}</span><ChevronRight size={16} />
          </button>
        </div>
      </div>
      <section className="yard-board" aria-label={selected ? "Карточка игры" : anchor ? "Расписание поля" : "Встречи во дворе"}>
        {!detail && <div className="games-heading">
          <h2>{multipleDays ? "Встречи" : firstDay || "Встречи"} <small>{matches.length}{feed.hasMore && "+"}</small></h2>
          <button onClick={() => setSheet("time")} aria-pressed={!!after}>{after ? "С " + after : "Время"}<ChevronDown size={15} /></button>
          <button onClick={() => setSheet("filter")} aria-pressed={!!filter}>
            <span>{places.has(filter) ? name(places.get(filter)) : filter ? "Выбрано" : "Все поля"}</span><ChevronDown size={15} />
          </button>
        </div>}
        <div className="yard-scroll" ref={scroll} {...interactions(false)}>
          {notice && <ErrorState retry={refresh}>{notice}</ErrorState>}
          {pending && !events.length && <LoadingState>Загружаем двор…</LoadingState>}
          {!pending && !detail && (params.has("match") || params.has("pitch")) && (
            <div className="games-warning">Встреча недоступна в списке<button onClick={back}>Во двор</button></div>
          )}
          {selected ? (
            <MatchPreview key={selected.game.id} game={selected.game} uid={user?.id} now={+now}
              roster={() => setSheet("roster")} refresh={refresh}
              open={() => navigate(path("/cabinet/games/" + selected.game.id), { state: { fromSchedule: true } })} />
          ) : anchor ? (
            <>
              <h2>{clock(time).dayLabel} · {clock(time).time}</h2>
              <div className="yard-times" aria-label="Время на поле">
                {times.map(t => {
                  const when = clock(t);
                  return <button key={t} aria-pressed={time === t} onClick={() => changeTime(t)}>
                    {when.dayLabel !== clock(time).dayLabel && when.dayLabel + " "}{when.time}
                  </button>;
                })}
              </div>
              {active.map(e => <div key={e.game.id}>
                {card(e)}
                <p className="yard-squad">{squad(e.game, user?.id).map(p => p.name).join(", ") || "Пока никто не записался"}</p>
              </div>)}
              {loadMore}
            </>
          ) : (
            <>
              {children}
              {unread > 0 && <Link className="games-text" to="/cabinet/notifications"><Bell size={16} /> Уведомления · {unread}</Link>}
              {listing.map((e, i) => {
                const prev = listing[i - 1], next = listing[i + 1];
                const newDay = multipleDays && prev?.when.dayLabel !== e.when.dayLabel;
                const heading = e.pitch && (newDay || e.pitch !== prev?.pitch)
                  && (isTraining(e.game.kind) || next?.pitch === e.pitch && next.when.dayLabel === e.when.dayLabel);
                return <div key={e.game.id}>
                  {newDay && <h3>{e.when.dayLabel}</h3>}
                  {heading && <button className="yard-place" onClick={() => show("pitch", e)}>
                    <MapPin size={16} /><span>{name(e)}</span><ChevronRight size={16} />
                  </button>}
                  {card(e)}
                </div>;
              })}
              {!pending && !error && !matches.length && <p className="yard-empty">
                {after || filter ? "Нет подходящих встреч" : "Встреч пока нет. Позовите игроков!"}
              </p>}
              {matches.length > 4 && <button className="games-text" onClick={() => setExpanded(!expanded)}>
                {expanded ? "Свернуть" : "Показать ещё · " + (matches.length - 4)}<ChevronDown size={16} />
              </button>}
              {!!(filter || after) && <button className="games-text" onClick={() => { setFilter(""); setAfter(""); }}>Сбросить фильтры</button>}
              {matches.length === listing.length && loadMore}
              {nearby.length > 0 && <p className="yard-hint">Удержите игрока или встречу, чтобы увидеть состав</p>}
            </>
          )}
        </div>
        {!detail && <div className="games-buttons">
          <button className="games-action" disabled={busy || pending} onClick={search}>
            <UserRoundSearch size={18} />{searching ? "Мой поиск" : "Я свободен"}
          </button>
          <button className="games-secondary" onClick={() => setSheet("invite")}><Plus size={19} />Позвать</button>
        </div>}
      </section>
      <ModalSheet open={!!sheet} title={titles[sheet]} onClose={close} className="games-sheet">
        {sheet === "roster" && display.map(e => <MatchRoster key={e.game.id} game={e.game} uid={user?.id} />)}
        {sheet === "city" && <form className="yard-city" onSubmit={e => {
          e.preventDefault();
          const value = String(new FormData(e.currentTarget).get("city")).trim();
          if (value) { close(); chooseCity(value); }
        }}>
          <label className="games-search"><MapPin size={18} /><input required aria-label="Город" defaultValue={city} name="city" maxLength={64} /></label>
          <button className="games-action">Показать</button>
        </form>}
        {sheet === "time" && <div className="games-days">
          {["", ...Array.from(new Set(events.map(e => e.when.time))).sort()].map(t =>
            <button key={t} aria-pressed={after === t} onClick={() => { setAfter(t); close(); }}>{t ? "С " + t : "Весь день"}</button>)}
        </div>}
        {(sheet === "filter" || sheet === "fields") && <div className="games-cities">
          {sheet === "filter" && <button onClick={() => { setFilter(""); close(); }}>Все поля</button>}
          {Array.from(places.values()).map(e => <button key={e.pitch} onClick={() => {
            if (sheet === "fields") show("pitch", e);
            else { setFilter(e.pitch); close(); }
          }}>
            <PitchIcon /><span>{name(e)}{e.game.location?.address && e.game.location.title && " · " + e.game.location.address}</span>
          </button>)}
          {!places.size && <p>Пока нет встреч с указанным полем.</p>}
          {loadMore}
          <Link className="games-text" to={"/venues" + inCity}>Каталог площадок<ChevronRight size={16} /></Link>
        </div>}
        {sheet === "people" && <>
          {pending && <LoadingState />}
          {error && <ErrorState retry={refresh}>{error}</ErrorState>}
          {!pending && !error && !free.length && <p>Сейчас никто не ищет игру.</p>}
          {free.map((p,i) => <Link className="games-row" key={p.id} to={"/?entry=" + encodeURIComponent(p.id)}>
            <Portrait team={i % 6} index={0} /><span className="games-name">
              <b>{p.mine ? "Мой поиск" : p.name}</b><small>{callTime(p.start)} · {p.area}</small>
            </span><ChevronRight size={18} />
          </Link>)}
          {offset > 0 && <button className="games-text" onClick={() => page(offset - perPage)}>Назад</button>}
          {people.length > perPage && <button className="games-text" onClick={() => page(offset + perPage)}>Дальше</button>}
          <Link className="games-text" to={"/cabinet/community" + inCity + "&tab=players"}>Все игроки</Link>
        </>}
        {sheet === "invite" && <div className="yard-city">
          <Link className="games-action" to={path("/games/new" + inCity)}>Создать игру</Link>
          <Link className="games-secondary" to={path("/games/new" + inCity + "&kind=training")}>Создать тренировку</Link>
          <Link className="games-text" to={path("/cabinet/community" + inCity + "&tab=players")}>Пригласить игрока</Link>
        </div>}
      </ModalSheet>
    </>
  );
}
