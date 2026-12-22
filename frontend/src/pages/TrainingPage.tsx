import { useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useVenueActions as useKeyedActions } from "../components/venues/shared";
import { LessonCard, NewLesson, Tickets } from "../components/training/Lessons";
import { Listing, Moderation, OrderCard, Studio } from "../components/training/Services";
import { categories } from "../components/training/shared";
import type { Dashboard, Offer } from "../types/training";
import type { Call } from "../types/community";
import "../components/training/training.css";

const tabs = {
  lessons: "Тренировки",
  services: "Услуги",
  mine: "Мои дела",
  new: "+ Тренировка",
  studio: "Я исполнитель",
  admin: "Проверки",
};
function Directory({ offers, request }: { offers: Offer[]; request?: (x: Offer, t: number) => void }) {
  const [params, setParams] = useSearchParams();
  const [q, set] = useState("");
  const category = params.get("category") || "";
  const rows = offers.filter(
    (x) =>
      x.active &&
      x.valid &&
      (!category || (category === "coaches"
        ? x.category === "coach" || x.category === "keeper_coach"
        : category === x.category)) &&
      [x.title, x.city, x.place, x.provider.name, x.description]
        .join(" ")
        .toLowerCase()
        .includes(q.trim().toLowerCase()),
  );
  return (
    <>
      <div className="fb-inputs">
        <label>
          Поиск услуг
          <input
            type="search"
            placeholder="Город, имя, услуга"
            value={q}
            onChange={(e) => set(e.target.value)}
          />
        </label>
        <label>
          Специализация
          <select value={category} onChange={(e) => {
            const next = new URLSearchParams(params);
            if (e.target.value) next.set("category", e.target.value);
            else next.delete("category");
            setParams(next, { replace: true });
          }}>
            <option value="">Все категории</option>
            <option value="coaches">Все тренеры</option>
            {Object.entries(categories).map(([k, v]) => (
              <option key={k} value={k}>
                {v}
              </option>
            ))}
          </select>
        </label>
      </div>
      {!rows.length && <p>Нет доступных услуг по выбранным условиям.</p>}
      {rows.map((row) => (
        <Listing row={row} key={row.id} request={request ? (t) => request(row, t) : undefined} />
      ))}
    </>
  );
}
function Guest() {
  const { search } = useLocation();
  const feed = useGameData<{ offers: Offer[] }>("/training/public", 60000);
  return (
    <>
      <p>Найдите футбольного тренера, судью или партнёра для практики.</p>
      <Link className="fb-action" to={`/login?next=${encodeURIComponent("/training" + search)}`}>
        Войти для записи на тренировку
      </Link>
      {feed.data ? <Directory offers={feed.data.offers} /> : <p>{feed.error || "Загружаем услуги…"}</p>}
    </>
  );
}

