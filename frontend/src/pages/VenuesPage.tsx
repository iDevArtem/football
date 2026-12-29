import { Presence, PreviewSlot } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useState } from "react";
import { Link, useLocation, useParams, useSearchParams } from "react-router-dom";
import { ChevronLeft, Info, Map, Star } from "lucide-react";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useCompactBoard } from "../hooks/useCompactBoard";
import { BoardFrame } from "../components/home/BoardFrame";
import { useFavorites } from "../components/city/useFavorites";
import { ModalSheet } from "../components/ui/ModalSheet";
import { Calendar } from "../components/venues/Calendar";
import { Clients, Management } from "../components/venues/Editor";
import { Desk } from "../components/venues/Desk";
import { Directory } from "../components/venues/Directory";
import { VenueCard, VenueInfo } from "../components/venues/VenueCard";
import { fieldsFor, cityLink, venueWork } from "../components/venues/catalog";
import { useVenueActions } from "../components/venues/shared";
import type { Detail, Booking } from "../types/venues";
import "../styles/boardForms.css";
import "../components/venues/arena.css";

function Facility({ id }: { id: string }) {
  const { user } = useAuth();
  const path = "/venues/" + encodeURIComponent(id);
  const [params, setParams] = useSearchParams();
  const work = venueWork(params);
  const query = work ? "" : "?player=1";
  const feed = useGameData<Detail>(path + query, 30000);
  const actions = useVenueActions(path, feed.refresh, query);
  const { run, busy, error, clearError } = actions;
  const { favorites, star } = useFavorites();
  const { state } = useLocation();
  const compact = useCompactBoard();
  const [panel, setPanel] = useState<"card" | "about">();
  const [move, setMove] = useState<Booking>();
  const data = feed.data;
  const city = data?.venue.city || "";
  const tabs = {
    calendar: "Расписание",
    ...(user && { bookings: data?.manage ? "Журнал" : "Мои брони" }),
    ...(data?.manage && { clients: "Клиенты", settings: "Управление" }),
  };
  const requested = params.get("tab");
  const tab = Object.keys(tabs).find((t) => t === requested) ?? "calendar";
  const fields = data ? fieldsFor(data, !data.transactions ? move?.space : undefined) : [];
  const target = params.get("space");
  const sid = target ? fields.find(([id]) => id === target)?.[0] : fields[0]?.[0];
  function go(value: string, space = target, moving?: Booking) {
    const next = new URLSearchParams();
    if (data?.manage) next.set("work", "1");
    else if (value === "bookings") next.set("player", "1");
    if (value !== "calendar") next.set("tab", value);
    if (space) next.set("space", space);
    clearError();
    setMove(moving);
    setParams(next, { replace: true, state });
  }
  const back =
    typeof state?.back === "string" && state.back.startsWith("/venues?")
      ? state.back
      : data?.manage ? "/venues?list=manage&city=" : "/venues?city=" + encodeURIComponent(city);
  return (
    <BoardFrame
      work={(data ? data.manage : work) ? "venues" : undefined}
      className="venues-page vn-site"
      city={city}
      location={
        <Link className="call-location" to={back}>
          <ChevronLeft size={18} />
          <span>Площадки</span>
        </Link>
      }
      shortcut={
        <Link
          className="games-history"
          to={cityLink(city, data, sid)}
          aria-label="Игровая карта"
          title="Игровая карта"
        >
          <Map size={20} />
        </Link>
      }
    >
      <section className="games-board" aria-label="Карточка площадки">
        {!data ? (
          feed.error ? (
            <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
          ) : (
            <LoadingState>Открываем площадку…</LoadingState>
          )
        ) : (
          <>
            <header className="games-heading">
              <h1 title={data.venue.name}>{data.venue.name}</h1>
              {compact && !data.manage && (
                <button
                  className="games-adjust"
                  aria-label={favorites.includes(id) ? "Убрать из избранного" : "В избранное"}
                  aria-pressed={favorites.includes(id)}
                  onClick={() => star(id)}
                >
                  <Star size={19} fill={favorites.includes(id) ? "currentColor" : "none"} />
                </button>
              )}
              <button
                className="games-adjust"
                aria-haspopup="dialog"
                aria-label="О площадке"
                title="О площадке"
                onClick={() => setPanel(compact ? "card" : "about")}
              >
                <Info size={21} />
              </button>
            </header>
            {user && (
              <nav className="games-tabs" aria-label="Разделы объекта">
                {Object.entries(tabs).map(([key, label]) => (
                  <button
                    key={key}
                    disabled={busy}
                    aria-pressed={tab === key}
                    onClick={() => tab !== key && go(key)}
                  >
                    {label}
                  </button>
                ))}
              </nav>
            )}
            <div className="games-list vn-content" tabIndex={0} key={tab}>
              <div className="fb cm vn board-form">
                {error && (
                  <p role="alert" className="vn-warning">
                    {error}
                  </p>
                )}
                <fieldset className="cm-body" disabled={busy}>
                  {tab === "calendar" &&
                    (sid ? (
                      <Calendar
                        key={move?.id ?? "calendar"}
                        data={data}
                        move={move}
                        {...actions}
                        sid={sid}
                        entries={fields}
                        onSpace={(space) => go("calendar", space, move)}
                        done={() => go("bookings")}
                      />
                    ) : (
                      <div className="games-empty">
                        <b>{target ? "Это поле недоступно" : "Нет доступных полей"}</b>
                        {!!fields.length && (
                          <button
                            className="btn secondary"
                            onClick={() => go("calendar", fields[0][0], move)}
                          >
                            Открыть {fields[0][1].name}
                          </button>
                        )}
                        {user && (move || data.personal > 0) && (
                          <button className="fb-action" onClick={() => go("bookings")}>
                            К броням
                          </button>
                        )}
                        {data.manage && (
                          <button className="fb-action" onClick={() => go("settings")}>
                            Управление
                          </button>
                        )}
                      </div>
                    ))}
                  {tab === "bookings" && user && (
                    <Desk key={params.get("booking")} initialBooking={params.get("booking") || undefined} data={data} {...actions} move={(b) => go("calendar", b.space, b)} />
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
              </div>
            </div>
          </>
        )}
      </section>
      <PreviewSlot>{data && (!compact || panel === "card") && (
        <VenueCard
          key={sid}
          item={data}
          fields={fields}
          sid={sid}
          onSpace={(space) => go(tab, space, move)}
          starred={favorites.includes(id)}
          star={() => star(id)}
          compact={compact}
          close={() => setPanel(undefined)}
          about={() => setPanel("about")}
        />
      )}</PreviewSlot>
      <Presence>{data && panel === "about" && (
        <ModalSheet
          open
          className="games-sheet"
          title={data.venue.name}
          onClose={() => setPanel(compact ? "card" : undefined)}
        >
          <VenueInfo data={data} sid={sid} />
        </ModalSheet>
      )}</Presence>
    </BoardFrame>
  );
}

export default function VenuesPage() {
  const { id } = useParams();
  const { user } = useAuth();
  const [params] = useSearchParams();
  const work = id ? venueWork(params) : params.get("list") === "manage";
  const key = [user?.id, id, work].join(":");
  return id ? <Facility key={key} id={id} /> : <Directory key={key} />;
}
