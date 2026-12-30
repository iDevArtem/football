import { Presence } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useEffect, useRef, useState } from "react";
import { Link, Navigate, useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ContactRound,
  Shield,
  MapPin,
  Users,
  ChevronRight,
} from "lucide-react";
import { useGameData } from "../../hooks/useGameData";
import { useAuth } from "../../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import type { FieldEntry, Me } from "../../types/community";
import { Portrait } from "../field/Footballer";
import { callTime, callTitle } from "../field/players";
import { callCost, availability } from "./callLabel";
import { GameDock } from "../home/GameBottomNavigation";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { base, states } from "./shared";
import { callStatus, feedQuery, filters, pageSize } from "./feed";
import { FeedFilters, FeedFilterSheet, type FilterPanel } from "./FeedFilters";
import "../../styles/overhead.css";
import "../../styles/games.css";
import "../field/playground.css";
import "./feed.css";

const community = "/cabinet/community";
function FieldRow({ row, team, city }: { row: FieldEntry; team: number; city: string }) {
  const { active, state, pending, response } = callStatus(row, Date.now());
  const started = row.game_status === "game_started";
  const status = !active ? states[state] : row.searching
    ? row.mine ? (pending ? "Приглашения · " + pending : "Мой поиск")
      : response === "pending" ? "Приглашён" : response === "rejected" ? "Отказ" : callTitle(row)
    : availability(row);
  return (
    <Link className="games-row calls-row" data-started={started || undefined} data-recruiting={row.recruiting || undefined}
      state={row.game_id ? { fromSchedule: true } : undefined}
      to={row.game_id ? "/cabinet/games/" + row.game_id : "/?entry=" + row.id}>
      <Portrait team={team} index={0} />
      <span className="games-name">
        <b>{row.searching ? (row.mine ? "Вы" : row.name) : row.game_title || callTitle(row)}</b>
        <small>{callTime(row.start)} · {city ? row.area : row.city}</small>
        {row.recruiting ? <small className="calls-needed">Нужны игроки</small>
          : row.description && <small>{row.description}</small>}
      </span>
      <span className="games-count" data-tone={!active ? "closed" : started ? "live" : pending || response === "pending" ? "reserve" : "open"}>
        <strong>{status}</strong>
        <small>{callCost(row)}</small>
      </span>
      <ChevronRight size={17} />
    </Link>
  );
}

