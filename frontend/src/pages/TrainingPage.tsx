import { Presence, PreviewSlot } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useEffect, useState } from "react";
import { Link, useLocation, useSearchParams } from "react-router-dom";
import {
  CalendarCheck,
  ChevronDown,
  Ellipsis,
  Goal,
  GraduationCap,
  MapPin,
  Plus,
  SlidersHorizontal,
  Ticket,
  UserRoundCog,
  ClipboardCheck,
  Dumbbell,
} from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useCompactBoard } from "../hooks/useCompactBoard";
import { ALL_CITIES, useCityFilter } from "../hooks/useCityFilter";
import { BoardFrame } from "../components/home/BoardFrame";
import { ModalSheet } from "../components/ui/ModalSheet";
import { CityPicker } from "../components/ui/CityPicker";
import { useVenueActions as useKeyedActions } from "../components/venues/shared";
import { LessonCard, NewLesson, Tickets } from "../components/training/Lessons";
import { Listing, Moderation, OrderCard, Studio } from "../components/training/Services";
import { TrainingRow, TrainingPreview } from "../components/training/TrainingCards";
import { TrainingFilters } from "../components/training/TrainingFilters";
import {
  entryKey,
  sectionOf,
  sections,
  lessonsFor,
  offersFor,
  tabQuery,
  personal,
  openSlots,
  type Entry,
  type Section,
} from "../components/training/catalog";
import type { Dashboard, Offer } from "../types/training";
import type { Call } from "../types/community";
import "../styles/boardForms.css";
import "../components/training/training.css";
import "../components/training/arena.css";

const titles = { lessons: "Тренировки", mine: "Мои дела", services: "Специалисты", coaches: "Специалисты" };
const sheets = {
  new: "Новая тренировка",
  studio: "Я исполнитель",
  admin: "Проверки",
  tickets: "Абонементы и уведомления",
  lesson: "Тренировка",
  order: "Заказ",
  offer: "Услуга",
};
type Sheet = keyof typeof sheets;
function sheetOf(p: URLSearchParams): Sheet | undefined {
  for (const k of ["new", "studio", "admin"] as const) if (p.get("tab") === k) return k;
  for (const k of ["lesson", "offer", "order", "tickets"] as const) if (p.get(k)) return k;
}

