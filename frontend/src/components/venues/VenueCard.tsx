import { Presence, PreviewCard } from "../ui/Presence";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Images,
  Info,
  Map,
  MapPin,
  Star,
  UsersRound,
  Zap,
} from "lucide-react";
import { resolveMediaUrl } from "../../api/client";
import type { Detail } from "../../types/venues";
import { ModalSheet } from "../ui/ModalSheet";
import { cityLink, venueLink, venuePhotos, type Listing } from "./catalog";
import { money, schedule } from "./shared";

export function Photo({ url, alt = "" }: { url?: string; alt?: string }) {
  const [failed, setFailed] = useState<string>();
  return url && failed !== url ? (
    <img src={resolveMediaUrl(url)} loading="lazy" alt={alt} onError={() => setFailed(url)} />
  ) : (
    <span
      className="vn-turf"
      role={alt ? "img" : undefined}
      aria-label={alt ? "Фотография недоступна" : undefined}
      aria-hidden={!alt}
    >
      <svg viewBox="0 0 80 54" fill="none" stroke="currentColor" strokeWidth="1.6">
        <rect x="5" y="5" width="70" height="44" rx="2" />
        <path d="M40 5v44M5 16h12v22H5m70 0H63V16h12" />
        <circle cx="40" cy="27" r="8" />
      </svg>
    </span>
  );
}

export function VenueRow({
  listing,
  showCity,
  selected,
  starred,
  onPick,
}: {
  listing: Listing;
  showCity: boolean;
  selected: boolean;
  starred: boolean;
  onPick: () => void;
}) {
  const { item, fields } = listing;
  const s = fields[0]?.[1];
  const v = item.venue;
  return (
    <button className="games-row" onClick={onPick} aria-pressed={selected}>
      <span className="vn-thumb">
        <Photo url={s?.photos[0] || v.photos[0]} />
      </span>
      <span className="games-name">
        <b>
          {!item.manage && starred && <Star size={14} fill="currentColor" aria-label="В избранном" />}
          {v.name}
        </b>
        <small>{[showCity && v.city, v.address].filter(Boolean).join(" · ")}</small>
        <small>
          {[
            item.manage && "Управление",
            !item.manage && item.personal > 0 && "Мои брони · " + item.personal,
            !v.published && "Скрыто",
            !item.personal && !item.manage && s?.surface,
            !item.personal && !item.manage && s?.capacity && "до " + s.capacity + " чел.",
          ]
            .filter(Boolean)
            .join(" · ")}
        </small>
      </span>
      <span className="games-count">
        <strong>
          {s ? (fields.length > 1 ? "от " : "") + money(s.rate) + "/ч" : item.manage ? "Поля" : "Архив"}
        </strong>
        <small>
          {item.rating != null ? "★ " + item.rating.toFixed(1) : s ? "" : item.manage ? "добавить" : "брони"}
        </small>
      </span>
      <ChevronRight size={17} />
    </button>
  );
}

