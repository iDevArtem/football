import { Presence, useExitProps } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useEffect, useRef, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  ArrowRight,
  ChevronRight,
  Clock3,
  Megaphone,
  Plus,
  Route,
  Share2,
  Star,
} from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useGameData } from "../../hooks/useGameData";
import { resolveMediaUrl } from "../../api/client";
import type { Me } from "../../types/community";
import { copyToClipboard } from "../../utils/clipboard";
import { openMapsLocation } from "../../utils/pwa";
import { useToast } from "../ui/ToastContext";
import { ModalSheet } from "../ui/ModalSheet";
import { useActions } from "../community/shared";
import { CallForm } from "../community/Calls";
import { catalogField } from "../create-game/draft";
import { Footballer } from "../field/Footballer";
import { Portrait } from "../field/Footballer";
import { callTime } from "../field/players";
import { SoccerBallGlyph } from "../home/MatchEventCard";
import { venueLink } from "../venues/catalog";
import { money } from "../venues/shared";
import type { EventInfo, Spot } from "./map";
import type { Demo } from "./CityMap";

type Props = {
  spot: Spot;
  loading?: boolean;
  field: boolean;
  favorite: boolean;
  star: () => void;
  city: string;
  back: () => void;
  demo?: Demo;
  goTo: (a: EventInfo) => void;
  change: (values: Record<string, string>, replace?: boolean) => void;
};

const five = [
  [7, 50],
  [26, 23],
  [22, 74],
  [40, 44],
  [40, 82],
];

// The miniatures show occupancy only. Team selection still happens in preparation.
function Pitch({ activity }: { activity?: EventInfo }) {
  const slots = Math.min(22, activity?.capacity ?? 0);
  return (
    <div className="city-pitch" aria-hidden="true">
      {Array.from({ length: slots }, (_, i) => {
        const side = i % 2;
        const total = Math.ceil((slots - side) / 2),
          index = Math.floor(i / 2);
        const lanes = total > 7 ? 4 : total > 3 ? 3 : 2;
        const row = Math.floor((index * lanes) / total);
        const first = Math.ceil((row * total) / lanes),
          length = Math.ceil(((row + 1) * total) / lanes) - first;
        const [x, y] =
          slots === 10
            ? five[index]
            : [12 + (row * 30) / (lanes - 1), ((index - first + 1) * 100) / (length + 1)];
        return (
          <div
            key={i}
            className="city-player"
            style={
              {
                "--x": (side ? 100 - x : x) + "%",
                "--y": (side ? 100 - y : y) + "%",
                "--turn": side ? -1 : 1,
                "--delay": -0.38 * i + "s",
              } as React.CSSProperties
            }
          >
            {i < activity.count ? <Footballer team={side} index={index} /> : <Plus />}
          </div>
        );
      })}
      <SoccerBallGlyph size={20} />
    </div>
  );
}

