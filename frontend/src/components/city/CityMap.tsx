import { Presence } from "../ui/Presence";
import { LoadingState } from "../ui/Feedback";
import { venueList, venueView } from "../venues/catalog";
import { useFavorites } from "./useFavorites";
import { useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ChevronDown,
  ChevronRight,
  List,
  MapPin,
  UserRound,
  Search,
  Star,
} from "lucide-react";
import { apiRequest } from "../../api/client";
import { useAuth } from "../../hooks/useAuth";
import { useGameData, usePublicGames } from "../../hooks/useGameData";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import type { Catalog } from "../../types/venues";
import type { FieldEntry } from "../../types/community";
import { defaultFieldCity, callTime } from "../field/players";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { ModalSheet } from "../ui/ModalSheet";
import { demoCity } from "./demo";
import { cityData, filterMap, normalize, type City, type EventInfo, type Layer, type Spot } from "./map";
import { MapSurface } from "./MapSurface";
import { SpotView } from "./SpotView";
import "../../styles/overhead.css";
import "./city.css";

const layers: Record<Layer, string> = { all: "Все", games: "Игры", players: "Игроки", fields: "Площадки" };

export default function CityMap() {
  const [params] = useSearchParams();
  const { user } = useAuth();
  const { selectedCity, availableCities } = useCityFilter();
  const allCities = params.get("layer") === "fields" && params.get("city") === "";
  const city = allCities ? ALL_CITIES :
    params.get("city")?.trim() || (selectedCity === ALL_CITIES ? defaultFieldCity : selectedCity);
  const venues = useGameData<Catalog>("/venues?player=1", 60000);
  const games = usePublicGames(!allCities);
  const [pages, setPages] = useState({ city, count: 1 });
  const count = pages.city === city ? pages.count : 1;
  const path = "/community/field?" + new URLSearchParams({ city });
  const load = useCallback(
    async (signal: AbortSignal) => {
      const result = new Map<string, FieldEntry>();
      let more = false;
      for (let page = 0; page < count; page++) {
        const items = await apiRequest<FieldEntry[]>(path + "&offset=" + page * 30, {
          signal,
          cache: "no-store",
        });
        items.slice(0, 30).forEach((c) => result.set(c.id, c));
        more = items.length > 30;
        if (!more) break;
      }
      return { items: Array.from(result.values()), more };
    },
    [path, count],
  );
  const calls = useGameData(user && !allCities ? path : null, 15000, load);
  const data = useMemo(
    () => allCities ? {
      spots: (venues.data?.items ?? []).flatMap(item => cityData(item.venue.city, [item], [], [], Date.now(), user?.id).spots),
      unplaced: [],
    } : cityData(
      city, venues.data?.items ?? [], games.data ?? [], calls.data?.items ?? [], Date.now(), user?.id,
    ),
    [city, venues.data, games.data, calls.data, user?.id, allCities],
  );
  const choices = [
    city,
    ...availableCities,
    ...(venues.data?.items ?? []).map((v) => v.venue.city),
    ...(games.data ?? []).map((g) => g.city),
  ];
  const cities = Array.from(
    new Map(choices.filter(Boolean).map((s) => [normalize(s), s.trim()])).values(),
  );
  const loading = venues.loading || games.loading || calls.loading;
  const error = venues.error || games.error || calls.error || games.stale || venues.stale || calls.stale;
  return (
    <CityScene
      key={city + ":" + user?.id}
      city={city}
      data={data}
      refreshGames={games.refresh}
      gamesStale={games.stale}
      cities={cities}
      loading={loading}
      error={error}
      retry={() => {
        void venues.refresh();
        void games.refresh();
        void calls.refresh();
      }}
      more={
        <>
          {calls.data?.more && (
            <button onClick={() => setPages({ city, count: count + 1 })}>Ещё с поля</button>
          )}
          {games.hasMore && (
            <button disabled={games.busy} onClick={games.more}>
              {games.moreLabel}
            </button>
          )}
        </>
      }
      hasMore={!!(calls.data?.more || games.hasMore)}
    />
  );
}