function Workspace() {
  const feed = useGameData<Dashboard>("/training", 30000);
  const { busy, run, error } = useKeyedActions("/training", feed.refresh);
  const [params, show] = useSearchParams();
  const state = useLocation().state as { call?: Call } | null;
  const [q, set] = useState("");
  const [past, toggle] = useState(false);
  const data = feed.data;
  if (!data) return <p>{feed.error || "Загружаем расписание…"}</p>;
  const section = params.get("tab"),
    lesson = params.get("lesson"),
    club = params.get("club"),
    source = params.get("call");
  const tab = Object.keys(tabs).includes(section) ? section : "lessons";
  const list = data.lessons.filter((x) =>
    lesson
      ? x.id === lesson
      : tab === "mine"
        ? (x.mine || x.my || x.invited) && past === ["finished", "cancelled"].includes(x.state)
        : x.state === "open" &&
          x.start > Date.now() &&
          (!club || club === x.club) &&
          [x.city, x.title, x.place, x.host].join(" ").toLowerCase().includes(q.trim().toLowerCase()),
  );
  const orders = data.orders.filter(
    (x) => !x.admin && past === ["completed", "cancelled", "expired", "rejected"].includes(x.state),
  );
  const props = { data, run };
  return (
    <>
      <nav className="cm-row" aria-label="Тренировки и услуги">
        {Object.entries(tabs)
          .filter(([k]) => k !== "admin" || data.admin)
          .map(([k, v]) => (
            <button
              key={k}
              className="btn secondary"
              aria-pressed={tab === k}
              onClick={() => {
                show({ tab: k });
                toggle(false);
                set("");
              }}
            >
              {v}
            </button>
          ))}
      </nav>
      {(error || feed.error) && <p role="alert">{error || feed.error}</p>}
      <fieldset className="cm-body" disabled={busy}>
        {tab === "lessons" && !lesson && (
          <>
            <label>
              Поиск тренировок
              <input
                type="search"
                placeholder="Город, место, тренер"
                value={q}
                onChange={(e) => set(e.target.value)}
              />
            </label>
            {!!data.clubs.length && (
              <label>
                Клуб
                <select
                  value={club || ""}
                  onChange={(e) => show(e.target.value ? { club: e.target.value } : {})}
                >
                  <option value="">Все доступные</option>
                  {data.clubs.map((c) => (
                    <option value={c.id} key={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>
              </label>
            )}
          </>
        )}
        {tab === "mine" && (
          <>
            <section className="fb-panel fb">
              <b>Мой ID для приглашений и абонементов</b>
              <code>{data.id}</code>
              <label className="fb-check">
                <input
                  type="checkbox"
                  checked={data.alerts}
                  onChange={(e) => void run("/alerts", { enabled: e.target.checked })}
                />
                Изменения и напоминания в Telegram после /start
              </label>
              <Tickets {...props} />
            </section>
            <div className="cm-row">
              {[false, true].map((history) => (
                <button
                  key={String(history)}
                  className="btn secondary"
                  aria-pressed={past === history}
                  onClick={() => toggle(history)}
                >
                  {history ? "История" : "Текущие"}
                </button>
              ))}
            </div>
            <h2>Заказы</h2>
            {!orders.length && <small>Здесь появятся ваши заказы и заявки клиентов.</small>}
            {orders.map((row) => (
              <OrderCard key={row.id} row={row} {...props} />
            ))}
            <h2>Тренировки</h2>
          </>
        )}
        {(tab === "lessons" || tab === "mine") && (
          <>
            {lesson && <Link to="/training?tab=mine">Все мои занятия</Link>}
            {!list.length && (
              <p>
                {lesson
                  ? "Занятие ещё не опубликовано или недоступно."
                  : tab === "mine"
                    ? "В этом разделе ещё нет занятий."
                    : "Подходящих тренировок пока нет. Можно организовать свою."}
              </p>
            )}
            {list.map((row) => (
              <LessonCard key={row.id} row={row} expanded={!!lesson} {...props} />
            ))}
          </>
        )}
        {tab === "new" &&
          (source && state?.call?.id !== source ? (
            <Link to="/cabinet/community">Откройте исходный клич для создания тренировки</Link>
          ) : (
            <NewLesson
              {...props}
              club={club}
              call={source ? state.call : undefined}
              done={(id) => show({ lesson: id })}
            />
          ))}
        {tab === "services" && (
          <Directory
            offers={data.offers}
            request={async (row, start) => {
              if (
                await run("/" + row.owner + "/orders", { offer: row.id, revision: row.revision, start })
              ) {
                toggle(false);
                show({ tab: "mine" });
              }
            }}
          />
        )}
        {tab === "studio" && <Studio {...props} />}
        {tab === "admin" && data.admin && <Moderation {...props} />}
      </fieldset>
    </>
  );
}
export default function TrainingPage() {
  const { user } = useAuth();
  return (
    <section className="fb cm cm-page tr" key={user?.id ?? "guest"}>
      <Link to="/games">К афише игр</Link>
      <h1>Тренировки и услуги</h1>
      {user ? <Workspace /> : <Guest />}
    </section>
  );
}
