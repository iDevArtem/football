import { PreviewCard } from "../ui/Presence";
import {
  BadgeCheck,
  ChevronRight,
  CalendarDays,
  MapPin,
  Clock3,
  UsersRound,
  FileText,
  Ticket,
} from "lucide-react";
import { date } from "../community/shared";
import { clock, when } from "../venues/shared";
import { categories, formats, price } from "./shared";
import { states, statuses } from "./Lessons";
import { status } from "./Services";
import { coachCategories, type Entry } from "./catalog";
import type { Lesson } from "../../types/training";

function enrollment(x: Lesson) {
  if (x.my?.state === "reserve") return "Резерв" + (x.position ? " №" + x.position : "");
  if (x.state !== "open") return statuses[x.state];
  if (x.my && x.my.state !== "left") return states[x.my.state];
  if (x.mine) return "Веду занятие";
  if (x.invited) return "Приглашение";
  return x.count >= x.capacity ? "В резерв" : x.count + " из " + x.capacity;
}

function Initials({ name }: { name: string }) {
  const letters = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((v) => v[0])
    .join("")
    .toUpperCase();
  return (
    <span className="tr-initials" data-color={name.charCodeAt(0) % 4} aria-hidden="true">
      {letters}
    </span>
  );
}

export function TrainingRow({
  entry,
  selected,
  pick,
}: {
  entry: Entry;
  selected: boolean;
  pick: () => void;
}) {
  const content = () => {
    if (entry.kind === "offer") {
      const x = entry.row;
      return (
        <>
          <Initials name={x.provider.name} />
          <span className="games-name">
            <b>
              {x.provider.name}{" "}
              {x.verified && <BadgeCheck size={16} aria-label="Квалификация подтверждена" />}
            </b>
            <small>{x.title}</small>
            <small>
              {x.city} · {x.place}
            </small>
          </span>
          <span className="games-count">
            <strong>{price(x.price)}</strong>
            <small>{x.duration} мин</small>
            {x.rating != null && <small>★ {x.rating}</small>}
          </span>
        </>
      );
    }
    if (entry.kind === "order") {
      const x = entry.row;
      return (
        <>
          <span className="games-hour">
            <time>
              {new Date(x.start).toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" })}
            </time>
            <small>{x.terms.duration} мин</small>
          </span>
          <span className="games-name">
            <b>{x.terms.title}</b>
            <small>{x.mine ? x.customer : x.provider.name}</small>
            <small>{status[x.state]}</small>
          </span>
          <span className="games-count">
            <strong>{price(x.terms.price)}</strong>
            <small>{coachCategories.includes(x.terms.category) ? "Занятие" : "Заказ"}</small>
          </span>
        </>
      );
    }
    const x = entry.row;
    return (
      <>
        <span className="games-hour">
          <time>{clock(x.start, x.zone)}</time>
          <small>{x.duration} мин</small>
        </span>
        <span className="games-name">
          <b>{x.title}</b>
          <small>{x.host}</small>
          <small>{x.place}</small>
        </span>
        <span className="games-count" data-tone={x.my?.state === "reserve" ? "reserve" : ""}>
          <strong>{enrollment(x)}</strong>
          <small>{price(x.price)}</small>
        </span>
      </>
    );
  };
  return (
    <button className="games-row" aria-pressed={selected} onClick={pick}>
      {content()}
      <ChevronRight size={17} />
    </button>
  );
}

export function TrainingPreview({ entry, open }: { entry: Entry; open: () => void }) {
  if (entry.kind === "offer") {
    const x = entry.row;
    return (
      <PreviewCard className="games-preview tr-preview">
        <div className="tr-person">
          <Initials name={x.provider.name} />
          <div>
            <div className="games-meta">
              {categories[x.category]}
              {x.verified && <BadgeCheck aria-label="Квалификация подтверждена" size={19} />}
              {x.rating != null && <span>★ {x.rating}</span>}
            </div>
            <h2>{x.provider.name}</h2>
          </div>
        </div>
        <b>{x.title}</b>
        <p>
          <MapPin size={16} />
          {x.city} · {x.place}
        </p>
        <div className="tr-line">
          <Clock3 size={17} />
          {x.duration} мин <strong>{price(x.price)}</strong>
        </div>
        {x.slots.length > 0 && <p>Ближайшее время · {date(x.slots[0])}</p>}
        <button className="games-action" onClick={open}>
          {x.mine ? "Моя услуга" : x.slots.length ? "Время и запись" : "Об услуге"}
          <ChevronRight size={18} />
        </button>
      </PreviewCard>
    );
  }
  if (entry.kind === "order") {
    const x = entry.row;
    return (
      <PreviewCard className="games-preview tr-preview">
        <div className="games-meta">
          <Ticket size={19} />
          {status[x.state]}
        </div>
        <h2>{x.terms.title}</h2>
        <p>{x.mine ? "Заказчик · " + x.customer : x.provider.name}</p>
        <p>
          <CalendarDays size={17} />
          {date(x.start)} · {x.terms.duration} мин
        </p>
        <div className="tr-line">
          {x.terms.place}
          <strong>{price(x.terms.price)}</strong>
        </div>
        <button className="games-action" onClick={open}>
          Открыть заказ
          <ChevronRight size={18} />
        </button>
      </PreviewCard>
    );
  }
  const x = entry.row;
  return (
    <PreviewCard className="games-preview tr-preview">
      <div className="games-meta">
        <UsersRound size={18} />
        {formats[x.format]} · {statuses[x.state]}
      </div>
      <h2>{x.title}</h2>
      <p>
        <CalendarDays size={17} />
        {when(x.start, x.zone)} · {x.duration} мин
      </p>
      <p>
        <MapPin size={17} />
        {x.city} · {x.place}
      </p>
      <div className="tr-line">
        {x.host}
        <strong>{price(x.price)}</strong>
      </div>
      <div className="tr-line">
        <span className="tr-track">
          <i style={{ width: Math.min(100, (100 * x.count) / x.capacity) + "%" }} />
        </span>
        <small>
          {x.count} из {x.capacity} · Резерв {x.reserve}
        </small>
      </div>
      <button className="games-action" onClick={open}>
        <FileText size={18} />
        {x.mine ? "Управлять занятием" : x.my || !x.can_join ? "Открыть занятие" : "Программа и запись"}
      </button>
    </PreviewCard>
  );
}