export function DemoMap({ rows, close }: { rows: FieldEntry[]; close: (call?: string) => void }) {
  const [joined, setJoined] = useState<string[]>([]);
  const [now] = useState(Date.now);
  return (
    <CityScene
      city={defaultFieldCity}
      cities={[defaultFieldCity]}
      data={demoCity(rows, joined, now)}
      demo={{
        close,
        toggle: (id) =>
          setJoined((ids) => (ids.includes(id) ? ids.filter((k) => k !== id) : [...ids, id])),
      }}
    />
  );
}

export type Demo = { close: (id?: string) => void; toggle: (id: string) => void };
type SceneProps = {
  refreshGames?: () => Promise<void>;
  gamesStale?: string;
  city: string;
  cities: string[];
  data: City;
  loading?: boolean;
  error?: string;
  retry?: () => void;
  more?: React.ReactNode;
  hasMore?: boolean;
  demo?: Demo;
};

function CityScene({ city, cities, data, loading, error, retry, more, hasMore, demo, refreshGames, gamesStale }: SceneProps) {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const depth = state?.cityDepth ?? 0;
  const mapSteps = state?.mapSteps ?? 0;
  const { user } = useAuth();
  const [panel, setPanel] = useState<"cities" | "search" | "list" | "cluster">();
  const [members, setMembers] = useState<string[]>([]);
  const [query, setQuery] = useState("");
  const requestedLayer = params.get("layer");
  const layer = requestedLayer === "calls" ? "players"
    : (Object.keys(layers) as Layer[]).find((k) => requestedLayer === k) || "all";
  const selection = params.get("pin");
  const requested = params.get("space");
  const selected = data.spots.find(
    (s) => s.id === selection && (!requested || Object.keys(s.venue?.spaces ?? {}).includes(requested)),
  );
  const { favorites, star } = useFavorites(!!demo);
  const shown = filterMap(data, layer);
  if (!demo && layer === "fields") {
    const items = shown.spots.flatMap(spot => spot.venue ? [spot.venue] : []);
    const matches = new Set(venueList(items, params, "", favorites).map(row => row.item.id));
    shown.spots = shown.spots.filter(spot => matches.has(spot.id));
  }
  const directory = venueView(params, city === ALL_CITIES ? "" : city, false);
  function change(values: Record<string, string>, replace = false) {
    const next = new URLSearchParams(params);
    next.delete("field");
    for (const [key, value] of Object.entries(values)) value ? next.set(key, value) : next.delete(key);
    // Only pop history entries created by this map. Shared links can start at any level.
    const cityDepth = replace ? depth : values.pin ? 1 : 0;
    const nextSteps = mapSteps && !replace && values.city ? mapSteps + 1 : mapSteps;
    setParams(next, { replace, state: { cityDepth, mapSteps: nextSteps } });
  }
  function browse(which: typeof panel) {
    setQuery("");
    setPanel(which);
  }
  function select(spot: Spot) {
    browse(undefined);
    change({ pin: spot.id, event: spot.activities[0]?.id || "", space: "" });
  }
  function goTo(a: EventInfo) {
    if (demo) {
      demo.close(a.id);
      return;
    }
    navigate(a.kind === "player" ? "/?entry=" + encodeURIComponent(a.id) : "/cabinet/games/" + a.id);
  }
  function back() {
    if (selection && depth) navigate(-depth);
    else if (selection) change({ pin: "", event: "", space: "" }, true);
    else if (mapSteps > 0 && window.history.state?.idx >= mapSteps) navigate(-mapSteps);
    else if (demo) demo.close();
    else navigate("/?" + new URLSearchParams({ city }), { replace: true });
  }
  useEffect(() => {
    function key(e: KeyboardEvent) {
      if (e.key !== "Escape" || document.querySelector("dialog[open]")) return;
      back();
    }
    window.addEventListener("keydown", key);
    return () => window.removeEventListener("keydown", key);
  }, [params, city, depth, mapSteps]);
  const search = normalize(query);
  const browsable = (
    panel === "cluster"
      ? shown.spots.filter((s) => members.includes(s.id))
      : panel === "search"
        ? data.spots
        : shown.spots
  )
    .filter((s) =>
      normalize(
        [
          s.name,
          s.address,
          ...Object.values(s.venue?.spaces ?? {}).flatMap((f) => [f.name, f.surface]),
          ...s.activities.map((a) => a.title),
        ].join(" "),
      ).includes(search),
    )
    .sort((a, b) => Number(favorites.includes(b.id)) - Number(favorites.includes(a.id)));
  const unplaced = (panel === "search" ? data : shown).unplaced.filter((a) =>
    normalize(a.title).includes(search),
  );
  const empty = !shown.spots.length;
  const login = "/login?next=" + encodeURIComponent("/venues?" + params);
  return (
    <main className="overhead city-map" aria-label="Игровая карта города">
      <div
        className="city-overview"
        aria-hidden={!!selected}
        ref={(el) => {
          el?.toggleAttribute("inert", !!selected);
        }}
      >
        <MapSurface
          spots={data.spots}
          visible={shown.spots}
          demo={!!demo}
          favorites={favorites}
          pick={(s) => select(s)}
          active={selected?.id}
          browse={() => browse("list")}
          cluster={(group) => {
            setMembers(group.map((s) => s.id));
            browse("cluster");
          }}
        />
        <div className="city-top">
          <button className="city-circle" onClick={back} aria-label={mapSteps ? "Назад" : "На главное поле"}>
            <ArrowLeft />
          </button>
          <button
            className="city-location"
            aria-label={"Выбрать город · " + city}
            onClick={() => browse("cities")}
          >
            <MapPin />
            <span>{city}</span>
            <ChevronDown />
          </button>
          <button className="city-circle" onClick={() => browse("search")} aria-label="Искать на карте">
            <Search />
          </button>
          <GameTopNavigation
            compact
            user={user}
            city={city}
          />
        </div>
        {demo && <span className="city-demo">Демо</span>}
        {(empty || (selection && !selected)) && (
          <section role={loading ? undefined : "status"} className="city-notice">
            {loading ? (
              <LoadingState>Открываем карту…</LoadingState>
            ) : (
              <>
                <b>
                  {selection
                    ? "Площадка недоступна"
                    : layer === "players" && !user && !demo
                      ? "Войдите, чтобы увидеть игроков"
                      : shown.unplaced.length
                        ? "Пока без точных координат"
                        : error
                          ? "Часть данных недоступна"
                          : "Здесь пока нет " +
                            { all: "мест на карте", games: "игр", fields: "площадок", players: "свободных игроков" }[
                              layer
                            ]}
                </b>
                {selection ? (
                  <button onClick={back}>К карте</button>
                ) : layer === "players" && !user && !demo ? (
                  <Link to={login}>Войти</Link>
                ) : shown.unplaced.length || hasMore ? (
                  <button onClick={() => browse("list")}>Открыть список</button>
                ) : demo ? (
                  <button onClick={() => change({ layer: "" }, true)}>Показать всё</button>
                ) : (
                  <>
                    <button onClick={() => browse("cities")}>Выбрать другой город</button>
                    <Link to="/?mode=demo&map=1">Посмотреть демо</Link>
                  </>
                )}
                {error && <button onClick={retry}>Повторить загрузку</button>}
              </>
            )}
          </section>
        )}
        {!empty && (!!shown.unplaced.length || hasMore || error) && (
          <button className="city-loose" onClick={() => browse("list")}>
            {error
              ? "Не всё загрузилось"
              : shown.unplaced.length
                ? "Без точки · " + shown.unplaced.length
                : "Ещё в списке"}
            <ChevronRight />
          </button>
        )}
        <div className="city-dock">
          <nav aria-label="Что показать на карте">
            {(Object.keys(layers) as Layer[]).map((k) => (
              <button
                key={k}
                aria-pressed={layer === k}
                onClick={() =>
                  change({ layer: k === "all" ? "" : k, pin: "", event: "", space: "" }, true)
                }
              >
                {layers[k]}
              </button>
            ))}
          </nav>
          <button className="city-circle" onClick={() => !demo && layer === "fields" ? navigate(directory) : browse("list")}
            aria-label={layer === "fields" && !demo ? "Список площадок" : "Открыть список"}>
            <List />
          </button>
        </div>
      </div>
      <Presence>{selected && (
        <SpotView
          key={selected.id}
          spot={selected}
          loading={loading}
          demo={demo}
          city={selected.venue?.venue.city || city}
          change={change}
          refreshGames={refreshGames}
          gamesStale={gamesStale}
          star={() => star(selected.id)}
          favorite={favorites.includes(selected.id)}
          back={back}
          goTo={goTo}
        />
      )}</Presence>
      <Presence>{panel && (
        <ModalSheet
          open
          onClose={() => browse(undefined)}
          className="city-sheet"
          title={
            panel === "cities"
              ? "Выберите город"
              : panel === "cluster"
                ? "Площадки рядом"
                : panel === "search"
                  ? "Поиск по карте"
                  : city
          }
        >
          {panel !== "cluster" && (
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              aria-label="Поиск"
              placeholder={panel === "cities" ? "Город" : "Площадка, адрес, игра или игрок"}
            />
          )}
          {panel === "cities" ? (
            <>
              {!demo &&
                search &&
                !cities.some((c) => normalize(c) === search) &&
                query.trim().length <= 64 && (
                  <button
                    onClick={() => {
                      browse(undefined);
                      change({ city: query.trim() });
                    }}
                  >
                    {query.trim()}
                    <ChevronRight />
                  </button>
                )}
              {cities
                .filter((c) => normalize(c).includes(search))
                .map((c) => (
                  <button
                    key={c}
                    onClick={() => {
                      browse(undefined);
                      if (!demo) change({ city: c });
                    }}
                  >
                    <MapPin />
                    {c}
                    <ChevronRight />
                  </button>
                ))}
              {demo && (
                <Link to={"/venues?map=1&city=" + encodeURIComponent(city)}>К реальным площадкам</Link>
              )}
            </>
          ) : (
            <>
              {browsable.map((s) => (
                <button key={s.id} onClick={() => select(s)}>
                  {favorites.includes(s.id) ? (
                    <Star className="city-gold" fill="currentColor" />
                  ) : (
                    <MapPin />
                  )}
                  <span>
                    {s.name}
                    <small>{s.address}</small>
                    {s.activities.map((a) => (
                      <small key={a.id}>
                        {a.recruiting && "Нужны игроки · "}{a.live ? "LIVE" : callTime(a.start)} · {a.title}
                      </small>
                    ))}
                  </span>
                  <ChevronRight />
                </button>
              ))}
              {panel !== "cluster" && (
                <>
                  {!!unplaced.length && <h3>Без точки на карте</h3>}
                  {unplaced.map((a) => (
                    <button key={a.id} onClick={() => goTo(a)}>
                      {a.kind === "player" ? <UserRound /> : <MapPin />}
                      <span>
                        {a.title}
                        <small>{a.recruiting && "Нужны игроки · "}{callTime(a.start)}</small>
                      </span>
                      <ChevronRight />
                    </button>
                  ))}
                  {!unplaced.length && !browsable.length && <p>Ничего не найдено</p>}
                  {error && <button onClick={retry}>{error} · Повторить</button>}
                  {more}
                  {!demo && (
                    <Link to={directory}>
                      Каталог и бронирование
                      <ChevronRight />
                    </Link>
                  )}
                  {!demo && !user && <Link to={login}>Войти для просмотра игроков</Link>}
                </>
              )}
            </>
          )}
        </ModalSheet>
      )}</Presence>
    </main>
  );
}
