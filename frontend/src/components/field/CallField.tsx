import { searchPayload } from "../create-call/draft";
import { Presence } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { lazy, Suspense, type ReactNode, useEffect, useState } from "react";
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
  UserRoundSearch,
  MessageCircle,
  Pause,
  Play,
  Users,
} from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import { useGameData, usePublicGames } from "../../hooks/useGameData";
import type { FieldEntry, Me } from "../../types/community";
import type { GameSummary } from "../../types/domain";
import type { Notice } from "../../types/inbox";
import { GameGuide } from "../entry/GameGuide";
import { canIntroduce, finishGuide, guideSeen } from "../entry/entry";
import { CallForm } from "../create-call/CallForm";
import { base, date, states, useActions } from "../community/shared";
import { DockLinks, PlayActions } from "../home/GameBottomNavigation";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { YardMenu } from "../home/YardMenu";
import { Yard } from "../home/Yard";
import { formatHomeMatchWhen, getMatchVenue, prefersReducedMotion } from "../home/homeUtils";
import { fieldGame, personalLiveGame } from "../home/field";
import { gameRoster, placeLabel } from "../game/lobby";
import { heading } from "../inbox/notices";
import { ModalSheet } from "../ui/ModalSheet";
import { Portrait } from "./Footballer";
import { useFieldChat } from "./useFieldChat";
import { FieldPark, Playground } from "./Playground";
import { fieldCity, guestField } from "./players";
import "../../styles/overhead.css";
import "./playground.css";
import "./chat.css";

const FieldActions = lazy(() => import("../community/FieldActions").then(m => ({ default: m.FieldActions })));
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

type Panel = "chat" | "list" | "new" | "card" | "details";
const pageSize = 6;
const callInterval = (calls: FieldEntry[]) => calls.length ? 10_000 : 20_000;