export function FieldList({ me }: { me: ReturnType<typeof useGameData<Me>> }) {
  const { user } = useAuth();
  const { registerCities } = useCityFilter();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const [panel, setPanel] = useState<FilterPanel>();
  const list = useRef<HTMLDivElement>(null);
  const now = Date.now();
  const value = feedQuery(params, now);
  const { city, query, offset, mine, following } = value;
  const profile = me.data;
  const enabled = profile && !profile.limited;
  const feed = useGameData<FieldEntry[]>(enabled ? base + "/field?chronological=1&" + query : null, 15000);
  const loading = me.loading || feed.loading;
  const error = me.error || feed.error;
  const rows = feed.data?.slice(0, pageSize) ?? [];
  const picked = params.get("entry");
  const applied = filters.filter((key) => query.has(key));
  const filtered = !!city || value.dates.day !== "all" || applied.length > 0;
  const cityLink = city ? "city=" + encodeURIComponent(city) : "";
  useEffect(() => {
    if (feed.data) registerCities(feed.data.map((c) => c.city));
  }, [feed.data, registerCities]);
  if (picked) return <Navigate replace to={"/?entry=" + encodeURIComponent(picked)} />;
  function close() {
    setPanel(undefined);
  }
  function change(patch: Record<string, string>, reset = false) {
    close();
    const next = new URLSearchParams(reset ? undefined : params);
    next.delete("page");
    for (const [key, v] of Object.entries(patch)) v ? next.set(key, v) : next.delete(key);
    setParams(next, { replace: true });
    list.current?.scrollTo(0, 0);
  }
  function create() {
    const suffix = cityLink ? "&" + cityLink : "";
    navigate(community + "?tab=" + (profile.card ? "new" : "settings") + suffix, {
      state: { fromCommunity: true, createAfterCard: !profile.card },
    });
  }
  return (
    <main className="overhead games-page calls-page">
      <div className="games-park" aria-hidden="true" />
      <GameTopNavigation user={user} city={city} />
      <button
        className="call-location"
        disabled={!enabled}
        onClick={() => setPanel("city")}
        aria-haspopup="dialog"
        aria-label={"Выбрать город · " + (city || ALL_CITIES)}
      >
        <MapPin size={18} />
        <span>{city || ALL_CITIES}</span>
        <ChevronDown size={16} />
      </button>
      <GameDock city={city} call={{ label: profile?.looking_for_game ? "Мой поиск" : "Ищу игру", disabled: !enabled, onClick: create }} />
      <section className="games-board" aria-label="Поле списком">
        {enabled ? (
          <FeedFilters
            value={value}
            open={setPanel}
            tab={(next) => {
              const personal = next === "mine";
              change(
                { tab: personal ? "mine" : "calls", following: next === "following" ? "true" : "" },
                personal !== mine,
              );
            }}
          />
        ) : (
          <h1>Поле</h1>
        )}
        <div className="games-list" ref={list} tabIndex={0} aria-label="Игры и свободные игроки">
          {!!applied.length && (
            <div className="games-tags calls-tags">
              <button
                onClick={() => change(Object.fromEntries(applied.map((key) => [key, ""])))}
                aria-label="Снять фильтры поиска"
              >
                Фильтры · {applied.length} ×
              </button>
            </div>
          )}
          {error && (
            <ErrorState retry={me.error ? me.refresh : feed.refresh}>{error}</ErrorState>
          )}
          {loading && (
            <LoadingState>Загружаем поле…</LoadingState>
          )}
          {profile?.limited && (
            <div className="games-empty">
              <Shield />
              <b>Доступ временно ограничен</b>
              <Link className="games-action" to={community + "?tab=safety"}>
                Блокировки и жалобы
              </Link>
            </div>
          )}
          {enabled && !profile.card && (
            <Link
              className="calls-card-link"
              to={community + "?tab=settings"}
              state={{ returnToFeed: true }}
            >
              <ContactRound size={21} />
              Заполните карточку игрока
            </Link>
          )}
          {feed.data && enabled && (
            <>
              {!rows.length && (
                <div className="games-empty" role="status">
                  <Users />
                  <b>
                    {filtered
                      ? "Нет подходящих игр или игроков"
                      : mine
                        ? "Здесь будут ваши игры и приглашения"
                        : following
                          ? "У подписок пока нет игр и свободных игроков"
                          : "Поле пока свободно"}
                  </b>
                  {filtered ? (
                    <button
                      className="games-action"
                      onClick={() =>
                        change(
                          { tab: mine ? "mine" : "calls", following: following ? "true" : "" },
                          true,
                        )
                      }
                    >
                      Сбросить фильтры
                    </button>
                  ) : following || mine ? (
                    <button className="games-action" onClick={() => change({}, true)}>
                      Все на поле
                    </button>
                  ) : (
                    <button className="games-action" onClick={create}>
                      {profile.card ? "Ищу игру" : "Заполнить карточку"}
                    </button>
                  )}
                </div>
              )}
              {rows.map((r, i) => (
                <FieldRow key={r.id} row={r} team={i % 6} city={city} />
              ))}
              {(offset > 0 || feed.data.length > pageSize) && (
                <div className="games-buttons calls-paging">
                  {offset > 0 && (
                    <button
                      className="games-secondary"
                      onClick={() => change({ page: String(offset / pageSize) })}
                    >
                      Назад
                    </button>
                  )}
                  {feed.data.length > pageSize && (
                    <button
                      className="games-secondary"
                      onClick={() => change({ page: String(offset / pageSize + 2) })}
                    >
                      Дальше
                    </button>
                  )}
                </div>
              )}
            </>
          )}
        </div>
      </section>
      <Presence>{enabled && panel && (
        <FeedFilterSheet value={value} panel={panel} me={profile} change={change} close={close} />
      )}</Presence>
    </main>
  );
}
