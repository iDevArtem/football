import { Presence } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { lazy, Suspense, type ReactNode, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  Bell,
  CalendarDays,
  ChevronDown,
  ChevronRight,
  CircleHelp,
  Gamepad2,
  LogIn,
  MapPin,
  Megaphone,
  MessageCircle,
  Pause,
  Play,
  Plus,
  Radio,
  Search,
  Users,
} from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import { useGameData } from "../../hooks/useGameData";
import type { Call, Me } from "../../types/community";
import type { GameSummary } from "../../types/domain";
import type { Notice } from "../../types/inbox";
import { canCreateFromCall } from "../../utils/createGame";
import { GameGuide } from "../entry/GameGuide";
import { canIntroduce, finishGuide, guideSeen } from "../entry/entry";
import { CallForm } from "../create-call/CallForm";
import { base, date, states, useActions } from "../community/shared";
import { DockLinks } from "../home/GameBottomNavigation";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { formatHomeMatchWhen, getMatchVenue, prefersReducedMotion } from "../home/homeUtils";
import { fieldGame } from "../home/field";
import { destinationPath } from "../home/navigation";
import { gameRoster, placeLabel } from "../game/lobby";
import { heading } from "../inbox/notices";
import { ModalSheet } from "../ui/ModalSheet";
import { Portrait } from "./Footballer";
import { useFieldChat } from "./useFieldChat";
import { FieldPark, Playground } from "./Playground";
import { fieldCity } from "./players";
import "../../styles/overhead.css";
import "./playground.css";
import "./chat.css";

const CallItem = lazy(() => import("../community/Calls").then(m => ({ default: m.CallItem })));
const Settings = lazy(() => import("../community/People").then(m => ({ default: m.Settings })));
export const GroupView = lazy(() => import("./GroupView").then(m => ({ default: m.GroupView })));
export const FieldChat = lazy(() => import("./FieldChat").then(m => ({ default: m.FieldChat })));

// Keep the pitch mounted while a panel and its styles load.
export function FieldPanel({ children }: { children: ReactNode }) {
  return (
    <Suspense fallback={<LoadingState />}>
      <Presence>{children}</Presence>
    </Suspense>
  );
}

type Panel = "chat" | "list" | "new" | "card" | "details" | "game";
const pageSize = 6;
const callInterval = (calls: Call[]) => calls.length ? 10_000 : 20_000;

export function CallHeader({ frozen, toggle, city, demoCalls, onGuide, unread = 0 }: {
  unread?: number;
  frozen: boolean;
  toggle: () => void;
  city?: string;
  demoCalls?: () => void;
  onGuide?: () => void;
}) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const demo = params.get("mode") === "demo";
  const target = new URLSearchParams(params);
  if (demo) target.delete("mode");
  else target.set("mode", "demo");
  return (
    <>
      <GameTopNavigation
        user={user}
        city={city}
        demoCalls={demoCalls}
        catalogExtra={
          !demo && (
            <div className="field-help-links">
              <button type="button" onClick={onGuide} aria-haspopup="dialog"><CircleHelp size={19} />Как играть</button>
              <Link to={{ search: target.toString() }} replace>
                <Gamepad2 size={19} />
                Открыть демо
              </Link>
            </div>
          )
        }
      />
      {user && !demo && (
        <Link
          className="field-motion field-inbox"
          to="/cabinet/notifications"
          aria-label={unread ? "Уведомления · непрочитанных " + unread : "Уведомления"}
          title="Уведомления"
        >
          <Bell size={21} />
          {unread > 0 && <b>{unread > 99 ? "99+" : unread}</b>}
        </Link>
      )}
      <button
        type="button"
        className="field-motion"
        onClick={toggle}
        aria-label={frozen ? "Возобновить движение" : "Остановить движение"}
      >
        {frozen ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}
      </button>
      {demo && (
        <Link className="field-demo" to={{ search: target.toString() }} replace>
          Выйти из демо
        </Link>
      )}
      <h1 className="field-brand">Поле города · pro.futbol</h1>
    </>
  );
}