export function CallHeader({ frozen, toggle, city, onGuide, playActions, unread = 0, yard }: {
  yard?: boolean;
  unread?: number;
  frozen: boolean;
  toggle: () => void;
  city?: string;
  playActions?: ReactNode;
  onGuide?: () => void;
}) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const demo = params.get("mode") === "demo";
  const target = new URLSearchParams(params);
  if (yard) return <YardMenu city={city} unread={unread}>
    {playActions}
    <button onClick={toggle}>{frozen ? "Возобновить движение" : "Остановить движение"}</button>
    <button onClick={onGuide}>Как играть</button>
    <Link to="/?mode=demo">Открыть демо</Link>
  </YardMenu>;
  if (demo) target.delete("mode");
  else target.set("mode", "demo");
  return (
    <>
      <GameTopNavigation
        user={user}
        city={city}
        withoutDock={yard}
        switchView={
          <button type="button" onClick={toggle} aria-label={frozen ? "Возобновить движение" : "Остановить движение"}>
            {frozen ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}
          </button>
        }
        catalogExtra={
          !demo && (
            <>
              {playActions}
              <div className="field-help-links">
                <button type="button" onClick={onGuide} aria-haspopup="dialog"><CircleHelp size={19} />Как играть</button>
                <Link to={{ search: target.toString() }} replace>
                  <Gamepad2 size={19} />
                  Открыть демо
                </Link>
              </div>
            </>
          )
        }
      />
      {user && !demo && !yard && (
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
      {demo && (
        <Link className="field-demo" to={{ search: target.toString() }} replace>
          Выйти из демо
        </Link>
      )}
      <h1 className="field-brand">{yard ? "Двор" : "Поле города"} · pro.futbol</h1>
    </>
  );
}

export function CallDock({
  demo,
  playing,
  searching,
  city,
  count,
  unread,
  open,
  loading,
  busy,
}: {
  demo?: boolean;
  playing?: GameSummary | null;
  searching?: boolean;
  city: string;
  count: string;
  unread: boolean;
  open: (next: "list" | "new" | "chat") => void;
  loading?: boolean;
  busy?: boolean;
}) {
  return (
    <>
      <button
        className="call-location"
        onClick={() => open("list")}
        aria-haspopup="dialog"
        title={city}
        aria-label={city + " · Город и страницы поля · " + count}
        disabled={loading}
      >
        <MapPin size={19} />
        <span>{city}</span>
        <ChevronDown size={16} />
      </button>
      <div className="field-dock">
        <DockLinks city={demo ? undefined : city} playing={playing}
          call={{ label: searching ? "Мой поиск" : "Ищу игру", disabled: busy || loading, onClick: () => open("new") }} />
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

export function CallChoices({ rows, choose }: { rows: FieldEntry[]; choose: (id: string) => void }) {
  return rows.map((c, i) => (
    <button className="call-choice" key={c.id} data-team={i} onClick={() => choose(c.id)}>
      <Portrait team={i} index={0} />
      <small>
        {c.mine ? (c.searching ? "Мой поиск" : "Ваша игра") : c.name} · {c.area} · {c.searching ? "Ищу игру" : states[c.state]}
      </small>
      <b>{c.description}</b>
      <small>
        <Users size={15} />
        {c.searching ? c.places : c.places - c.left + Number(!c.direct)} · {date(c.start)}
      </small>
    </button>
  ));
}

function UpcomingGame({ game, uid, inline }: { game: GameSummary; uid: string; inline?: boolean }) {
  const { mine, base, reserve } = gameRoster(game, uid);
  const { dayLabel, time } = formatHomeMatchWhen(game.start_at, game.duration_minutes);
  const place = mine ? placeLabel(mine, base, reserve) : "Организатор";
  return (
    <div className={inline ? "field-upcoming" : "field-guest field-upcoming"}>
      <Link to={"/cabinet/games/" + game.id} state={{ fromSchedule: true }}>
        <CalendarDays size={21} />
        <span>
          <strong>{game.status === "game_started" ? "Идёт игра" : dayLabel + ", " + time} · {place}</strong>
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
  const [origin, setOrigin] = useState<{ latitude: number; longitude: number }>();
  const [guide, setGuide] = useState(false);
  const [panel, setPanel] = useState<Panel>();
  const [paused, setPaused] = useState(prefersReducedMotion);
  const focus = params.get("entry");
  const [selected, select] = useState<string>();
  const yard = !focus && !params.has("park") && panel !== "chat";
  const [offset, setOffset] = useState(0);
  const [playerOffset, setPlayerOffset] = useState(0);
  const [afterCard, setAfterCard] = useState<"new" | "details">("new");
  const me = useGameData<Me>(user ? base + "/me" : null, 60000);
  const personal = useGameData<GameSummary[]>(user ? "/games/my" : null);
  const inbox = useGameData<{ unread: number; match?: Extract<Notice, { kind: "match" }> }>(
    user ? "/community/inbox?scope=player&summary=true&field=true" : null, 60000,
  );
  const update = inbox.data?.match;
  const playing = user && !personal.stale ? personalLiveGame(personal.data ?? [], user.id) ?? null : null;
  const next = playing ?? (user && fieldGame(personal.data ?? [], user.id, Date.now()));
  const account = me.data;
  const enabled = account && !account.limited;
  const creating = panel === "new" && enabled && account.card;
  const stored = selectedCity === ALL_CITIES ? "" : selectedCity;
  const city = fieldCity(params.get("city"), stored, user?.city, account?.card?.city);
  const waitingForCity = me.loading && !params.get("city")?.trim() && !stored && !user?.city?.trim();
  const query = new URLSearchParams({ city, offset: String(yard ? playerOffset : offset) });
  query.set(yard ? "searching" : "field", "true");
  if (focus) query.set("focus", focus);
  // Both endpoints check access. Wait for the account before exposing any group or action.
  const loadCalls = user && !account?.limited && !me.error && !waitingForCity;
  const feed = useGameData<FieldEntry[]>(loadCalls ? base + "/field?" + query : null, callInterval);
  const publicFeed = usePublicGames(!user || yard);
  const stale = personal.stale || feed.stale || inbox.stale || me.stale || publicFeed.stale;
  const calls = !user ? guestField(publicFeed.data ?? [], city, Date.now(), focus).slice(offset)
    : enabled ? feed.data : undefined;
  const rows = calls?.slice(0, pageSize) ?? [];
  const currentCity = rows[0]?.city || city;
  const row = yard ? undefined : rows.find((c) => c.id === (focus || selected));
  const error = me.error || feed.error || publicFeed.error;
  const pending = loading || me.loading || feed.loading || publicFeed.loading;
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
    if (yard || !user || pending || error || panel || row || !canIntroduce(account, search)) return;
    if (!guideSeen(user.id) && !document.querySelector("dialog[open]")) setGuide(true);
  }, [yard, user, pending, error, panel, row, account, search]);

  function changeCity(name: string) {
    close();
    select(undefined);
    setOffset(0);
    setPlayerOffset(0);
    setParams({...(name && {city:name}), ...(params.has("map") && {map:"1"}), ...(params.has("mine") && {mine:"1"})}, {replace:true});
  }

  function chooseCity(name: string) {
    setSelectedCity(name);
    changeCity(name);
  }

  const refresh = async () => {
    await Promise.all([me.refresh(), feed.refresh(), publicFeed.refresh()]);
  };
  const { run, busy } = useActions(refresh, (path, result) => {
    if (path === "/me/looking-for-game" && result.id) {
      setParams({ entry: result.id }, { replace: true });
      setOffset(0);
      select(result.id);
      close();
    }
    if (path.includes("/action/")) close();
    if (path.endsWith("/cancel") || path === "/safety") changeCity(currentCity);
  });

  function open(next: Panel) {
    if (!user && next !== "list") return navigate(next === "new"
      ? "/login?next=" + encodeURIComponent("/cabinet/community?tab=new&city=" + encodeURIComponent(currentCity))
      : login);
    if (account?.limited) return navigate("/cabinet/community?tab=safety");
    if (next === "chat" && (error || pending)) return setPanel("list");
    if (next === "new" && account?.looking_for_game) {
      setParams({ entry: account.looking_for_game }, { replace: true });
      setOffset(0);
      select(account.looking_for_game);
      return;
    }
    if (next === "new" && !account?.card) {
      setAfterCard("new");
      setPanel("card");
    } else setPanel(next);
  }

  const more = (calls?.length ?? 0) > pageSize;
  const playingOnField = playing && rows.some(r => r.game_id === playing.id);
  const searchAction = {
    label: account?.looking_for_game ? "Мой поиск" : "Ищу игру",
    disabled: !enabled || busy,
    onClick: () => open("new"),
  };

  return (
    <main className={yard ? "overhead games-page yard fb-skin" : "overhead call-field"} data-chat={showChat || undefined}>
      <CallHeader city={yard ? city : currentCity} frozen={paused} toggle={() => setPaused(!paused)}
        yard={yard}
        onGuide={() => setGuide(true)} unread={inbox.data?.unread}
        playActions={yard ? <div className="switcher-links">
          <Link to={"/?park=1&city=" + encodeURIComponent(city)}><Gamepad2 size={19} />Поле города</Link>
          {user && <Link to="/cabinet/live">LIVE</Link>}
          {enabled && <button onClick={() => open("chat")}><MessageCircle size={19} />Чат города{chat.unread && " · Новое"}</button>}
        </div> : playing && <PlayActions city={currentCity} call={searchAction} />} />
      {!yard && stale && !row && !panel && !guide && (
        <button type="button" className="field-update"
          onClick={() => void Promise.all([refresh(), personal.refresh(), inbox.refresh()])}>
          <span role="status">{stale}</span>Обновить
        </button>
      )}
      {!yard && !stale && update && !row && !panel && !guide && (
        <Link className="field-update" to="/cabinet/notifications" state={{ notice: update.id }}>
          <Bell size={16} />
          <span>{heading(update)} · {update.title}</span>
          <ChevronRight size={16} />
        </Link>
      )}
      {!yard && !playingOnField && !loading && !waitingForCity && !personal.loading && !row && !panel && !guide && (next ? (
        <UpcomingGame game={next} uid={user.id} />
      ) : (
        <div className="field-guest">
          {user && !account?.limited ? (
            <button type="button" onClick={() => open("new")} disabled={me.loading || !!me.error || busy}>
              <UserRoundSearch size={18} />{account?.looking_for_game ? "Мой поиск" : "Ищу игру"}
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
      {yard ? <Yard key={city} city={city} chooseCity={chooseCity} paused={paused || guide || !!panel}
        origin={origin} locate={setOrigin}
        needsCity={!params.toString() && !waitingForCity && !loading && !stored && !user?.city?.trim() && !account?.card?.city?.trim()}
        feed={publicFeed} personal={personal.data} pending={pending || personal.loading}
        error={personal.error || error} stale={stale}
        refresh={() => Promise.all([refresh(), personal.refresh(), inbox.refresh()])}
        searching={!!account?.looking_for_game} search={() => open("new")} busy={busy || !!me.error}
        limited={account?.limited} offset={playerOffset} page={setPlayerOffset}
        people={enabled ? (feed.data ?? []).filter(r => r.searching) : []}
      >
        {update && <Link className="games-warning" to="/cabinet/notifications" state={{ notice: update.id }}>
          <Bell size={16} />{heading(update)} · {update.title}<ChevronRight size={16} />
        </Link>}

      </Yard> : <FieldPark>
        {pending ? (
          <LoadingState>Открываем поле…</LoadingState>
        ) : account?.limited ? (
          <p role="alert">
            Доступ к сообществу ограничен. <Link to="/cabinet/community?tab=safety">Блокировки и жалобы</Link>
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
      </FieldPark>}
      <FieldPanel>{row && (
        <GroupView
          key={row.id}
          row={row}
          team={rows.indexOf(row)}
          paused={paused || !!panel}
          busy={busy}
          back={() => focus ? changeCity(currentCity) : select(undefined)}
          details={() => open("details")}
          needsCard={!account?.card}
          respond={(name, key) => {
            if (name === "reply" && !account?.card) {
              setAfterCard("details");
              setPanel("card");
            } else void run("/field/" + row.id + "/action/" + name, { key });
          }}
        />
      )}</FieldPanel>
      {!yard && <CallDock
        playing={playing}
        searching={!!account?.looking_for_game}
        city={currentCity}
        unread={chat.unread}
        count={pending || error ? "…" : String(offset + rows.length) + (more ? "+" : "")}
        open={open}
        loading={me.loading || !!account?.limited || !!me.error}
        busy={busy}
      />}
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
          publish={(body) => run("/me/looking-for-game", searchPayload(body), "PUT")}
        />
      )}</Presence>
      <ModalSheet
        open={!!panel && !chatting && (!!enabled || (!user && panel === "list")) && !creating}
        onClose={close}
        className="over-info call-sheet"
        title={panel === "list" ? "Поле города" : panel === "details" && row ? row.game_title || (row.mine ? "Мой поиск" : row.name) : undefined}
        ariaLabel={row?.searching ? "Поиск игры" : "Игра на поле"}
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
                {pending && <p>Загружаем поле…</p>}
                {error && <p role="alert">{error}</p>}
                {!pending && !rows.length && !error && <p>Поле пока свободно. {playing ? "Создать игру можно в меню." : "Нажмите «+», чтобы создать игру или найти компанию."}</p>}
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
                  {!user && !more && publicFeed.hasMore && (
                    <button className="btn secondary" disabled={publicFeed.busy} onClick={publicFeed.more}>{publicFeed.moreLabel}</button>
                  )}
                  {user && <Link to="/cabinet/games">Мои игры</Link>}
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
                {!row.direct && !account.card && (
                  <button
                    className="fb-action"
                    onClick={() => {
                      setAfterCard("details");
                      setPanel("card");
                    }}
                  >
                    Заполнить карточку игрока
                  </button>
                )}
                <Suspense fallback={<LoadingState />}>
                  <FieldActions row={row} me={account} run={run} />
                </Suspense>
              </>
            )}
            {panel === "details" && !row && (
              <p role="alert">{error || "Данные изменились. Обновите поле."}</p>
            )}
          </fieldset>
        </div>
      </ModalSheet>
    </main>
  );
}
