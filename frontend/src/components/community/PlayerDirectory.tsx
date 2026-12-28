import { Presence, PreviewCard, PreviewSlot } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  CalendarDays,
  ChevronDown,
  ContactRound,
  MapPin,
  Search,
  Shield,
  SlidersHorizontal,
  UsersRound,
} from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useGameData } from "../../hooks/useGameData";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import { useCompactBoard } from "../../hooks/useCompactBoard";
import type { Contact, Me, Person } from "../../types/community";
import { GameDock } from "../home/GameBottomNavigation";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { ModalSheet } from "../ui/ModalSheet";
import { base, useActions, val } from "./shared";
import { Settings } from "./People";
import { FeedFilterSheet, type FilterPanel } from "./FeedFilters";
import { days, pageSize, playerFilters, type Tab } from "./feed";
import { contactLists, directorySection, playerQuery, sections, type Section } from "./directory";
import {
  ContactPreview,
  ContactRow,
  PlayerPreview,
  PlayerRow,
  PlayerSheet,
  type PlayerPanel,
} from "./PlayerCards";
import "../../styles/overhead.css";
import "../../styles/games.css";
import "./feed.css";
import "./directory.css";

const community = "/cabinet/community";
const noResults = {
  players: "Пока нет игроков",
  friends: "Здесь появятся друзья",
  following: "Здесь появятся подписки и подписчики",
  requests: "Нет активных заявок",
};
type Panel = FilterPanel | PlayerPanel | "settings" | "search";

