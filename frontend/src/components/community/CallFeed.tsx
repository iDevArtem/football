import { Presence, PreviewSlot } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ChevronDown,
  ContactRound,
  MapPin,
  Megaphone,
  Shield,
  Users,
  UsersRound,
} from "lucide-react";
import { useGameData } from "../../hooks/useGameData";
import { useCompactBoard } from "../../hooks/useCompactBoard";
import { useAuth } from "../../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import type { Call, Me } from "../../types/community";
import { GameDock } from "../home/GameBottomNavigation";
import { playersPath } from "../home/navigation";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { ModalSheet } from "../ui/ModalSheet";
import { base, useActions } from "./shared";
import { feedQuery, filters, pageSize, tabs } from "./feed";
import { CallDetailSheet, FeedPreview, FeedRow, type Details } from "./FeedCard";
import { FeedFilters, FeedFilterSheet, type FilterPanel } from "./FeedFilters";
import "../../styles/overhead.css";
import "../../styles/games.css";
import "../field/playground.css";
import "./feed.css";

const community = "/cabinet/community";
type Panel = FilterPanel | Details | "menu";

export function CallFeed({ me }: { me: ReturnType<typeof useGameData<Me>> }) {
  const { user } = useAuth();
  const { registerCities } = useCityFilter();
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { state } = useLocation();
  const [panel, setPanel] = useState<Panel>();
  const narrow = useCompactBoard();
  const list = useRef<HTMLDivElement>(null);
  const now = Date.now();
  const value = feedQuery(params, now);
  const { city, query, offset, mine, following } = value;
  const profile = me.data;
  const enabled = profile && !profile.limited;
  const feed = useGameData<Call[]>(enabled ? base + "/calls?" + query : null, 15000);
  const loading = me.loading || feed.loading;
  const error = me.error || feed.error;
  const rows = feed.data?.slice(0, pageSize) ?? [];
  const picked = params.get("call");
  const row = picked ? rows.find((r) => r.id === picked) : !narrow ? rows[0] : undefined;
  const applied = filters.filter((key) => query.has(key));
  const filtered = !!city || value.dates.day !== "all" || applied.length > 0;
  const cityLink = city ? "city=" + encodeURIComponent(city) : "";
  const { run, busy } = useActions(
    async () => {
      await Promise.all([me.refresh(), feed.refresh()]);
    },
    (path) => {
      if (
        path.endsWith("/join") ||
        path.endsWith("/cancel") ||
        path.endsWith("/withdraw") ||
        path === "/safety"
      )
        setPanel(undefined);
    },
  );
  useEffect(() => {
    if (feed.data) registerCities(feed.data.map((c) => c.city));
  }, [feed.data, registerCities]);
  useEffect(() => {
    if (!row && (panel === "offer" || panel === "members" || panel === "options")) setPanel(undefined);
    if (picked && !row && !loading) list.current?.scrollTo(0, 0);
  }, [panel, row, picked, loading]);
  function close() {
    setPanel(undefined);
  }
  function update(patch: Record<string, string>, push = false, reset = false) {
    const next = new URLSearchParams(reset ? undefined : params);
    for (const [key, v] of Object.entries(patch)) v ? next.set(key, v) : next.delete(key);
    setParams(next, { replace: !push, state: push ? { fromCallFeed: true } : null });
  }
  function change(patch: Record<string, string>, reset = false) {
    close();
    update({ call: "", page: "", ...patch }, false, reset);
    list.current?.scrollTo(0, 0);
  }
  function closePreview() {
    if (state?.fromCallFeed) navigate(-1);
    else update({ call: "" });
  }
  function create() {
    const suffix = cityLink ? "&" + cityLink : "";
    navigate(community + "?tab=" + (profile.card ? "new" : "settings") + suffix, {
      state: { fromCommunity: true, createAfterCard: !profile.card },
    });
  }
  const item =
    row && enabled ? { row, now, team: rows.indexOf(row) % 6, me: profile, run, busy } : undefined;
  const preview = item && (
    <FeedPreview
      {...item}
      key={row.id}
      open={(next) => {
        if (!picked) update({ call: row.id });
        setPanel(next);
      }}
    />
  );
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
      <GameDock city={city} action={{ label: "Дать клич", disabled: !enabled, onClick: create }} />
      <button
        className="games-history"
        onClick={() => setPanel("menu")}
        aria-label="Сообщество"
        title="Сообщество"
        aria-haspopup="dialog"
      >
        <UsersRound size={21} />
      </button>
      <section className="games-board" aria-label="Лента кличей">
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
          <h1>Кличи</h1>
        )}
        <div className="games-list" ref={list} tabIndex={0} aria-label="Список кличей">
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
            <LoadingState>Загружаем кличи…</LoadingState>
          )}
          {profile?.limited && (
            <div className="games-empty">
              <Shield />
              <b>Доступ временно ограничен</b>
              <Link className="games-action" to={community + "?tab=safety"}>
                Безопасность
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
              Заполните карточку для откликов
            </Link>
          )}
          {picked && !row && enabled && !loading && !error && (
            <div className="games-warning" role="status">
              Клича уже нет на этой странице
              <button onClick={() => change({ tab: "mine" }, true)}>
                {mine ? "К заявкам" : "Мои заявки"}
              </button>
            </div>
          )}
          {feed.data && enabled && (
            <>
              {!rows.length && (
                <div className="games-empty" role="status">
                  <Megaphone />
                  <b>
                    {filtered
                      ? "Нет подходящих кличей"
                      : mine
                        ? "Здесь будут ваши кличи и отклики"
                        : following
                          ? "У подписок пока нет кличей"
                          : "Первый клич за вами"}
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
                      Все кличи
                    </button>
                  ) : (
                    <button className="games-action" onClick={create}>
                      {profile.card ? "Дать клич" : "Заполнить карточку"}
                    </button>
                  )}
                </div>
              )}
              {rows.map((r, i) => (
                <FeedRow
                  key={r.id}
                  row={r}
                  team={i % 6}
                  now={now}
                  chosen={row?.id === r.id}
                  city={city}
                  select={() => update({ call: r.id }, narrow)}
                />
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
      <PreviewSlot>{!narrow && preview}</PreviewSlot>
      <Presence>{narrow && !!preview && !panel && (
        <ModalSheet
          open
          className="games-sheet games-picked"
          ariaLabel="Карточка клича"
          onClose={closePreview}
        >
          {preview}
        </ModalSheet>
      )}</Presence>
      <Presence>{enabled && (panel === "city" || panel === "dates" || panel === "filters") && (
        <FeedFilterSheet value={value} panel={panel} me={profile} change={change} close={close} />
      )}</Presence>
      <Presence>{item && (panel === "members" || panel === "options" || panel === "offer") && (
        <CallDetailSheet {...item} panel={panel} close={close} />
      )}</Presence>
      <Presence>{panel === "menu" && (
        <ModalSheet open title="Сообщество" className="games-sheet calls-sheet" onClose={close}>
          <nav>
            {(
              [
                ["players", Users],
                ["contacts", UsersRound],
                ["settings", ContactRound],
                ["safety", Shield],
              ] as const
            ).map(
              ([key, Icon]) =>
                (!profile?.limited || key === "safety" || key === "settings") && (
                  <Link to={key === "players" ? playersPath(city) : community + "?tab=" + key} key={key}>
                    <Icon size={20} />
                    {tabs[key]}
                  </Link>
                ),
            )}
          </nav>
        </ModalSheet>
      )}</Presence>
    </main>
  );
}
