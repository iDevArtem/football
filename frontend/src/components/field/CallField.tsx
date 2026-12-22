import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { Clock3, MapPin, Megaphone, Pause, Play, Plus, Radio, Users } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import { useGameData } from "../../hooks/useGameData";
import type { Call, Me } from "../../types/community";
import { CallForm, CallGameForm, CallItem } from "../community/Calls";
import { Settings } from "../community/People";
import { base, date, states, useActions } from "../community/shared";
import { GameTopNavigation } from "../home/GameTopNavigation";
import { prefersReducedMotion } from "../home/homeUtils";
import { ModalSheet } from "../ui/ModalSheet";
import { useCallMotion } from "./useCallMotion";
import { Playground } from "./Playground";
import { defaultFieldCity, group, waiting } from "./players";
import { SoccerBallGlyph } from "../home/MatchEventCard";
import "../../styles/field.css";
import "../../styles/overhead.css";
import "./playground.css";

type Panel = "list" | "new" | "card" | "details" | "game";
const pageSize = 6;

export function Bubble({ row, open, canCreate, previewGame }: {
  row?: Call;
  open: (next: "new" | "details" | "game") => void;
  canCreate: boolean;
  previewGame?: () => void;
}) {
  if (!row) return (
    <>
      <strong>Кто со мной на футбол?</strong>
      <span>Дайте клич и принимайте отклики. Новые игроки выйдут к вам на поле.</span>
      <button className="bubble-action" onClick={() => open("new")}>Дать клич</button>
    </>
  );
  const game = row.game_id || (row.response === "joined" && row.offer?.id);
  const pending = row.replies?.filter(r => r.state === "pending").length ?? 0;
  return (
    <>
      <small><b className="call-chip">{row.mine ? "Вы" : row.name}</b> {row.left ? "Мест " + row.left : "Набор закрыт"}</small>
      <strong>{row.description}</strong>
      <span><MapPin />{row.area} · {row.price ? row.price + " ₴" + (row.payer === "organizer" ? " · платит организатор" : "") : "Бесплатно"}</span>
      <span><Clock3 />{date(row.start)}</span>
      <div className="bubble-actions">
        <button className="bubble-action" onClick={() => open("details")}>
          {row.mine ? (pending ? "Отклики · " + pending : "Подробнее") : row.response ? "Мой отклик" : "Условия и отклик"}
        </button>
        {previewGame ? <button className="bubble-action" onClick={previewGame}>Открыть игру</button>
          : game ? <Link className="bubble-action" to={"/cabinet/games/" + game}>Открыть игру</Link>
          : canCreate && <button className="bubble-action" onClick={() => open("game")}>Создать игру</button>}
      </div>
    </>
  );
}

export function CallHeader({ frozen, toggle }: { frozen: boolean; toggle: () => void }) {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const demo = params.get("mode") === "demo";
  const target = new URLSearchParams(params);
  if (demo) target.delete("mode");
  else target.set("mode", "demo");
  return (
    <>
      <GameTopNavigation user={user} />
      <button type="button" className="field-motion" onClick={toggle}
        aria-label={frozen ? "Возобновить движение" : "Остановить движение"}>
        {frozen ? <Play size={21} fill="currentColor" /> : <Pause size={21} fill="currentColor" />}
      </button>
      <Link className="field-demo" to={{ search: target.toString() }} replace
        aria-label={demo ? "Выйти из демо" : "Открыть демо"}>
        {demo ? "Выйти" : "Демо"}
      </Link>
      <h1 className="field-brand">pro<span>.</span>futbol</h1>
    </>
  );
}

