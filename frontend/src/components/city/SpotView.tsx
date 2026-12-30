import { searchPayload } from "../create-call/draft";
import { Presence, useExitProps } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { Fragment, useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Clock3,
  UserRound,
  Plus,
  Route,
  Share2,
  Star,
  Users,
} from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useGameData } from "../../hooks/useGameData";
import { leaveGame } from "../../api/gameRoster";
import { useGameJoin } from "../../hooks/useGameJoin";
import { acceptingReserves } from "../home/schedule";
import { resolveMediaUrl } from "../../api/client";
import type { Me } from "../../types/community";
import { copyToClipboard } from "../../utils/clipboard";
import { openMapsLocation } from "../../utils/pwa";
import { useToast } from "../ui/ToastContext";
import { ModalSheet } from "../ui/ModalSheet";
import { useActions } from "../community/shared";
import { CallForm } from "../create-call/CallForm";
import { catalogField } from "../create-game/draft";
import { callTime } from "../field/players";
import { SoccerBallGlyph } from "../ui/SoccerBallGlyph";
import { MatchRoster } from "../home/MatchPreview";
import "../../styles/games.css";
import { venueLink } from "../venues/catalog";
import { money } from "../venues/shared";
import { spotSchedule, type EventInfo, type Spot } from "./map";
import type { Demo } from "./CityMap";

type Props = {
  spot: Spot;
  loading?: boolean;
  refreshGames?: () => Promise<void>;
  gamesStale?: string;
  favorite: boolean;
  star: () => void;
  city: string;
  back: () => void;
  demo?: Demo;
  goTo: (a: EventInfo) => void;
  change: (values: Record<string, string>, replace?: boolean) => void;
};