export function SpotView({
  spot,
  city,
  field,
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
    if (result.id) navigate("/?call=" + result.id);
  });
  const card = useRef<HTMLElement>(null);
  const site = spot.venue;
  const v = site?.venue;
  const spaces = Object.entries(site?.spaces ?? {});
  const eventId = params.get("event");
  const preferred = spot.activities.find((a) => a.id === eventId);
  const requested = params.get("space") || preferred?.space;
  const sid = spaces.find(([id]) => id === requested)?.[0] ?? spaces[0]?.[0];
  const space = site?.spaces[sid];
  const events = spot.activities.filter((a) => !a.space || a.space === sid);
  const activity = eventId ? events.find((a) => a.id === eventId) : events[0];
  const missing = eventId && !activity;
  const isCall = activity?.kind === "call";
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
      : activity?.format;
  const login = "/login?next=" + encodeURIComponent("/venues?" + params);
  const showWhen = (a: EventInfo) => (a.live ? "LIVE" : callTime(a.start));
  const isJoined = demo?.joined.includes(activity?.id);

  useEffect(() => {
    card.current?.focus({ preventScroll: true });
  }, [field]);

  async function share() {
    const url = window.location.href;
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
  function openActivity() {
    if (isCall || !demo) goTo(activity);
    else if (activity.live) setSchedule(true);
    else demo.toggle(activity.id);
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
        <button onClick={() => setCreating(true)}>
          <Megaphone />
          Дать клич
        </button>
      ) : (
        <Link to={login}>Войти</Link>
      )}
    </div>
  );

  return (
    <section {...useExitProps()} className="city-detail" data-field={field} aria-label={spot.name} ref={card} tabIndex={-1}>
      <div className="city-scenery" key={field ? "pitch" : "view"}>
        {field ? (
          <Pitch activity={activity} />
        ) : (
          <>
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
          </>
        )}
      </div>
      <div className="city-top">
        <button className="city-circle" onClick={back} aria-label="К карте">
          <ArrowLeft />
          {field && "Карта"}
        </button>
        {demo && <span className="city-mode">Демо</span>}
        {!demo && !field && !hasPhoto && <span className="city-mode">Иллюстрация</span>}
        <div className="city-tools">
          {!field && (site || demo) && (
            <button
              aria-label="Избранное"
              className="city-circle"
              aria-pressed={favorite}
              onClick={star}
            >
              <Star fill={favorite ? "currentColor" : "none"} />
            </button>
          )}
          {!field && v && (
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
          {(field || !v) && (
            <button className="city-circle" aria-label="Поделиться" onClick={share}>
              <Share2 />
            </button>
          )}
        </div>
      </div>
      <div className="city-card" key={field ? "field" : "place"}>
        <div className="city-body">
          {field && activity && (
            <small>{[showWhen(activity), activity.format].filter(Boolean).join(" · ")}</small>
          )}
          <h1>{spot.name}</h1>
          {missing && (loading ? (
            <LoadingState>Загружаем встречу…</LoadingState>
          ) : (
            <p role="status">Эта встреча недоступна</p>
          ))}
          {!field && (
            <>
              {!demo && <p>{spot.address}</p>}
              {spaces.length > 1 && (
                <label className="city-choice">
                  <select
                    aria-label="Выбрать поле"
                    value={sid}
                    onChange={(e) => change({ space: e.target.value, event: "" }, true)}
                  >
                    {spaces.map(([id, s]) => (
                      <option value={id} key={id}>
                        {s.name}
                      </option>
                    ))}
                  </select>
                  <ChevronRight />
                </label>
              )}
              {details && <p>{details}</p>}
              {(space || demo) && <p>Аренда от {money(space?.rate ?? 100000)}/ч</p>}
              <button className="city-line" onClick={() => setSchedule(true)}>
                Расписание
                <ChevronRight />
              </button>
              {activity && (
                <button className="city-line" onClick={() => setSchedule(true)}>
                  {isCall ? <Megaphone /> : <Clock3 />}
                  <span>
                    {isCall ? "Клич · " : ""}
                    {showWhen(activity)}
                  </span>
                  <small>
                    {activity.count} из {activity.capacity}
                  </small>
                </button>
              )}
            </>
          )}
          {field && activity && (
            <>
              {!demo && (
                <p>{[spaces.length > 1 && space?.name, activity.title].filter(Boolean).join(" · ")}</p>
              )}
              <div className="city-people">
                <span aria-hidden="true">
                  {Array.from({ length: Math.min(activity.count, 3) }, (_, i) => (
                    <Portrait key={i} team={i % 2} index={i} />
                  ))}
                </span>
                <b>
                  {activity.count} из {activity.capacity}
                </b>
                <small>
                  {activity.cost || (activity.price ? activity.price + " ₴ с игрока" : "Бесплатно")}
                </small>
              </div>
            </>
          )}
          {field && !eventId && !activity && <p>{space?.name || spot.address} · Пока нет сборов</p>}
          {field && events.length > 1 && activity && !(demo && activity.live) && (
            <button className="city-line" onClick={() => setSchedule(true)}>
              Другие встречи
              <ChevronRight />
            </button>
          )}
          {field && actions}
        </div>
        {missing ? (
          <button className="city-action" onClick={() => setSchedule(true)}>
            Расписание
            <ChevronRight />
          </button>
        ) : !field ? (
          <button
            className="city-action"
            onClick={() => change({ field: "1", space: sid || "", event: activity?.id || "" })}
          >
            На поле <ArrowRight />
          </button>
        ) : activity ? (
          <button className="city-action" onClick={openActivity}>
            {isCall
              ? "Открыть клич"
              : activity.live
                ? demo
                  ? "Расписание"
                  : "Открыть матч"
                : demo
                  ? isJoined
                    ? "Отменить запись"
                    : "Записаться"
                  : "Открыть игру"}
            {!demo && <ArrowRight />}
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
          {!events.length && <p>Нет предстоящих игр или кличей.</p>}
          {events.map((a) => (
            <button
              key={a.id}
              onClick={() => {
                setSchedule(false);
                change({ field: "1", event: a.id, space: sid || "" }, field);
              }}
            >
              {a.kind === "call" ? <Megaphone /> : <Clock3 />}
              <span>
                {a.title}
                <small>
                  {showWhen(a)} · {a.count} из {a.capacity}
                </small>
              </span>
              <ChevronRight />
            </button>
          ))}
          {site && openSchedule}
        </ModalSheet>
      )}</Presence>
      <Presence>{creating &&
        (me.data?.card && !me.data.limited && space ? (
          <CallForm
            key={sid}
            me={me.data}
            city={city}
            area=""
            pitch={{ city, venue: site.id, space: sid, name: v.name + " · " + space.name }}
            close={() => setCreating(false)}
            run={run}
            publish={(body) => run("/calls", body)}
          />
        ) : (
          <ModalSheet open className="city-sheet" title="Дать клич" onClose={() => setCreating(false)}>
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