export function CallDock({ city, count, open, loading, busy }: {
  city: string;
  count: string;
  open: (next: "list" | "new") => void;
  loading?: boolean;
  busy?: boolean;
}) {
  const [expanded, setExpanded] = useState(false);
  const actions = useRef<HTMLDivElement>(null);
  const ball = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (!expanded) return;
    function dismiss(event: Event) {
      if (!actions.current?.contains(event.target as Node)) setExpanded(false);
    }
    function escape(event: KeyboardEvent) {
      if (event.key === "Escape") {
        setExpanded(false);
        ball.current?.focus();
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
      <button className="call-location" onClick={() => open("list")} aria-haspopup="dialog"
        title={city} aria-label={city + " · Город и список кличей"} disabled={loading}>
        <MapPin size={28} />
      </button>
      <div className="field-actions" ref={actions}>
        <button className="field-ball" ref={ball} aria-label="Действия на поле" aria-expanded={expanded}
          aria-controls={expanded ? "field-options" : undefined} onClick={() => setExpanded(!expanded)}>
          <SoccerBallGlyph size={58} />
        </button>
        {expanded && (
          <nav id="field-options" aria-label="Действия на поле">
            <button disabled={busy || loading} aria-haspopup="dialog" onClick={() => {
              setExpanded(false);
              ball.current?.focus();
              open("new");
            }}>
              <Megaphone size={19} />Клич <b>{count}</b>
            </button>
            <Link to="/games/new"><Plus size={20} />Создать игру</Link>
            <Link to="/cabinet/live"><Radio size={19} />LIVE</Link>
          </nav>
        )}
      </div>
    </>
  );
}

export function CallChoices({ rows, choose }: { rows: Call[]; choose: (id: string) => void }) {
  return rows.map((c, i) => (
    <button className="call-choice" key={c.id} data-team={i} onClick={() => choose(c.id)}>
      <small>{c.mine ? "Ваш клич" : c.name} · {c.area} · {states[c.state]}</small>
      <b>{c.description}</b>
      <small><Users size={15} />{c.places - c.left + 1} · {date(c.start)}</small>
    </button>
  ));
}

export default function CallField() {
  const [params, setParams] = useSearchParams();
  const navigate = useNavigate();
  const { user, loading } = useAuth();
  const { selectedCity } = useCityFilter();
  const [panel, setPanel] = useState<Panel>();
  const [paused, setPaused] = useState(prefersReducedMotion);
  const focus = params.get("call");
  const [selected, select] = useState<string | undefined>(focus ?? undefined);
  const [offset, setOffset] = useState(0);
  const [afterCard, setAfterCard] = useState<"new" | "details">("new");
  const me = useGameData<Me>(user ? base + "/me" : null, 60000);
  const account = me.data;
  const enabled = account && !account.limited;
  const city = params.get("city") || (selectedCity !== ALL_CITIES ? selectedCity : "") ||
    defaultFieldCity;
  const query = new URLSearchParams({ field: "true", city, offset: String(offset) });
  if (focus) query.set("focus", focus);
  const feed = useGameData<Call[]>(enabled && (city || focus) ? base + "/calls?" + query : null, 10000);
  const rows = feed.data?.slice(0, pageSize) ?? [];
  const currentCity = rows[0]?.city || city;
  const groups = rows.length ? rows.map(group) : [group()];
  const runner = groups.flat().find(p => p.key === selected);
  const row = rows.find(c => c.id === runner?.call);
  const error = me.error || feed.error;
  const pending = loading || me.loading || feed.loading;
  const login = "/login?next=" + encodeURIComponent("/" + (params.toString() ? "?" + params : ""));
  const close = () => setPanel(undefined);

  function changeCity(name: string) {
    close();
    select(undefined);
    setOffset(0);
    setParams(name ? { city: name } : {}, { replace: true });
  }

  const refresh = async () => { await Promise.all([me.refresh(), feed.refresh()]); };
  const { run, busy } = useActions(refresh, (path, result) => {
    if (path === "/calls" && result.id) {
      setParams({ call: result.id }, { replace: true });
      setOffset(0);
      select(undefined);
      close();
    }
    if (path.endsWith("/game")) close();
    if (path.endsWith("/action/accept") || path.endsWith("/action/reply")) {
      return collapse(() => { select(undefined); close(); }, true);
    }
    if (path.endsWith("/cancel") || path === "/safety") changeCity(currentCity);
  });

  function open(next: Panel) {
    if (!user) return navigate(login);
    if (account?.limited) return navigate("/cabinet/community?tab=safety");
    if (next === "new" && !account?.card) {
      setAfterCard("new");
      setPanel("card");
    } else setPanel(next);
  }

  const canCreate = !!(row?.mine && !row.linked && row.start > Date.now() &&
    (!row.club_id || account?.clubs.some(c => c.id === row.club_id && c.manage)));
  const frozen = paused || !!runner;
  const { field, collapse } = useCallMotion(runner?.key, panel === "details");
  function choose(key?: string) {
    if (runner && !key) void collapse(() => select(undefined));
    else select(key);
  }
  const more = (feed.data?.length ?? 0) > pageSize;

  return (
    <main ref={field} className="overhead call-field">
      <CallHeader frozen={frozen} toggle={() => { choose(undefined); setPaused(!frozen); }} />
      {pending ? <p role="status">Открываем поле…</p>
        : account?.limited ? <p role="alert">Доступ к сообществу ограничен. <Link to="/cabinet/community?tab=safety">Безопасность</Link></p>
        : error ? (
          <div role="alert">{error}<button className="over-action" onClick={refresh}>Обновить</button>
            {focus && <button onClick={() => changeCity(city)}>На поле города</button>}
          </div>
        ) : (
          <Playground groups={groups} bench={rows.flatMap(waiting)} selected={selected} select={choose} paused={paused || !!panel}>
            <Bubble row={row} open={open} canCreate={canCreate} />
          </Playground>
        )}
      <CallDock city={currentCity}
          count={pending || error ? "…" : String(offset + rows.length) + (more ? "+" : "")}
          open={open} loading={me.loading || !!account?.limited || !!me.error} busy={busy} />
      <ModalSheet open={!!panel && !!enabled} onClose={panel === "details" ? () => void collapse(close) : close}
        className={panel === "details" ? "over-info call-sheet call-details" : "over-info call-sheet"}
        title={panel === "list" ? "Поле города" : panel === "game" ? "Создать игру" : undefined}
        ariaLabel="Клич на поле">
        <div className="fb cm">
          <fieldset className="cm-body" disabled={busy} key={panel}>
            {panel === "list" && (
              <>
                <form className="call-city" onSubmit={e => {
                  e.preventDefault();
                  const name = String(new FormData(e.currentTarget).get("city")).trim();
                  if (name) changeCity(name);
                }}>
                  <input name="city" aria-label="Город" placeholder="Город" maxLength={64} required defaultValue={currentCity} />
                  <button className="bubble-action">Показать</button>
                </form>
                {pending && <p>Ищем кличи…</p>}
                {error && <p role="alert">{error}</p>}
                {!pending && !rows.length && !error && <p>Пока нет кличей. Можно дать первый.</p>}
                <CallChoices rows={rows} choose={id => { select(id); close(); }} />
                <div className="cm-row">
                  {offset > 0 && <button className="btn secondary" onClick={() => setOffset(offset - pageSize)}>Назад</button>}
                  {more && <button className="btn secondary" onClick={() => setOffset(offset + pageSize)}>Дальше</button>}
                  <Link to="/cabinet/community?tab=mine">Мои заявки</Link>
                </div>
              </>
            )}
            {panel === "card" && account && <Settings me={account} run={run} done={() => setPanel(afterCard)} />}
            {panel === "new" && account?.card && <CallForm me={account} city={currentCity} run={run} done={close} />}
            {panel === "new" && !account?.card && (
              <button className="fb-action" onClick={refresh}>Обновить игровую карточку</button>
            )}
            {panel === "details" && row && account && (
              <>
                {!account.card && <button className="fb-action" onClick={() => {
                  setAfterCard("details");
                  setPanel("card");
                }}>Заполнить карточку для отклика</button>}
                <CallItem row={row} me={account} run={run} onField />
              </>
            )}
            {panel === "game" && canCreate && row && <CallGameForm row={row} run={run} />}
            {((panel === "details" && !row) || (panel === "game" && !canCreate)) &&
              <p role="alert">{error || "Условия клича изменились. Обновите поле."}</p>}
          </fieldset>
        </div>
      </ModalSheet>
    </main>
  );
}