export function CallDock({
  demo,
  city,
  count,
  unread,
  open,
  loading,
  busy,
}: {
  demo?: boolean;
  city: string;
  count: string;
  unread: boolean;
  open: (next: "list" | "new" | "chat") => void;
  loading?: boolean;
  busy?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const toggle = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!expanded) return;
    function dismiss(event: Event) {
      if (!actions.current?.contains(event.target as Node)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setExpanded(false);
        toggle.current?.focus();
      }
    }
    document.addEventListener("pointerdown", dismiss);
    document.addEventListener("focusin", dismiss);
    document.addEventListener("keydown", escape);
    return () => {
      document.removeEventListener("pointerdown", dismiss);
      document.removeEventListener("focusin", dismiss);
      document.removeEventListener("keydown", escape);
    };
  }, [expanded]);

  return (
    <>
      <button
        className="call-location"
        onClick={() => open("list")}
        aria-haspopup="dialog"
        title={city}
        aria-label={city + " · Город и список кличей · " + count}
        disabled={loading}
      >
        <MapPin size={19} />
        <span>{city}</span>
        <ChevronDown size={16} />
      </button>
      <div className="field-dock">
        <DockLinks
          city={city}
          demo={demo ? { open: () => open("list"), disabled: loading, count } : undefined}
        />
        <div className="field-actions" ref={actions}>
          <button
            className="field-plus"
            ref={toggle}
            aria-label="Действия на поле"
            aria-expanded={expanded}
            aria-controls="field-options"
            onClick={() => setExpanded(!expanded)}
          >
            <Plus size={30} />
          </button>
          <nav id="field-options" {...(!expanded ? { inert: "" } : {})} aria-hidden={!expanded} aria-label="Действия на поле">
            <button
              disabled={busy || loading}
              aria-haspopup="dialog"
              onClick={() => {
                setExpanded(false);
                toggle.current?.focus();
                open("new");
              }}
            >
              <Megaphone size={19} />
              Дать клич
            </button>
            <Link to="/games/new">
              <Plus size={20} />
              Создать игру
            </Link>
            <Link to="/cabinet/live">
              <Radio size={19} />
              LIVE
            </Link>
          </nav>
        </div>
        <button
          type="button"
          className="chat-toggle"
          aria-label={unread ? "Чат города · Новые сообщения" : "Чат города"}
          aria-haspopup="dialog"
          data-unread={unread}
          disabled={loading}
          onClick={() => open("chat")}
        >
          <MessageCircle />
        </button>
      </div>
    </>
  );
}

export function CallChoices({ rows, choose }: { rows: Call[]; choose: (id: string) => void }) {
  return rows.map((c, i) => (
    <button className="call-choice" key={c.id} data-team={i} onClick={() => choose(c.id)}>
      <Portrait team={i} index={0} />
      <small>
        {c.mine ? "Ваш клич" : c.name} · {c.area} · {states[c.state]}
      </small>
      <b>{c.description}</b>
      <small>
        <Users size={15} />
        {c.places - c.left + 1} · {date(c.start)}
      </small>
    </button>
  ));
}

function UpcomingGame({ game, uid }: { game: GameSummary; uid: string }) {
  const { mine, base, reserve } = gameRoster(game, uid);
  const { dayLabel, time } = formatHomeMatchWhen(game.start_at, game.duration_minutes);
  const place = mine ? placeLabel(mine, base, reserve) : "Организатор";
  return (
    <div className="field-guest field-upcoming">
      <Link to={"/cabinet/games/" + game.id}>
        <CalendarDays size={21} />
        <span>
          <strong>{game.status === "game_started" ? "Идёт матч" : dayLabel + ", " + time} · {place}</strong>
          <small>{game.title} · {getMatchVenue(game)}</small>
        </span>
        <ChevronRight size={19} />
      </Link>
    </div>
  );
}