function Occupancy({ activity }: { activity: EventInfo }) {
  const { user } = useAuth();
  const [open, setOpen] = useState(false);
  const { game, count, capacity, entry } = activity;
  const occupied = `Занято ${count} из ${capacity}`;
  if (!game) {
    return (
      <div className="city-people">
        <span>{occupied}</span>
        <strong>{entry.note}</strong>
      </div>
    );
  }
  return (
    <>
      <button
        className="city-people"
        aria-label={`${occupied} · ${entry.note} · Показать состав`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
      >
        <span><Users size={17} />{occupied}</span>
        <strong>{entry.note}</strong>
        <ChevronRight size={18} />
      </button>
      <ModalSheet open={open} className="city-sheet" title="Состав" onClose={() => setOpen(false)}>
        {game.participants?.some((p) => p.is_masked) && (
          <p>{user ? "Закрытые профили отмечены замком." : "Гостям имена игроков не видны."}</p>
        )}
        <MatchRoster game={game} uid={user?.id} />
      </ModalSheet>
    </>
  );
}

function LeaveButton({
  activity,
  refreshGames,
}: {
  activity: EventInfo;
  refreshGames: Props["refreshGames"];
}) {
  const { toast } = useToast();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const reserve = activity.entry.leave === "reserve";

  async function confirm() {
    if (busy || !activity.entry.leave) return;
    setBusy(true);
    try {
      await leaveGame(activity.id);
      toast("Запись отменена");
      setOpen(false);
    } catch (err) {
      toast(err instanceof Error ? err.message : "Не удалось отменить запись", "error");
    } finally {
      await refreshGames?.();
      setBusy(false);
    }
  }

  return (
    <>
      <button className="city-action city-leave" disabled={busy} onClick={() => setOpen(true)}>
        Отменить запись
      </button>
      <ModalSheet
        open={open}
        className="city-sheet"
        title="Отменить запись?"
        onClose={() => { if (!busy) setOpen(false); }}
      >
        <b>{activity.title} · {callTime(activity.start)}</b>
        <p>
          {reserve ? "Вы покинете резерв." : "Ваше место может перейти игроку из резерва."}{" "}
          Записи приглашённых друзей сохранятся.
        </p>
        <div className="city-actions">
          <button className="city-action" disabled={busy} onClick={() => setOpen(false)}>
            Остаться
          </button>
          <button className="city-action city-leave" disabled={busy} onClick={confirm}>
            {busy ? "Отменяем…" : "Отменить запись"}
          </button>
        </div>
      </ModalSheet>
    </>
  );
}

export function SpotView({
  spot,
  city,
  refreshGames,
  gamesStale,
  favorite,
  star,
  demo,
  change,
  back,
  goTo,
  loading,
}: Props) {
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const { toast } = useToast();
  const { user } = useAuth();
  const [schedule, setSchedule] = useState(false);
  const [creating, setCreating] = useState(false);
  const me = useGameData<Me>(creating ? "/community/me" : null);
  const { run } = useActions(me.refresh, (_, result) => {
    if (result.id) navigate("/?entry=" + result.id);
  });
  const card = useRef<HTMLElement>(null);
  const site = spot.venue;
  const v = site?.venue;
  const spaces = Object.entries(site?.spaces ?? {});
  const eventId = params.get("event");
  const { sid, events, activity } = spotSchedule(spot, params.get("space"), eventId);
  const { join, joining, confirmation } = useGameJoin(activity?.game, refreshGames);
  const space = site?.spaces[sid];
  const missing = eventId && !activity;
  const isPlayer = activity?.kind === "player";
  const rentalPath = site ? venueLink(site.id, sid) : "/venues";
  const photo = space?.photos[0] || v?.photos[0];
  const [failed, setFailed] = useState("");
  const hasPhoto = photo && failed !== photo;
  const details = space
    ? [
        space.surface,
        space.lights && "Освещение",
        space.size,
        space.capacity && "до " + space.capacity + " чел.",
      ]
        .filter(Boolean)
        .join(" · ")
    : demo
      ? "Газон · Освещение · 5×5"
      : undefined;
  const login = "/login?next=" + encodeURIComponent("/venues?" + params);
  const showWhen = (a: EventInfo) => (a.live ? "LIVE" : callTime(a.start));
  const amenities = (
    <>
      {details && <p>{details}</p>}
      {(space || demo) && <p>Аренда от {money(space?.rate ?? 100000)}/ч</p>}
    </>
  );

  useEffect(() => {
    card.current?.focus({ preventScroll: true });
  }, []);

  async function share() {
    const link = new URL(window.location.href);
    link.searchParams.delete("field");
    if (sid) link.searchParams.set("space", sid);
    if (activity) link.searchParams.set("event", activity.id);
    const url = link.href;
    if (navigator.share) {
      try {
        await navigator.share({ title: spot.name, url });
        return;
      } catch (err) {
        if (err instanceof Error && err.name === "AbortError") return;
      }
    }
    const copied = await copyToClipboard(url);
    toast(copied ? "Ссылка скопирована" : "Не удалось скопировать ссылку", copied ? "info" : "error");
  }
  async function openActivity() {
    if (joining || !activity) return;
    if (isPlayer) return goTo(activity);
    if (demo) {
      if (activity.fieldEntry) return goTo(activity);
      if (activity.live) setSchedule(true);
      else demo.toggle(activity.id);
      return;
    }
    if (!user || !activity.entry.join) return goTo(activity);
    if (activity.game) await join(acceptingReserves(activity.game, Date.now()));
  }
  const openSchedule = (
    <Link to={rentalPath}>
      Расписание и бронь
      <ChevronRight />
    </Link>
  );
  const actions = site && space && (
    <div className="city-create">
      <Link
        to={user ? "/games/new" : login}
        state={user ? { field: catalogField(site, space) } : undefined}
      >
        <Plus />
        Создать игру
      </Link>
      {user ? (
        <button onClick={() => { setSchedule(false); setCreating(true); }}>
          <UserRound />
          Ищу игру
        </button>
      ) : (
        !activity && <Link to={login}>Войти</Link>
      )}
    </div>
  );

  return (
    <section {...useExitProps()} className="city-detail" aria-label={spot.name} ref={card} tabIndex={-1}>
      {confirmation}
      <div className="city-scenery">
        {hasPhoto && (
          <img
            className="city-photo"
            src={resolveMediaUrl(photo)}
            alt={spot.name}
            onError={() => setFailed(photo)}
          />
        )}
        <div className="city-flag">
          <SoccerBallGlyph size={23} />
        </div>
      </div>
      <div className="city-top">
        <button className="city-circle" onClick={back} aria-label="К карте">
          <ArrowLeft />
        </button>
        {demo && <span className="city-mode">Демо</span>}
        {!demo && !hasPhoto && <span className="city-mode">Иллюстрация</span>}
        <div className="city-tools">
          {(site || demo) && (
            <button
              aria-label="Избранное"
              className="city-circle"
              aria-pressed={favorite}
              onClick={star}
            >
              <Star fill={favorite ? "currentColor" : "none"} />
            </button>
          )}
          {v && (
            <button
              className="city-circle"
              aria-label="Построить маршрут"
              onClick={() =>
                openMapsLocation(
                  "https://www.google.com/maps/dir/?api=1&destination=" +
                    encodeURIComponent(v.lat + "," + v.lng),
                )
              }
            >
              <Route />
            </button>
          )}
          <button className="city-circle" aria-label="Поделиться" onClick={share}>
            <Share2 />
          </button>
        </div>
      </div>
      <div className="city-card">
        <div className="city-body">
          <h1>{spot.name}</h1>
          {gamesStale && <ErrorState retry={refreshGames}>{gamesStale}</ErrorState>}
          {!demo && spot.address && <p>{spot.address}</p>}
          {activity ? <div className="city-amenities">{amenities}</div> : amenities}
          <div className="city-options">
            {spaces.length > 1 && (
              <label className="city-choice">
                <select
                  aria-label="Выбрать поле"
                  value={sid}
                  disabled={joining}
                  onChange={(e) => {
                    const space = e.target.value;
                    const next = spotSchedule(spot, space);
                    change({ space, event: next.activity?.id || "" }, true);
                  }}
                >
                  {spaces.map(([id, s]) => (
                    <option value={id} key={id}>{s.name}</option>
                  ))}
                </select>
                <ChevronRight />
              </label>
            )}
            {activity && !(demo && activity.live) && (
              <button className="city-line" onClick={() => setSchedule(true)} disabled={joining}>
                Расписание
                <ChevronRight />
              </button>
            )}
          </div>
          {!activity && loading ? (
            <LoadingState>Загружаем встречу…</LoadingState>
          ) : missing ? (
            <p role="status">Эта встреча недоступна</p>
          ) : activity ? (
            <>
              <div className="city-when">
                {isPlayer ? <UserRound /> : <Clock3 />}
                {[activity.recruiting && "Нужны игроки", isPlayer && "Игрок", showWhen(activity), activity.format].filter(Boolean).join(" · ")}
              </div>
              <p>
                {activity.entry.join ? (
                  <Link to={"/cabinet/games/" + activity.id}>{activity.title}</Link>
                ) : activity.title}
                {" · "}
                {activity.cost || (activity.price ? activity.price + " ₴ с игрока" : "Бесплатно")}
              </p>
              {isPlayer ? (activity.count > 1 && <p>{activity.entry.note}</p>) : (
                <>
                  <Occupancy key={activity.id} activity={activity} />
                  <progress aria-hidden="true" value={activity.count} max={activity.capacity} />
                </>
              )}
            </>
          ) : (
            <>
              <p>Пока нет сборов</p>
              {actions}
            </>
          )}
        </div>
        {missing ? (
          <button className="city-action" onClick={() => setSchedule(true)}>
            Расписание
            <ChevronRight />
          </button>
        ) : activity?.entry.leave ? (
          <div className="city-actions">
            <LeaveButton key={activity.id} activity={activity} refreshGames={refreshGames} />
            <button className="city-action" onClick={() => goTo(activity)}>
              {activity.entry.action}
            </button>
          </div>
        ) : activity ? (
          <button className="city-action" onClick={openActivity} disabled={joining}>
            {joining ? "Записываем…" : activity.entry.action}
            {!demo && !activity.entry.join && <ArrowRight />}
          </button>
        ) : site ? (
          <Link className="city-action" to={rentalPath}>
            Открыть расписание
            <ArrowRight />
          </Link>
        ) : (
          <button className="city-action" onClick={back}>
            К карте
          </button>
        )}
      </div>
      <Presence>{schedule && (
        <ModalSheet open className="city-sheet" title="Расписание" onClose={() => setSchedule(false)}>
          <p>
            {spot.name} · {space?.name || spot.address}
          </p>
          {activity && <div className="city-amenities">{amenities}</div>}
          {!events.length && <p>Пока нет игр и свободных игроков.</p>}
          {events.map((a, index) => (
            <Fragment key={a.id}>
              {a.kind === "player" && events[index - 1]?.kind !== "player" && <h3>Ищут игру здесь</h3>}
              <button
                onClick={() => {
                  setSchedule(false);
                  change({ event: a.id, space: sid || "" }, true);
                }}
              >
                {a.kind === "player" ? <UserRound /> : <Clock3 />}
                <span>
                  {a.title}
                  <small>
                    {a.recruiting && "Нужны игроки · "}{showWhen(a)} · {a.entry.note}
                  </small>
                </span>
                <ChevronRight />
              </button>
            </Fragment>
          ))}
          {site && openSchedule}
          {actions}
        </ModalSheet>
      )}</Presence>
      <Presence>{creating &&
        (me.data?.looking_for_game && !me.data.limited ? (
          <ModalSheet open className="city-sheet" title="Поиск уже включён" onClose={() => setCreating(false)}>
            <Link className="btn primary" to={"/?entry=" + me.data.looking_for_game}>Мой поиск и приглашения</Link>
          </ModalSheet>
        ) : me.data?.card && !me.data.limited && space ? (
          <CallForm
            key={sid}
            me={me.data}
            city={city}
            area={me.data.card.city === city ? me.data.card.area : ""}
            pitch={{ city, venue: site.id, space: sid, name: v.name + " · " + space.name }}
            close={() => setCreating(false)}
            run={run}
            publish={(body) => run("/me/looking-for-game", searchPayload(body), "PUT")}
          />
        ) : (
          <ModalSheet open className="city-sheet" title="Ищу игру" onClose={() => setCreating(false)}>
            {me.loading ? (
              <LoadingState />
            ) : me.error ? (
              <ErrorState retry={me.refresh}>{me.error}</ErrorState>
            ) : me.data?.limited ? (
              <Link to="/cabinet/community?tab=safety">Ограничения сообщества</Link>
            ) : !space ? (
              <p>Площадка недоступна</p>
            ) : (
              <Link to="/cabinet/community?tab=settings">Заполнить игровую карточку</Link>
            )}
          </ModalSheet>
        ))}</Presence>
    </section>
  );
}