export default function TrainingPage() {
  const { user } = useAuth();
  return <TrainingBoard key={user?.id ?? "guest"} />;
}
function TrainingBoard() {
  const { user } = useAuth();
  const { registerCities, selectedCity } = useCityFilter();
  const compact = useCompactBoard();
  const [p, show] = useSearchParams();
  const { state, search } = useLocation();
  const [panel, setPanel] = useState<"menu" | "filters" | "city">();
  const priv = useGameData<Dashboard>(user ? "/training" : null, 30000);
  const guest = useGameData<{ offers: Offer[] }>(user ? null : "/training/public", 60000);
  const feed = user ? priv : guest;
  const data = priv.data;
  const { busy, error, run, clearError } = useKeyedActions("/training", priv.refresh);
  const sheet = sheetOf(p);
  const section = sectionOf(p);
  const service = section === "services" || section === "coaches";
  const mine = section === "mine";
  const city = p.get("city")?.trim() ?? (p.get("club") || selectedCity === ALL_CITIES ? "" : selectedCity);
  const source = p.get("call");
  const call = state?.call as Call | undefined;
  const past = p.get("past") === "1";
  const filtered =
    ["q", "rate", "role", "club", "day", "format", "available", "verified"].some((k) => p.get(k)) ||
    (service && !!p.get("category"));
  const now = Date.now();
  const items: Entry[] = service
    ? offersFor(feed.data?.offers ?? [], p, city, now).map((row) => ({ kind: "offer", row }))
    : !data
      ? []
      : mine
        ? personal(data, past)
        : lessonsFor(data.lessons, p, city, now).map((row) => ({ kind: "lesson", row }));
  const selected = items.find((x) => entryKey(x) === p.get("pick")) ?? items[0];
  useEffect(() => {
    if (feed.data)
      registerCities([...feed.data.offers.map((x) => x.city), ...(data?.lessons ?? []).map((x) => x.city)]);
  }, [data, feed.data, registerCities]);
  function change(next: URLSearchParams) {
    clearError();
    setPanel(undefined);
    show(next, { replace: true });
  }
  function patch(values: Record<string, string>) {
    const next = new URLSearchParams(p);
    for (const k of ["pick", "offer", "order", "lesson", "tickets"]) next.delete(k);
    for (const [k, v] of Object.entries(values)) v || k === "city" ? next.set(k, v) : next.delete(k);
    change(next);
  }
  function tab(t: Section) {
    change(tabQuery(t, city));
  }
  function open(entry: Entry) {
    patch({ pick: entryKey(entry), [entry.kind]: entry.row.id });
  }
  function close() {
    if (panel) {
      setPanel(undefined);
      return;
    }
    if (busy) return;
    if (sheet === "new" || sheet === "studio" || sheet === "admin") {
      const next = tabQuery(section, city);
      if (sheet === "new" && p.get("club")) next.set("club", p.get("club"));
      change(next);
    } else patch({ pick: p.get("pick") || "" });
  }
  function create() {
    const next = tabQuery("lessons", city);
    next.set("tab", "new");
    if (p.get("club")) next.set("club", p.get("club"));
    change(next);
  }
  function studio() {
    const next = tabQuery(service ? section : "services", city);
    next.set("tab", "studio");
    change(next);
  }
  const login = (
    <Link className="games-action" to={"/login?next=" + encodeURIComponent("/training" + search)}>
      Войти в профиль
    </Link>
  );
  function detail() {
    if (!user && sheet !== "offer")
      return (
        <>
          <p>Войдите, чтобы открыть этот раздел.</p>
          {login}
        </>
      );
    if (feed.loading) return <LoadingState>Загрузка…</LoadingState>;
    if (feed.error)
      return (
        <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
      );
    if (sheet === "offer") {
      const x = feed.data?.offers.find((v) => v.id === p.get("offer") && v.active && v.valid);
      if (!x) return <p role="status">Услуга больше недоступна.</p>;
      return (
        <Listing
          key={x.id + ":" + x.revision}
          row={{ ...x, slots: openSlots(x, now) }}
          request={
            user && x.owner
              ? async (start) => {
                  const result = await run("/" + x.owner + "/orders", {
                    offer: x.id,
                    revision: x.revision,
                    start,
                  });
                  if (result) {
                    const next = tabQuery("mine", city);
                    next.set("order", result.id);
                    change(next);
                  }
                }
              : undefined
          }
        />
      );
    }
    if (!data) return null;
    const props = { data, run };
    switch (sheet) {
      case "new":
        return source && source !== call?.id ? (
          <Link className="fb-action" to="/cabinet/community">
            Открыть исходный клич
          </Link>
        ) : (
          <NewLesson
            {...props}
            club={p.get("club")}
            city={city}
            call={source ? call : undefined}
            done={(id) => change(new URLSearchParams({ tab: "mine", lesson: id }))}
          />
        );
      case "studio":
        return <Studio {...props} />;
      case "admin":
        return data.admin ? <Moderation {...props} /> : <p>Проверки доступны администратору.</p>;
      case "tickets":
        return (
          <>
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
          </>
        );
      case "lesson": {
        const lesson = data.lessons.find((x) => x.id === p.get("lesson"));
        return lesson ? (
          <LessonCard {...props} row={lesson} expanded />
        ) : (
          <p role="status">Занятие ещё не опубликовано или недоступно.</p>
        );
      }
      case "order": {
        const order = data.orders.find((x) => !x.admin && x.id === p.get("order"));
        return order ? <OrderCard {...props} row={order} /> : <p role="status">Заказ недоступен.</p>;
      }
    }
  }
  let heading = "";
  return (
    <BoardFrame
      className={"training-page" + (service ? " tr-services" : "")}
      city={city}
      location={
        mine ? (
          <button className="call-location" onClick={() => patch({ tickets: "1" })}>
            <Ticket size={18} />
            <span>Абонементы</span>
          </button>
        ) : (
          <button
            className="call-location"
            aria-haspopup="dialog"
            aria-label={"Выбрать город · " + (city || ALL_CITIES)}
            onClick={() => setPanel("city")}
          >
            <MapPin size={18} />
            <span>{city || ALL_CITIES}</span>
            <ChevronDown size={16} />
          </button>
        )
      }
      shortcut={
        mine ? (
          <Link className="games-history" to="/cabinet/profile" aria-label="Профиль" title="Профиль">
            <Goal size={20} />
          </Link>
        ) : (
          <button
            className="games-history"
            aria-label="Мои дела"
            title="Мои дела"
            onClick={() => tab("mine")}
          >
            <CalendarCheck size={21} />
          </button>
        )
      }
    >
      <section className="games-board" aria-label={titles[section]}>
        <header className="games-heading">
          <h1>{titles[section]}</h1>
          <button aria-label={service ? "Предложить услугу" : "Создать тренировку"}
            onClick={service ? studio : create}>Создать</button>
          {!mine && (
            <button
              className="games-adjust"
              aria-label="Поиск и фильтры"
              data-active={filtered}
              aria-haspopup="dialog"
              onClick={() => setPanel("filters")}
            >
              <SlidersHorizontal size={19} />
            </button>
          )}
          <button
            className="games-adjust"
            aria-label="Действия"
            aria-haspopup="dialog"
            onClick={() => setPanel("menu")}
          >
            <Ellipsis size={22} />
          </button>
        </header>
        <nav className="games-tabs" aria-label="Тренировки и услуги">
          {(Object.keys(sections) as Section[]).filter(k => k !== "coaches").map((k) => (
            <button key={k} aria-pressed={section === k || (k === "services" && service)} onClick={() => tab(k)}>
              {sections[k]}
            </button>
          ))}
        </nav>
        {service && <div className="tr-period">
          <button aria-pressed={section === "services"} onClick={() => tab("services")}>Все услуги</button>
          <button aria-pressed={section === "coaches"} onClick={() => tab("coaches")}>Тренеры</button>
        </div>}
        {mine && user && (
          <div className="tr-period">
            {["Текущие", "История"].map((v, i) => (
              <button key={v} aria-pressed={past === !!i} onClick={() => patch({ past: i ? "1" : "" })}>
                {v}
              </button>
            ))}
          </div>
        )}
        {filtered && !mine && (
          <div className="games-tags">
            <button onClick={() => tab(section)}>Сбросить фильтры ×</button>
          </div>
        )}
        <div
          className="games-list"
          tabIndex={0}
          key={[
            section,
            past,
            city,
            p.get("q"),
            p.get("day"),
            p.get("club"),
            p.get("category"),
            p.get("role"),
            p.get("format"),
            p.get("rate"),
            p.get("available"),
            p.get("verified"),
          ].join("/")}
        >
          {feed.loading ? (
            <LoadingState>Загрузка…</LoadingState>
          ) : feed.error ? (
            <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
          ) : !user && !service ? (
            <div className="games-empty">
              <Dumbbell />
              <b>{mine ? "Ваши записи и заказы" : "Расписание тренировок"}</b>
              <p>Войдите, чтобы увидеть доступные занятия и приглашения.</p>
              {login}
              <button className="games-text" onClick={() => tab("coaches")}>
                Посмотреть тренеров
              </button>
            </div>
          ) : !items.length ? (
            <div className="games-empty">
              {service ? <GraduationCap /> : <Dumbbell />}
              <b>
                {mine
                  ? past
                    ? "История пока пуста"
                    : "Нет текущих записей"
                  : service
                    ? "Предложений пока нет"
                    : "Нет подходящих занятий"}
              </b>
              {mine ? (
                <button className="games-secondary" onClick={() => tab("lessons")}>
                  Найти тренировку
                </button>
              ) : (
                <>
                  {(city || filtered) && (
                    <button className="games-secondary" onClick={() => change(tabQuery(section, ""))}>
                      Показать по всей стране
                    </button>
                  )}
                  <button className="games-text" onClick={service ? studio : create}>
                    {service ? "Предложить услугу" : "Создать тренировку"}
                  </button>
                </>
              )}
            </div>
          ) : (
            items.map((x) => {
              const label =
                x.kind !== "offer"
                  ? new Date(x.row.start).toLocaleDateString("ru-RU", {
                      day: "numeric",
                      month: "long",
                      weekday: "short",
                      year: past ? "numeric" : undefined,
                      timeZone: x.kind === "lesson" ? x.row.zone : undefined,
                    })
                  : "";
              const group = label && label !== heading;
              heading = label;
              return (
                <div key={entryKey(x)}>
                  {group && <h2>{label}</h2>}
                  <TrainingRow
                    entry={x}
                    selected={x === selected && (!compact || !!sheet)}
                    pick={() => (compact ? open(x) : patch({ pick: entryKey(x) }))}
                  />
                </div>
              );
            })
          )}
        </div>
      </section>
      <PreviewSlot>{!compact && selected && (
        <TrainingPreview key={entryKey(selected)} entry={selected} open={() => open(selected)} />
      )}</PreviewSlot>
      <Presence>{panel === "city" && (
        <ModalSheet open className="games-sheet" title="Город" onClose={close}>
          <CityPicker city={city} suggested={[user?.city]} onPick={(v) => patch({ city: v, club: "" })} />
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "filters" && (
        <ModalSheet open className="games-sheet" title="Поиск и фильтры" onClose={close}>
          <TrainingFilters section={section} params={p} clubs={data?.clubs ?? []} apply={patch} />
        </ModalSheet>
      )}</Presence>
      <Presence>{panel === "menu" && (
        <ModalSheet open className="games-sheet" title="Действия" onClose={close}>
          <div className="tr-menu">
            <button onClick={create}>
              <Plus />
              Создать тренировку
            </button>
            <button onClick={() => tab("mine")}>
              <CalendarCheck />
              Мои дела
            </button>
            <button onClick={() => patch({ tickets: "1" })}>
              <Ticket />
              Абонементы и уведомления
            </button>
            <button onClick={studio}>
              <UserRoundCog />Я исполнитель
            </button>
            {data?.admin && (
              <button onClick={() => change(new URLSearchParams({ tab: "admin" }))}>
                <ClipboardCheck />
                Проверки
              </button>
            )}
          </div>
        </ModalSheet>
      )}</Presence>
      <Presence>{sheet && (
        <ModalSheet
          key={sheet}
          open
          className="games-sheet tr-sheet"
          title={sheet === "new" && source ? "Тренировка из клича" : sheets[sheet]}
          onClose={close}
        >
          <div className="fb cm tr board-form">
            {error && <p role="alert">{error}</p>}
            <fieldset className="cm-body" disabled={busy}>
              {detail()}
            </fieldset>
          </div>
        </ModalSheet>
      )}</Presence>
    </BoardFrame>
  );
}
