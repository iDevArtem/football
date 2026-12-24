import { useState } from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import { MapPin, Map, CalendarDays, ChevronLeft } from "lucide-react";
import { useGameData } from "../hooks/useGameData";
import { useAuth } from "../hooks/useAuth";
import { useVenueActions, money, Photos, schedule } from "../components/venues/shared";
import { Management, Editor, Clients } from "../components/venues/Editor";
import { Calendar } from "../components/venues/Calendar";
import { Desk } from "../components/venues/Desk";
import { VenueMap } from "../components/venues/Map";
import type { Catalog, Detail, Booking } from "../types/venues";

function Directory() {
  const navigate = useNavigate();
  const feed = useGameData<Catalog>("/venues", 60000);
  const { run, error, busy } = useVenueActions("/venues", feed.refresh);
  const [q, setQ] = useState("");
  const [mine, setMine] = useState(false);
  const [mapped, setMapped] = useState(false);
  const [adding, setAdding] = useState(false);
  const { user } = useAuth();
  if (!feed.data) return <p>{feed.error || "Загружаем объекты…"}</p>;
  const { items, admin } = feed.data;
  const list = items.filter(({ venue: v, spaces, personal, manage }) => {
    const fields = Object.values(spaces);
    return (
      (!mine || personal || manage) &&
      [v.name, v.city, v.address, v.amenities, ...fields.flatMap((s) => [s.surface, s.name, s.amenities])]
        .join(" ")
        .toLowerCase()
        .includes(q.toLowerCase().trim())
    );
  });
  return (
    <>
      <div className="cm-row">
        <h1>Футбольные площадки</h1>
        {admin && (
          <button className="btn primary" onClick={() => setAdding(!adding)}>
            {adding ? "Закрыть" : "+ Объект"}
          </button>
        )}
      </div>
      {adding && admin ? (
        <fieldset className="fb-panel" disabled={busy}>
          <Editor run={run} done={(id) => navigate("/venues/" + id)} />
          {error && <p role="alert">{error}</p>}
        </fieldset>
      ) : (
        <>
          <section className="fb-panel">
            <input
              type="search"
              aria-label="Город, поле или адрес"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder="Город, поле или адрес"
            />
            <div className="cm-row">
              <button className="btn secondary" aria-pressed={mapped} onClick={() => setMapped(!mapped)}>
                <Map size={17} /> Карта
              </button>
              {user && (
                <button className="btn secondary" aria-pressed={mine} onClick={() => setMine(!mine)}>
                  Мои объекты и брони
                </button>
              )}
            </div>
          </section>
          {mapped && <VenueMap key={list.map((i) => i.id).join("-")} items={list} />}
          {!list.length && (
            <p>
              {items.length
                ? "Совпадений нет. Измените фильтры."
                : "Здесь появятся футбольные площадки после публикации."}
            </p>
          )}
          {list.map(({ id, venue: v, spaces, rating, votes, personal, manage }) => {
            const fields = Object.values(spaces);
            return (
              <article className="fb-panel" key={id}>
                <Photos items={v.photos.slice(0, 1)} />
                <div className="cm-row">
                  <h2>{v.name}</h2>
                  {rating && (
                    <span className="cm-badge">
                      ★ {rating} · {votes}
                    </span>
                  )}
                </div>
                <small>
                  <MapPin size={16} />
                  {v.city} · {v.address}
                </small>
                {fields.length > 0 && (
                  <>
                    <p>{fields.map((s) => s.name).join(" · ")}</p>
                    <b>От {money(Math.min(...fields.map((s) => s.rate)))}/ч по базовому тарифу</b>
                  </>
                )}
                {manage && <small>Управление {v.published ? "" : "· скрыт из каталога"}</small>}
                {personal > 0 && <small>Ваших записей · {personal}</small>}
                <Link to={"/venues/" + id} className="fb-action">
                  <CalendarDays size={18} />
                  Открыть расписание
                </Link>
              </article>
            );
          })}
        </>
      )}
    </>
  );
}