export function PlayerDirectory({ me, tab }: { me: ReturnType<typeof useGameData<Me>>; tab: Tab }) {
  const { user } = useAuth();
  const narrow = useCompactBoard();
  const { registerCities } = useCityFilter();
  const [params, setParams] = useSearchParams();
  const { state } = useLocation();
  const navigate = useNavigate();
  const list = useRef<HTMLDivElement>(null);
  const [panel, setPanel] = useState<Panel>();
  const profile = me.data;
  const enabled = profile && !profile.limited && tab !== "settings";
  const now = Date.now();
  const selection = playerQuery(params, now);
  const { query, dates, city, offset } = selection;
  const name = query.get("q");
  const activeFilters = playerFilters.filter((k) => query.has(k));
  const filtered = !!city || !!name || dates.day !== "all" || activeFilters.length > 0;
  const contacts = useGameData<Contact[]>(enabled ? base + "/contacts" : null);
  const lists = contactLists(contacts.data ?? [], now);
  const section = directorySection(tab, params.get("view") || "friends", lists);
  const search = section === "players";
  const players = useGameData<Person[]>(enabled && search ? base + "/players?" + query : null);
  const people = players.data?.slice(0, pageSize) ?? [];
  const connections = search ? [] : lists[section];
  const loading = me.loading || contacts.loading || players.loading;
  const failed = [me, contacts, players].find((f) => f.error);
  const selected = state?.directoryId;
  const chosen = selected || (!narrow && (search ? people[0]?.id : connections[0]?.id));
  const contact = connections.find((c) => c.id === chosen);
  const detail = useGameData<Person[]>(
    enabled && contact?.state === "active"
      ? base + "/players?player_id=" + encodeURIComponent(contact.user)
      : null,
  );
  const person = search
    ? people.find((p) => p.id === chosen)
    : detail.data?.find((p) => p.id === contact?.user);
  const ready = enabled && !failed && !loading;
  const { run, busy } = useActions(
    async () => {
      await Promise.all([me.refresh(), players.refresh(), contacts.refresh(), detail.refresh()]);
    },
    (path) => {
      if (path !== "/me") setPanel(undefined);
    },
  );
  useEffect(() => {
    if (players.data) registerCities(players.data.map((p) => p.city));
  }, [players.data, registerCities]);
  useEffect(() => {
    if (
      !loading &&
      !person &&
      !contact &&
      (panel === "remove" || panel === "invite" || panel === "safety" || panel === "terms")
    )
      setPanel(undefined);
    if (panel === "invite" && !person && !detail.loading) setPanel(undefined);
  }, [person, contact, panel, loading, detail.loading]);

  function select(id: string, push = narrow) {
    setParams(params, { replace: !push, state: { directoryId: id, directoryPreview: push } });
  }
  function closePreview() {
    if (state?.directoryPreview) navigate(-1);
    else setParams(params, { replace: true, state: null });
  }
  function change(changes: Record<string, string>, reset = false) {
    const next = reset ? new URLSearchParams() : new URLSearchParams(params);
    next.delete("page");
    for (const [key, v] of Object.entries(changes)) v ? next.set(key, v) : next.delete(key);
    setPanel(undefined);
    setParams(next, { replace: true, state: null });
    list.current?.scrollTo(0, 0);
  }
  function switchTo(next: Section) {
    if (next === "requests") {
      navigate("/cabinet/notifications?topic=people");
      return;
    }
    change(next === "players" ? { tab: "players", view: "" } : { tab: "contacts", view: next });
  }
  function open(next: PlayerPanel) {
    if (!selected) select(chosen, false);
    setPanel(next);
  }
  function close() {
    setPanel(undefined);
  }
  function finishSettings(saved = false) {
    if (tab !== "settings") return close();
    if (saved && state?.createAfterCard) {
      const target = new URLSearchParams({ tab: "new" });
      if (city) target.set("city", city);
      navigate({ search: target.toString() }, { replace: true, state: { fromCommunity: true } });
    } else if (state?.returnToFeed || state?.fromCommunity) navigate(-1);
    else navigate(community, { replace: true });
  }
  const cityLink = city ? "city=" + encodeURIComponent(city) : "";
  const settings = () => setPanel("settings");
  const controls = { run, busy, open };
  const visibleContacts = [...lists.requests, ...lists.friends, ...lists.following];
  useEffect(() => {
    if (ready && selected && !person && !contact && !panel) closePreview();
  }, [ready, selected, person, contact, panel]);
  const preview =
    ready &&
    (person ? (
      <PlayerPreview
        key={person.id}
        person={person}
        contact={contact}
        me={profile}
        settings={settings}
        contacts={visibleContacts}
        {...controls}
      />
    ) : contact && detail.loading ? (
      <PreviewCard className="games-preview directory-preview">
        <LoadingState>Загружаем карточку…</LoadingState>
      </PreviewCard>
    ) : contact ? (
      <ContactPreview key={contact.id} contact={contact} {...controls} />
    ) : null);
  return (
    <main className="overhead games-page directory-page">
      <div className="games-park" aria-hidden="true" />
      <GameTopNavigation user={user} city={city} />
      {search ? (
        <button
          className="call-location"
          aria-label={"Выбрать город · " + (city || ALL_CITIES)}
          disabled={!enabled}
          aria-haspopup="dialog"
          onClick={() => setPanel("city")}
        >
          <MapPin size={18} />
          <span>{city || ALL_CITIES}</span>
          <ChevronDown size={16} />
        </button>
      ) : (
        <button className="call-location" onClick={() => switchTo("players")}>
          <Search size={18} />
          <span>Найти игрока</span>
        </button>
      )}
      <button
        className="games-history"
        aria-label="Моя игровая карточка"
        title="Моя игровая карточка"
        disabled={!profile}
        aria-haspopup="dialog"
        onClick={settings}
      >
        <ContactRound size={21} />
      </button>
      <GameDock
        city={city}
        call={{
          label: "Дать клич",
          disabled: !enabled,
          onClick: () =>
            navigate(
              community + "?tab=" + (profile.card ? "new" : "settings") + (city ? "&" + cityLink : ""),
              { state: { fromCommunity: true, createAfterCard: !profile.card } },
            ),
        }}
      />
      <section className="games-board" aria-label="Игроки">
        <header className="games-heading">
          <h1>Игроки</h1>
          {enabled && search && (
            <>
              <button
                className="games-adjust"
                aria-label="Поиск по имени"
                aria-haspopup="dialog"
                data-active={!!name}
                onClick={() => setPanel("search")}
              >
                <Search size={20} />
              </button>
              <button
                className="games-adjust"
                aria-label="Доступность"
                title="Доступность"
                aria-haspopup="dialog"
                data-active={dates.day !== "all"}
                onClick={() => setPanel("dates")}
              >
                <CalendarDays size={20} />
              </button>
              <button
                className="games-adjust"
                aria-label="Фильтры игроков"
                title="Фильтры"
                aria-haspopup="dialog"
                data-active={!!activeFilters.length}
                onClick={() => setPanel("filters")}
              >
                <SlidersHorizontal size={20} />
              </button>
            </>
          )}
        </header>
        {enabled && (
          <nav className="games-tabs" aria-label="Разделы игроков">
            {(Object.keys(sections) as Section[]).map((key) => (
              <button key={key} aria-pressed={section === key} onClick={() => switchTo(key)}>
                {sections[key]}
                {key === "requests" && lists.incoming > 0 && (
                  <i
                    title={"Входящие · " + lists.incoming}
                    aria-label={"Входящие · " + lists.incoming}
                  />
                )}
              </button>
            ))}
          </nav>
        )}
        <div className="games-list" ref={list} aria-label="Список игроков" tabIndex={0}>
          {search && enabled && filtered && (
            <div className="games-tags">
              {name && <button onClick={() => change({ q: "" })}>{name} ×</button>}
              {dates.day !== "all" && (
                <button onClick={() => change({ day: "", start: "", end: "" })}>
                  {days[dates.day]} ×
                </button>
              )}
              {!!activeFilters.length && (
                <button onClick={() => change(Object.fromEntries(activeFilters.map((k) => [k, ""])))}>
                  Фильтры · {activeFilters.length} ×
                </button>
              )}
            </div>
          )}
          {failed && (
            <ErrorState retry={failed.refresh}>{failed.error}</ErrorState>
          )}
          {loading && (
            <LoadingState>Загружаем игроков…</LoadingState>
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
          {ready && !profile.card && (
            <button className="calls-card-link" onClick={settings}>
              <ContactRound size={20} />
              Заполните карточку для приглашений
            </button>
          )}
          {ready && (
            <>
              {search
                ? people.map((p) => (
                    <PlayerRow
                      key={p.id}
                      person={p}
                      chosen={chosen === p.id}
                      contacts={visibleContacts}
                      select={() => select(p.id)}
                    />
                  ))
                : connections.map((c, i) => (
                    <div key={c.id}>
                      {section !== "friends" && (!i || c.incoming !== connections[i - 1].incoming) && (
                        <h2>
                          {section === "following"
                            ? c.incoming
                              ? "Подписчики"
                              : "Мои подписки"
                            : c.incoming
                              ? "Входящие"
                              : "Отправленные"}
                        </h2>
                      )}
                      <ContactRow contact={c} chosen={chosen === c.id} select={() => select(c.id)} />
                    </div>
                  ))}
              {!people.length && !connections.length && (
                <div className="games-empty" role="status">
                  <UsersRound />
                  <b>{search && filtered ? "Игроков не найдено" : noResults[section]}</b>
                  {search && !filtered ? (
                    <button className="games-action" onClick={settings}>
                      Моя карточка
                    </button>
                  ) : (
                    <button
                      className="games-action"
                      onClick={() => (search ? change({ tab: "players" }, true) : switchTo("players"))}
                    >
                      {search ? "Сбросить фильтры" : "Найти игроков"}
                    </button>
                  )}
                </div>
              )}
              {search && (offset > 0 || players.data?.length > pageSize) && (
                <div className="games-buttons calls-paging">
                  {offset > 0 && (
                    <button
                      className="games-secondary"
                      onClick={() => change({ page: String(offset / pageSize) })}
                    >
                      Назад
                    </button>
                  )}
                  {players.data.length > pageSize && (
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
          ariaLabel="Карточка игрока"
          onClose={closePreview}
        >
          {preview}
        </ModalSheet>
      )}</Presence>
      <Presence>{enabled && (panel === "city" || panel === "filters" || panel === "dates") && (
        <FeedFilterSheet
          panel={panel}
          value={selection}
          me={profile}
          change={change}
          close={close}
          players
        />
      )}</Presence>
      <Presence>{enabled && panel === "search" && (
        <ModalSheet
          open
          className="games-sheet calls-sheet directory-sheet"
          title="Найти игрока"
          onClose={close}
        >
          <form
            onSubmit={(e) => {
              e.preventDefault();
              change({ q: val(new FormData(e.currentTarget), "q") });
            }}
          >
            <label className="games-search">
              <Search size={20} />
              <input
                name="q"
                type="search"
                aria-label="Игровое имя"
                placeholder="Игровое имя"
                defaultValue={name || ""}
                maxLength={64}
                autoFocus
              />
            </label>
            <button className="games-action">Найти</button>
          </form>
        </ModalSheet>
      )}</Presence>
      <Presence>{profile && (tab === "settings" || panel === "settings") && (
        <ModalSheet
          open
          className="games-sheet calls-sheet directory-sheet"
          title="Игровая карточка"
          onClose={() => finishSettings()}
        >
          <fieldset disabled={busy}>
            <Settings
              me={profile}
              run={run}
              done={() => finishSettings(true)}
              embedded
              notifications={tab === "settings" && params.get("alerts") === "1"}
            />
          </fieldset>
        </ModalSheet>
      )}</Presence>
      <Presence>{preview &&
        (panel === "invite" || panel === "terms" || panel === "safety" || panel === "remove") && (
          <PlayerSheet
            key={"panel:" + chosen}
            panel={panel}
            close={close}
            me={profile}
            person={person}
            contact={contact}
            contacts={visibleContacts}
            busy={busy}
            run={run}
          />
        )}</Presence>
    </main>
  );
}