interface CardProps extends Listing {
  sid?: string;
  onSpace: (id: string) => void;
  starred: boolean;
  star: () => void;
  compact: boolean;
  close: () => void;
  about?: () => void;
  back?: string;
}
export function VenueCard({
  item,
  fields,
  sid,
  onSpace,
  starred,
  star,
  compact,
  close,
  about,
  back,
}: CardProps) {
  const [index, setIndex] = useState<number>();
  const v = item.venue;
  const s = fields.find(([id]) => id === sid)?.[1];
  const photos = venuePhotos(item, s);
  const num = index ?? 0;
  const gallery = index != null && photos.length > 0 && (
    <ModalSheet
      open
      key="gallery"
      className="games-sheet vn-gallery"
      title={s?.name || v.name}
      onClose={() => setIndex(undefined)}
    >
      <div className="vn-full">
        <Photo url={photos[num % photos.length]} alt={v.name + " · " + ((num % photos.length) + 1)} />
      </div>
      {photos.length > 1 && (
        <div className="games-buttons">
          <button
            className="games-secondary"
            aria-label="Предыдущее фото"
            onClick={() => setIndex((num + photos.length - 1) % photos.length)}
          >
            <ChevronLeft />
          </button>
          <span aria-live="polite">
            {(num % photos.length) + 1} / {photos.length}
          </span>
          <button
            className="games-secondary"
            aria-label="Следующее фото"
            onClick={() => setIndex((num + 1) % photos.length)}
          >
            <ChevronRight />
          </button>
        </div>
      )}
    </ModalSheet>
  );
  const card = (
    <PreviewCard className="games-preview vn-card">
      <div className="vn-identity">
        {!!photos.length && (
          <button className="vn-cover" onClick={() => setIndex(0)} aria-label="Смотреть фотографии">
            <Photo url={photos[0]} />
            <span>
              <Images size={15} />
              {photos.length}
            </span>
          </button>
        )}
        <div>
          <div className="games-meta">
            {!item.manage && <button
              aria-label={starred ? "Убрать из избранного" : "В избранное"}
              aria-pressed={starred}
              onClick={star}
            >
              <Star size={19} fill={starred ? "currentColor" : "none"} />
            </button>}
            {item.rating != null && (
              <span>
                ★ {item.rating.toFixed(1)} ({item.votes})
              </span>
            )}
            {item.manage && <span>Управление</span>}
            {(!v.published || (s && !s.published)) && <span>Скрыто</span>}
          </div>
          <h2>{v.name}</h2>
          <p>
            <MapPin size={15} />
            {v.city} · {v.address}
          </p>
        </div>
      </div>
      {fields.length > 1 && !about && (
        <div className="vn-fields">
          {fields.map(([id, space]) => (
            <button key={id} aria-pressed={sid === id} onClick={() => onSpace(id)}>
              {space.name}
            </button>
          ))}
        </div>
      )}
      {s && (
        <div className="vn-facts">
          {(about || fields.length === 1) && <b>{s.name}</b>}
          <span>
            <UsersRound size={16} />
            до {s.capacity}
          </span>
          {s.surface && <span>{s.surface}</span>}
          {s.size && <span>{s.size}</span>}
          {s.lights && (
            <span>
              <Zap size={15} />
              Свет
            </span>
          )}
          <strong>{money(s.rate)}/ч</strong>
        </div>
      )}
      {!s && !about && <p>Сейчас нет полей для бронирования.</p>}
      <div className="games-buttons">
        {about ? (
          <button className="games-action" onClick={about}>
            <Info size={19} />
            Об объекте
          </button>
        ) : (
          (s || item.manage) && (
            <Link
              className="games-action"
              state={{ back }}
              to={s ? venueLink(item.id, sid, false, item.manage) : venueLink(item.id) + "?tab=settings"}
            >
              <CalendarDays size={19} />
              {s ? "Расписание" : "Управление"}
            </Link>
          )
        )}
        {!about && (item.manage || !!item.personal) && (
          <Link className="games-secondary" state={{ back }} to={venueLink(item.id, sid, true, item.manage)}>
            {item.manage ? "Журнал броней" : "Брони · " + item.personal}
          </Link>
        )}
        {!item.manage && s?.published && v.published && (
          <Link
            className="games-route"
            to={cityLink(v.city, item, sid)}
            aria-label="На игровой карте"
            title="На игровой карте"
          >
            <Map size={21} />
          </Link>
        )}
      </div>
    </PreviewCard>
  );
  return (
    <>
      {compact ? (
        <Presence>{!gallery && (
          <ModalSheet open className="games-sheet games-picked" ariaLabel={v.name} onClose={close}>
            {card}
          </ModalSheet>
        )}</Presence>
      ) : card}
      <Presence>{gallery}</Presence>
    </>
  );
}

export function VenueInfo({ data, sid }: { data: Detail; sid?: string }) {
  const v = data.venue,
    s = sid && data.spaces[sid];
  return (
    <div className="vn-info">
      <p>
        {v.city} · {v.address}
      </p>
      {v.contact && <b>{v.contact}</b>}
      <a
        className="games-secondary"
        href={
          "https://www.openstreetmap.org/?mlat=" + v.lat + "&mlon=" + v.lng + "#map=17/" + v.lat + "/" + v.lng
        }
        target="_blank"
        rel="noreferrer"
      >
        Маршрут на карте ↗
      </a>
      {[v, ...(s ? [s] : [])].map((place, i) => (
        <section key={i}>
          <h3>{i ? place.name : "Об объекте"}</h3>
          {i === 1 && s && (
            <p>{[s.surface, s.size, s.lights && "Освещение", s.equipment].filter(Boolean).join(" · ")}</p>
          )}
          {place.description && <p>{place.description}</p>}
          {place.amenities && <p>{place.amenities}</p>}
          {place.hours.map((h, j) => (
            <p key={j}>{schedule(h)}</p>
          ))}
          {!!place.holidays.length && <p>Выходные · {place.holidays.join(", ")}</p>}
          {place.rules && <p>{place.rules}</p>}
        </section>
      ))}
      <h3>Отзывы {data.rating != null && "· ★ " + data.rating.toFixed(1) + " (" + data.votes + ")"}</h3>
      {!data.reviews.length && <p>Отзывов пока нет.</p>}
      {data.reviews.map((r, i) => (
        <p key={i}>
          {r.space && data.spaces[r.space]?.name} · {r.stars} ★ · {r.text}
        </p>
      ))}
    </div>
  );
}