function Facility({ id }: { id: string }) {
  const path = "/venues/" + id;
  const feed = useGameData<Detail>(path, 30000);
  const { error, busy, run } = useVenueActions(path, feed.refresh);
  const { user } = useAuth();
  const [params] = useSearchParams();
  const [tab, setTab] = useState(user && params.get("tab") === "bookings" ? "bookings" : "calendar");
  const [move, setMove] = useState<Booking>();
  const data = feed.data;
  if (!data) return <p role="status">{feed.error || "Открываем объект…"}</p>;
  function go(value: string) {
    setTab(value);
    setMove(undefined);
    window.scrollTo({ top: 0 });
  }
  const v = data.venue;
  return (
    <>
      <Link to="/venues" className="fb-back">
        <ChevronLeft size={18} />
        Все объекты
      </Link>
      <div className="cm-row">
        <h1>{v.name}</h1>
        {data.rating && (
          <span className="cm-badge">
            ★ {data.rating} · {data.votes}
          </span>
        )}
      </div>
      <small>
        <MapPin size={16} />
        {v.city} · {v.address}
      </small>
      <details className="fb-panel">
        <summary>Об объекте, контакты и отзывы</summary>
        <Photos items={v.photos} />
        <p>{v.description}</p>
        <p>{v.amenities}</p>
        {v.hours.map((h, i) => (
          <p key={i}>{schedule(h)}</p>
        ))}
        {!!v.holidays.length && <p>Выходные · {v.holidays.join(", ")}</p>}
        <b>{v.contact}</b>
        <p>{v.rules}</p>
        <a
          href={
            "https://www.openstreetmap.org/?mlat=" +
            v.lat +
            "&mlon=" +
            v.lng +
            "#map=17/" +
            v.lat +
            "/" +
            v.lng
          }
          target="_blank"
          rel="noreferrer"
        >
          На карте ↗
        </a>
        {!data.reviews.length && <small>Отзывов пока нет.</small>}
        {data.reviews.map((r, i) => (
          <p key={i}>
            {data.spaces[r.space]?.name} · {r.stars} ★ · {r.text}
          </p>
        ))}
      </details>
      {user && (
        <nav className="cm-row" aria-label="Разделы объекта">
          {Object.entries({
            calendar: "Расписание",
            bookings: data.manage ? "Журнал" : "Мои брони",
            ...(data.manage ? { clients: "Клиенты", settings: "Управление" } : {}),
          }).map(([k, label]) => (
            <button
              key={k}
              disabled={busy}
              className="btn secondary"
              aria-pressed={tab === k}
              onClick={() => go(k)}
            >
              {label}
            </button>
          ))}
        </nav>
      )}
      {error && (
        <p className="vn-warning" role="alert">
          {error}
        </p>
      )}
      <fieldset className="cm-body" disabled={busy}>
        {tab === "calendar" && (
          <Calendar
            key={move?.id ?? "calendar"}
            move={move}
            data={data}
            run={run}
            done={() => go("bookings")}
          />
        )}
        {tab === "bookings" && user && (
          <Desk
            data={data}
            run={run}
            move={(b) => {
              go("calendar");
              setMove(b);
            }}
          />
        )}
        {tab === "clients" && data.manage && <Clients data={data} run={run} />}
        {tab === "settings" && data.manage && <Management data={data} run={run} />}
        {user && (
          <label className="fb-check">
            <input
              type="checkbox"
              checked={data.alerts}
              onChange={(e) => void run("/alerts", { enabled: e.target.checked })}
            />
            Изменения броней в Telegram после /start
          </label>
        )}
      </fieldset>
    </>
  );
}

export default function VenuesPage() {
  const { id } = useParams();
  const { user } = useAuth();
  return (
    <section className="fb cm cm-page vn" key={user?.id ?? "guest"}>
      <Link to="/games">К афише игр</Link>
      {id ? <Facility id={id} key={id} /> : <Directory />}
    </section>
  );
}
