import { Disclosure } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useState } from "react";
import { CalendarDays, ChevronRight, Map, MapPin, Search } from "lucide-react";
import type { Catalog, Detail, Summary } from "../../types/venues";
import { useGameData } from "../../hooks/useGameData";
import { ModalSheet } from "../ui/ModalSheet";
import { VenueMap } from "../venues/Map";
import { catalogField, gameRental, type Rental, type FieldChoice } from "./draft";
import "../venues/venues.css";

export type PickerMode = "catalog" | "bookings";
type Props = {
  mode: PickerMode | "home";
  city: string;
  fixedCity: boolean;
  close: () => void;
  choose: (field: FieldChoice, rental?: Rental) => void;
};

function Rentals({ id, choose }: { id: string; choose: Props["choose"] }) {
  const detail = useGameData<Detail>("/venues/" + id + "?player=1");
  if (!detail.data) return detail.error ? <ErrorState retry={detail.refresh}>{detail.error}</ErrorState> : <LoadingState>Загружаем брони…</LoadingState>;
  const slots = detail.data.bookings.flatMap((b) => gameRental(detail.data, b) ?? []);
  return slots.length ? (
    slots.map((r, i) => (
      <button key={i} onClick={() => choose(r, r)}>
        <CalendarDays />
        <span>
          {r.location.title}
          <small>
            {new Date(r.time).toLocaleString("ru-RU", {
              day: "numeric",
              month: "long",
              hour: "2-digit",
              minute: "2-digit",
            })}{" "}
            · {r.duration} мин · ≈ {r.rate} ₴/ч
          </small>
        </span>
        <ChevronRight />
      </button>
    ))
  ) : (
    <p>Здесь нет подходящих броней.</p>
  );
}

export function FieldPicker({ mode, city, fixedCity, choose, close }: Props) {
  const feed = useGameData<Catalog>("/venues?player=1", 60000);
  const [query, setQuery] = useState("");
  const [view, setView] = useState<"map" | "list" | "unavailable">("list");
  const mapped = view === "map";
  const [detail, setDetail] = useState("");
  const bookings = mode === "bookings";
  const home = mode === "home";
  const match = query.toLowerCase().trim();
  const items = (feed.data?.items ?? [])
    .filter((item) => {
      const v = item.venue;
      if (home && (!v.published || !Object.values(item.spaces).some((s) => s.published))) return false;
      if (fixedCity && city && v.city.trim().toLowerCase() !== city.trim().toLowerCase()) return false;
      if (bookings ? !item.personal : !Object.keys(item.spaces).length) return false;
      return [
        v.city,
        v.name,
        v.address,
        ...Object.values(item.spaces)
          .filter((s) => !home || s.published)
          .map((s) => s.name),
      ]
        .join(" ")
        .toLowerCase()
        .includes(match);
    })
    .sort((a, b) => Number(b.venue.city === city) - Number(a.venue.city === city));
  const fields = (item: Summary) =>
    Object.entries(item.spaces)
      .filter(([, space]) => !home || space.published)
      .map(([id, space]) => {
        const f = catalogField(item, space);
        return (
          <button key={item.id + id} onClick={() => choose(f)}>
            <MapPin />
            <span>
              {f.location.title}
              <small>
                {f.city} · {f.location.address}
              </small>
              <small>
                {[space.surface, space.lights && "Свет", f.rate + " ₴/ч"].filter(Boolean).join(" · ")}
              </small>
            </span>
            <ChevronRight />
          </button>
        );
      });
  return (
    <ModalSheet
      open
      title={bookings ? "Мои брони" : "Поиск поля"}
      onClose={close}
      className={home ? "games-sheet pf-sheet ac-picker board-form" : "cg-picker"}
    >
      <div className={home ? "ac-list" : "lv cg-options"}>
        <div className="prep-row">
          <input
            aria-label="Поиск поля"
            type="search"
            placeholder={home ? "Город или поле" : "Город, поле или адрес"}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
          />
          {!bookings && !!items.length && (
            <button aria-pressed={mapped} onClick={() => setView(mapped ? "list" : "map")}>
              {mapped ? <Search /> : <Map />}
              {mapped ? "Список" : "Карта"}
            </button>
          )}
        </div>
        {view === "unavailable" && <p role="status">Карта не загрузилась. Выберите поле из списка.</p>}
        <p>
          {bookings
            ? "Выберите объект и свою подтверждённую бронь без связанной игры. Время указано по часам устройства."
            : "Указана базовая ставка. Выбор площадки не создаёт бронь."}
        </p>
        {feed.loading ? (
          <LoadingState>Загружаем площадки…</LoadingState>
        ) : feed.error ? (
          <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
        ) : !items.length ? (
          <p>
            {bookings
              ? "Подходящих объектов с бронями нет."
              : "Полей не найдено. Можно указать название вручную."}
          </p>
        ) : bookings ? (
          items.map((item) => (
            <div key={item.id} className="cg-options">
              <button
                aria-expanded={detail === item.id}
                onClick={() => setDetail(detail === item.id ? "" : item.id)}
              >
                <CalendarDays />
                <span>
                  {item.venue.name}
                  <small>
                    {item.venue.city} · {item.venue.address}
                  </small>
                </span>
                <ChevronRight />
              </button>
              <Disclosure open={detail === item.id}><Rentals id={item.id} choose={choose} /></Disclosure>
            </div>
          ))
        ) : mapped ? (
          <VenueMap
            key={items.map((i) => i.id).join("-")}
            items={items}
            renderSelection={fields}
            onUnavailable={() => setView("unavailable")}
          />
        ) : (
          items.map(fields)
        )}
        {!home && <button onClick={close}>Вернуться к игре</button>}
      </div>
    </ModalSheet>
  );
}
