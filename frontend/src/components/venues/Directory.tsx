import { Presence, PreviewSlot } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { ChevronDown, Map, MapPinned, MapPin, Search, SlidersHorizontal, Star } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useCityFilter, ALL_CITIES } from "../../hooks/useCityFilter";
import { useCompactBoard } from "../../hooks/useCompactBoard";
import { useGameData } from "../../hooks/useGameData";
import type { Catalog } from "../../types/venues";
import { useFavorites } from "../city/useFavorites";
import { BoardFrame } from "../home/BoardFrame";
import { ModalSheet } from "../ui/ModalSheet";
import { CityPicker } from "../ui/CityPicker";
import { VenueCard, VenueRow } from "./VenueCard";
import { cityLink, venueList, venueLink } from "./catalog";
import { VenueMap } from "./Map";
import { Editor } from "./Editor";
import { text, useVenueActions } from "./shared";
const cleared = { q: "", lights: "", players: "", rate: "" };
export function Directory() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { selectedCity, registerCities } = useCityFilter();
  const compact = useCompactBoard();
  const [params, setParams] = useSearchParams();
  const [mapFailed, setMapFailed] = useState(false);
  const [panel, setPanel] = useState<"city" | "map" | "filters" | "add">();
  const { favorites, star } = useFavorites();
  const feed = useGameData<Catalog>("/venues", 60000);
  const { run, error, busy, clearError } = useVenueActions("/venues", feed.refresh);
  const admin = feed.data?.admin;
  const city = params.get("city")?.trim() ?? (selectedCity === ALL_CITIES ? "" : selectedCity);
  const list = venueList(feed.data?.items ?? [], params, city, favorites);
  const selected = list.find((row) => row.item.id === params.get("pick")) ?? (!compact ? list[0] : undefined);
  const sid = selected?.fields.find(([id]) => id === params.get("space"))?.[0] ?? selected?.fields[0]?.[0];
  const tab = params.get("list") || "";
  const filtered = Object.keys(cleared).some((key) => params.get(key));
  const close = () => setPanel(undefined);
  useEffect(() => {
    if (feed.data) registerCities(feed.data.items.map((item) => item.venue.city));
  }, [feed.data, registerCities]);
  function change(values: Record<string, string>) {
    const next = new URLSearchParams(params);
    next.delete("pick");
    next.delete("space");
    for (const [key, value] of Object.entries(values)) {
      if (value || key === "city") next.set(key, value);
      else next.delete(key);
    }
    setParams(next, { replace: true });
    close();
  }
  const back = "/venues?" + params;
  const mapped = list.filter(
    ({ item, fields }) => item.venue.published && fields.some(([, s]) => s.published),
  );

  return (
    <BoardFrame
      className="venues-page"
      city={city}
      location={
        <button
          className="call-location"
          aria-label={"Выбрать город · " + (city || ALL_CITIES)}
          aria-haspopup="dialog"
          onClick={() => setPanel("city")}
        >
          <MapPin size={18} />
          <span>{city || ALL_CITIES}</span>
          <ChevronDown size={16} />
        </button>
      }
      shortcut={
        <Link className="games-history" to={cityLink(city)} title="Игровая карта" aria-label="Игровая карта">
          <Map size={20} />
        </Link>
      }
      action={
        admin
          ? {
              label: "Добавить объект",
              onClick: () => {
                clearError();
                setPanel("add");
              },
            }
          : undefined
      }
    >
      <section className="games-board" aria-label="Каталог площадок">
        <header className="games-heading">
          <h1>Площадки</h1>
          <button
            className="games-adjust"
            data-active={filtered}
            onClick={() => setPanel("filters")}
            aria-label="Поиск и фильтры"
            aria-haspopup="dialog"
          >
            <SlidersHorizontal size={20} />
          </button>
          <button
            onClick={() => {
              setMapFailed(false);
              setPanel("map");
            }}
            disabled={!mapped.length}
            aria-haspopup="dialog"
          >
            <MapPinned size={18} />
            Карта
          </button>
        </header>
        <nav className="games-tabs" aria-label="Разделы площадок">
          {Object.entries({ "": "Все", stars: "Избранное", mine: "Мои" }).map(([key, label]) => (
            <button
              key={key}
              aria-pressed={key === tab}
              onClick={() => {
                if (key === "mine" && !user)
                  navigate(
                    "/login?next=" +
                      encodeURIComponent("/venues?" + new URLSearchParams({ city, list: "mine" })),
                  );
                else change({ list: key });
              }}
            >
              {label}
            </button>
          ))}
        </nav>
        {filtered && (
          <div className="games-tags">
            <button onClick={() => change(cleared)}>Сбросить фильтры ×</button>
          </div>
        )}
        <div
          className="games-list"
          tabIndex={0}
          key={JSON.stringify([city, tab, ...Object.keys(cleared).map((key) => params.get(key))])}
        >
          {feed.loading ? (
            <LoadingState>Ищем площадки…</LoadingState>
          ) : feed.error ? (
            <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
          ) : !list.length ? (
            <div className="games-empty">
              {tab === "stars" ? <Star /> : <MapPin />}
              <b>
                {filtered || city
                  ? "Площадок не найдено"
                  : tab === "stars"
                    ? "Нет избранных площадок"
                    : tab === "mine"
                      ? "Пока нет броней"
                      : "Площадок пока нет"}
              </b>
              <p>
                {tab === "stars"
                  ? "Нажмите звезду на карте или в карточке площадки."
                  : tab === "mine"
                    ? "Здесь будут площадки с вашими бронями и объекты, которыми вы управляете."
                    : filtered || city
                      ? "Попробуйте другой город или измените условия поиска."
                      : "Здесь появятся опубликованные поля."}
              </p>
              {(filtered || city || tab) && (
                <button
                  className="games-secondary"
                  onClick={() => change({ ...cleared, list: "", city: "" })}
                >
                  Все площадки
                </button>
              )}
            </div>
          ) : (
            list.map((row) => (
              <VenueRow
                key={row.item.id}
                listing={row}
                showCity={!city}
                selected={row === selected}
                starred={favorites.includes(row.item.id)}
                onPick={() => change({ pick: row.item.id })}
              />
            ))
          )}
        </div>
      </section>
      <PreviewSlot>{selected && (!compact || !panel) && (
        <VenueCard
          key={selected.item.id}
          {...selected}
          sid={sid}
          onSpace={(space) => change({ pick: selected.item.id, space })}
          compact={compact}
          close={() => change({})}
          back={back}
          starred={favorites.includes(selected.item.id)}
          star={() => star(selected.item.id)}
        />
      )}</PreviewSlot>
      <Presence>{panel === "city" && (
        <ModalSheet open className="games-sheet" title="Город" onClose={close}>
          <CityPicker city={city} suggested={[user?.city]} onPick={(city) => change({ city })} />
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "filters" && (
        <ModalSheet open className="games-sheet" title="Поиск и фильтры" onClose={close}>
          <form
            className="vn-filters"
            onSubmit={(e) => {
              e.preventDefault();
              const f = new FormData(e.currentTarget);
              change({
                q: text(f, "q"),
                lights: f.has("lights") ? "1" : "",
                players: text(f, "players"),
                rate: text(f, "rate"),
              });
            }}
          >
            <label className="games-search">
              <Search size={18} />
              <input
                type="search"
                name="q"
                aria-label="Название, адрес или покрытие"
                placeholder="Название, адрес, покрытие"
                defaultValue={params.get("q") || ""}
              />
            </label>
            <label>
              Игроков на поле
              <span className="games-search">
                <input
                  type="number"
                  name="players"
                  min="1"
                  placeholder="Любое количество"
                  defaultValue={params.get("players") || ""}
                />
              </span>
            </label>
            <label>
              Базовая цена за час, до
              <span className="games-search">
                <input
                  type="number"
                  name="rate"
                  min="0"
                  step="0.01"
                  placeholder="Без ограничений"
                  defaultValue={params.get("rate") || ""}
                />
                ₴
              </span>
            </label>
            <label className="games-switch">
              С освещением
              <input type="checkbox" name="lights" defaultChecked={params.get("lights") === "1"} />
            </label>
            <div className="games-buttons">
              <button className="games-secondary" type="button" onClick={() => change(cleared)}>
                Сбросить
              </button>
              <button className="games-action">Показать</button>
            </div>
          </form>
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "map" && (
        <ModalSheet open className="games-sheet" title="Площадки на карте" onClose={close}>
          <div className="fb cm vn board-form">
            {mapFailed && <p role="status">Карта недоступна. Выберите объект в списке под картой.</p>}
            <VenueMap
              onUnavailable={() => setMapFailed(true)}
              key={mapped.map((row) => row.item.id).join("-")}
              items={mapped.map((row) => row.item)}
              renderSelection={(item) => (
                <button className="fb-action" onClick={() => change({ pick: item.id })}>
                  {item.venue.name} · {item.venue.address} →
                </button>
              )}
            />
            {!mapped.length && <p>Нет подходящих площадок.</p>}
          </div>
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "add" && admin && (
        <ModalSheet open className="games-sheet" title="Добавить объект" onClose={() => !busy && close()}>
          <div className="fb cm vn board-form">
            <fieldset disabled={busy}>
              <Editor run={run} done={(id) => navigate(venueLink(id) + "?tab=settings")} />
              {error && <p role="alert">{error}</p>}
            </fieldset>
          </div>
        </ModalSheet>
      )}</Presence>
    </BoardFrame>
  );
}