export default function CallField() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const { selectedCity, setSelectedCity } = useCityFilter();
  const [guide, setGuide] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [paused, setPaused] = useState(prefersReducedMotion);
  const focus = params.get("call");
  const [selected, select] = useState<string | undefined>(focus ?? undefined);
  const [offset, setOffset] = useState(0);
  const [afterCard, setAfterCard] = useState<"new" | "details">("new");
  const me = useGameData<Me>(user ? base + "/me" : null, 60000);
  const personal = useGameData<GameSummary[]>(user ? "/games/my" : null, 60000);
  const inbox = useGameData<{ unread: number; match?: Extract<Notice, { kind: "match" }> }>(
    user ? "/community/inbox?summary=true&field=true" : null, 60000,
  );
  const update = inbox.data?.match;
  const next = user && fieldGame(personal.data ?? [], user.id, Date.now());
  const account = me.data;
  const enabled = account && !account.limited;
  const creating = panel === "new" && enabled && account.card;
  const stored = selectedCity === ALL_CITIES ? "" : selectedCity;
  const city = fieldCity(params.get("city"), stored, user?.city, account?.card?.city);
  const waitingForCity = me.loading && !params.get("city")?.trim() && !stored && !user?.city?.trim();
  const query = new URLSearchParams({ field: "true", city, offset: String(offset) });
  if (focus) query.set("focus", focus);
  // Both endpoints check access. Wait for the account before exposing any group or action.
  const loadCalls = user && !account?.limited && !me.error && !waitingForCity;
  const feed = useGameData<Call[]>(loadCalls ? base + "/calls?" + query : null, callInterval);
  const stale = personal.stale || feed.stale || inbox.stale || me.stale;
  const calls = enabled ? feed.data : undefined;
  const rows = calls?.slice(0, pageSize) ?? [];
  const currentCity = rows[0]?.city || city;
  const row = rows.find((c) => c.id === selected);
  const error = me.error || feed.error;
  const pending = loading || me.loading || feed.loading;
  const chatting = panel === "chat";
  const showChat = chatting && enabled && !pending && !error;
  const chat = useFieldChat(
    currentCity,
    rows,
    chatting,
    enabled && !pending && !error && !row && !guide && (!panel || chatting) ? "city" : "off",
  );
  const search = params.toString();
  const login = "/login?next=" + encodeURIComponent("/" + (search ? "?" + search : ""));
  const close = () => setPanel(undefined);

  useEffect(() => {
    if (!user || pending || error || panel || row || !canIntroduce(account, search)) return;
    if (!guideSeen(user.id) && !document.querySelector("dialog[open]")) setGuide(true);
  }, [user, pending, error, panel, row, account, search]);

  function changeCity(name: string) {
    close();
    select(undefined);
    setOffset(0);
    setParams(name ? { city: name } : {}, { replace: true });
  }

  function chooseCity(name: string) {
    setSelectedCity(name);
    changeCity(name);
  }

  const refresh = async () => {
    await Promise.all([me.refresh(), feed.refresh()]);
  };
  const { run, busy } = useActions(refresh, (path, result) => {
    if (path === "/calls" && result.id) {
      setParams({ call: result.id }, { replace: true });
      setOffset(0);
      select(result.id);
      close();
    }
    if (path.includes("/action/")) close();
    if (path.endsWith("/cancel") || path === "/safety") changeCity(currentCity);
  });

  function open(next: Panel) {
    if (!user) return navigate(login);
    if (account?.limited) return navigate("/cabinet/community?tab=safety");
    if (next === "chat" && (error || pending)) return setPanel("list");
    if (next === "game") {
      if (row && canCreate) navigate("/games/new?call=" + row.id);
      return;
    }
    if (next === "new" && !account?.card) {
      setAfterCard("new");
      setPanel("card");
    } else setPanel(next);
  }

  const canCreate = canCreateFromCall(row, account);
  const more = (calls?.length ?? 0) > pageSize;

  return (
    <main className="overhead call-field" data-chat={showChat || undefined}>
      <CallHeader city={currentCity} frozen={paused} toggle={() => setPaused(!paused)}
        onGuide={() => setGuide(true)} unread={inbox.data?.unread} />
      {stale && !row && !panel && !guide && (
        <button type="button" className="field-update"
          onClick={() => void Promise.all([refresh(), personal.refresh(), inbox.refresh()])}>
          <span role="status">{stale}</span>Обновить
        </button>
      )}
      {!stale && update && !row && !panel && !guide && (
        <Link className="field-update" to="/cabinet/notifications" state={{ notice: update.id }}>
          <Bell size={16} />
          <span>{heading(update)} · {update.title}</span>
          <ChevronRight size={16} />
        </Link>
      )}
      {!loading && !waitingForCity && !personal.loading && !row && !panel && !guide && (next ? (
        <UpcomingGame game={next} uid={user.id} />
      ) : (
        <div className="field-guest">
          <Link to={destinationPath("games", currentCity)}><Search size={18} />Найти игру</Link>
          {user && !account?.limited ? (
            <button type="button" onClick={() => open("new")} disabled={me.loading || !!me.error || busy}>
              <Megaphone size={18} />Дать клич
            </button>
          ) : user ? (
            <Link to="/cabinet/games">Мои игры</Link>
          ) : <Link to={login}><LogIn size={18} />Войти</Link>}
        </div>
      ))}
      <Presence>{guide && (
        <GameGuide
          city={currentCity}
          chooseCity={chooseCity}
          onClose={() => {
            if (user) finishGuide(user.id);
            setGuide(false);
          }}
        />
      )}</Presence>
      <FieldPark>
        {pending ? (
          <LoadingState>Открываем поле…</LoadingState>
        ) : account?.limited ? (
          <p role="alert">
            Доступ к сообществу ограничен. <Link to="/cabinet/community?tab=safety">Безопасность</Link>
          </p>
        ) : error ? (
          <div className="field-error">
            <ErrorState retry={refresh}>{error}</ErrorState>
            {focus && <button className="over-action" onClick={() => changeCity(city)}>На поле города</button>}
          </div>
        ) : (
          <Playground
            rows={rows}
            selected={row?.id}
            select={(id) => (id ? select(id) : open("new"))}
            speech={chat.speech}
            typing={chat.typing}
            paused={paused || guide || (!!panel && !chatting)}
          />
        )}
      </FieldPark>
      <FieldPanel>{row && (
        <GroupView
          key={row.id}
          row={row}
          team={rows.indexOf(row)}
          paused={paused || !!panel}
          busy={busy}
          back={() => select(undefined)}
          details={() => open("details")}
          run={run}
          needsCard={!account.card}
          create={canCreate ? () => open("game") : undefined}
          respond={(name, key) => {
            if (name === "reply" && !account.card) {
              setAfterCard("details");
              setPanel("card");
            } else void run("/calls/" + row.id + "/action/" + name, { key });
          }}
        />
      )}</FieldPanel>
      <CallDock
        city={currentCity}
        unread={chat.unread}
        count={pending || error ? "…" : String(offset + rows.length) + (more ? "+" : "")}
        open={open}
        loading={me.loading || !!account?.limited || !!me.error}
        busy={busy}
      />
      <FieldPanel>{showChat && (
        <FieldChat
          key={user.id + currentCity}
          city={currentCity}
          chat={chat}
          me={account}
          close={close}
          run={run}
          busy={busy}
        />
      )}</FieldPanel>
      <Presence>{creating && (
        <CallForm
          key={user.id}
          me={account}
          city={currentCity}
          close={close}
          area={
            account.card.city.trim().toLowerCase() === currentCity.trim().toLowerCase()
              ? account.card.area
              : ""
          }
          run={run}
          publish={(body) => run("/calls", body)}
        />
      )}</Presence>
      <ModalSheet
        open={!!panel && !chatting && !!enabled && !creating}
        onClose={close}
        className="over-info call-sheet"
        title={panel === "list" ? "Поле города" : undefined}
        ariaLabel="Клич на поле"
      >
        <div className="fb cm">
          <fieldset className="cm-body" disabled={busy} key={panel}>
            {panel === "list" && (
              <>
                <form
                  className="call-city"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const name = String(new FormData(e.currentTarget).get("city")).trim();
                    if (name) chooseCity(name);
                  }}
                >
                  <input
                    name="city"
                    aria-label="Город"
                    placeholder="Город"
                    maxLength={64}
                    required
                    defaultValue={currentCity}
                  />
                  <button className="bubble-action">Показать</button>
                </form>
                {pending && <p>Ищем кличи…</p>}
                {error && <p role="alert">{error}</p>}
                {!pending && !rows.length && !error && <p>Пока нет кличей. Можно дать первый.</p>}
                <CallChoices
                  rows={rows}
                  choose={(id) => {
                    select(id);
                    close();
                  }}
                />
                <div className="cm-row">
                  {offset > 0 && (
                    <button className="btn secondary" onClick={() => setOffset(offset - pageSize)}>
                      Назад
                    </button>
                  )}
                  {more && (
                    <button className="btn secondary" onClick={() => setOffset(offset + pageSize)}>
                      Дальше
                    </button>
                  )}
                  <Link to={"/cabinet/community?city=" + encodeURIComponent(currentCity)}>Все кличи</Link>
                  <Link to="/cabinet/community?tab=mine">Мои заявки</Link>
                </div>
              </>
            )}
            {panel === "card" && account && (
              <Suspense fallback={<LoadingState />}>
                <Settings me={account} run={run} done={() => setPanel(afterCard)} />
              </Suspense>
            )}
            {panel === "new" && !account?.card && (
              <button className="fb-action" onClick={refresh}>
                Обновить игровую карточку
              </button>
            )}
            {panel === "details" && row && account && (
              <>
                {!account.card && (
                  <button
                    className="fb-action"
                    onClick={() => {
                      setAfterCard("details");
                      setPanel("card");
                    }}
                  >
                    Заполнить карточку для отклика
                  </button>
                )}
                <Suspense fallback={<LoadingState />}>
                  <CallItem row={row} me={account} run={run} />
                </Suspense>
              </>
            )}
            {panel === "details" && !row && (
              <p role="alert">{error || "Условия клича изменились. Обновите поле."}</p>
            )}
          </fieldset>
        </div>
      </ModalSheet>
    </main>
  );
}
