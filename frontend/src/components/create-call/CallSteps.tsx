import { Link } from "react-router-dom";
import {
  CalendarDays,
  ChevronDown,
  ChevronRight,
  Clock3,
  Goal,
  MapPin,
  Shirt,
  Users,
  X,
} from "lucide-react";
import { levels } from "../../types/football";
import { formatPreviewDate, getDefaultGameDate } from "../../utils/createGame";
import { local } from "../../utils/localTime";
import { positions, type Run } from "../community/shared";
import { CallAccess } from "../community/CallAccess";
import { NumberStepper } from "../create-game/NumberStepper";
import { CreationArt } from "../create-game/CreationArt";
import { reschedule, searchExamples, type Audience, type Draft, type Patch } from "./draft";
import { goals, headline } from "../community/callLabel";

export function dayLabel(day: string) {
  if (day === local(Date.now()).slice(0, 10)) return "Сегодня";
  if (day === getDefaultGameDate()) return "Завтра";
  return formatPreviewDate(day);
}
export function clock(value: string, day: string) {
  if (!value) return "Указать";
  const [date, time] = value.split("T");
  return date === day ? time : date.slice(8) + "." + date.slice(5, 7) + " · " + time;
}

export function CallArt({ d }: { d: Draft }) {
  return <CreationArt step="call" speech={<b>{headline(d)}</b>} />;
}

export type Panel = "filters" | "place" | "end" | "expires" | "review";
type Props = { d: Draft; update: Patch; open: (p: Panel) => void; demo: boolean };

export function Target({ d, update }: Props) {
  const Icon = d.intent === "team" ? Users : Goal;
  return (
    <>
      <label className="cg-control cc-choice">
        <Icon />
        <select
          name="intent"
          aria-label="Цель поиска"
          value={d.intent}
          onChange={(e) => {
            const intent = e.target.value;
            update({ intent, ...(d.description === searchExamples[d.intent] && { description: searchExamples[intent] }) });
          }}
        >
          {Object.entries(goals).filter(([key]) => key in searchExamples).map(([key, labels]) => (
            <option key={key} value={key}>
              {key === "play" ? "Игру" : labels[d.direction === "seek" ? 0 : 1]}
            </option>
          ))}
        </select>
        <ChevronDown />
      </label>
      <div className="cg-step-row">
        <span>Сколько нас</span>
        <NumberStepper
          label="Сколько мест"
          name="places"
          min={1}
          max={60}
          value={d.places}
          onChange={(places) => update({ places })}
        />
      </div>
      <div className="cc-description">
        <textarea
          name="description"
          aria-label="Комментарий"
          aria-describedby="cc-hint"
          rows={2}
          required
          minLength={2}
          maxLength={280}
          placeholder="Например, сыграю в воротах после работы"
          value={d.description}
          onChange={(e) => update({ description: e.target.value })}
        />
        <small id="cc-hint">
          Без контактов, ссылок и адресов. <span>{d.description.length}/280</span>
        </small>
      </div>
      {d.pitch ? (
        <button
          type="button"
          className="cg-line cc-link"
          aria-label={"Убрать площадку " + d.pitch.name}
          onClick={() => update({ pitch: undefined })}
        >
          <MapPin />
          <span>{d.pitch.name}</span>
          <X />
        </button>
      ) : null}
    </>
  );
}

export function Schedule({ d, update, open }: Props) {
  return (
    <>
      <button
        className="cc-choice"
        type="button"
        aria-label="Город и район"
        onClick={() => open("place")}
      >
        <MapPin />
        <span>{[d.city, d.area || "Указать район"].filter(Boolean).join(", ")}
          {d.pitch && <small>{d.pitch.name}</small>}
        </span>
        <ChevronRight />
      </button>
      <label className="cg-control cg-date">
        <CalendarDays />
        <span>{dayLabel(d.day)}</span>
        <ChevronDown />
        <input
          name="day"
          aria-label="Дата встречи"
          type="date"
          value={d.day}
          min={local(Date.now()).slice(0, 10)}
          onChange={(e) => update(reschedule(d, e.target.value, d.time))}
        />
      </label>
      <div className="cg-pair">
        <label>
          Начало
          <input
            name="start"
            type="time"
            required
            value={d.time}
            onChange={(e) => update(reschedule(d, d.day, e.target.value))}
          />
        </label>
        <div className="cg-block">
          <span>Конец</span>
          <button
            className="cc-choice"
            type="button"
            aria-label="Окончание встречи"
            onClick={() => open("end")}
          >
            {clock(d.end, d.day)}
            <ChevronDown />
          </button>
        </div>
      </div>
      <div className="cg-step-row">
        <span className="cg-note">
          <Clock3 />
          Поиск до
        </span>
        <button
          className="cc-choice"
          type="button"
          aria-label="Срок поиска"
          onClick={() => open("expires")}
        >
          {clock(d.expires, d.day)}
          <ChevronDown />
        </button>
      </div>
    </>
  );
}

export function AudiencePicker({
  d,
  me,
  update,
  verified,
  run,
  demo,
}: Props & { me: Audience; verified: boolean; run?: Run }) {
  return (
    <>
      <label className="cg-control cc-choice">
        <Users />
        <select
          name="club"
          value={d.club}
          aria-label="Кто увидит статус"
          disabled={demo}
          onChange={(e) => update({ club: e.target.value })}
        >
          <option disabled={!me.wide} value="">
            {demo ? "Только в демо" : me.wide ? "Все игроки города" : "Выберите клуб"}
          </option>
          {me.clubs
            .map((c) => (
              <option key={c.id} value={c.id}>
                {c.name}
              </option>
            ))}
        </select>
        {!demo && <ChevronDown />}
      </label>
      {!me.wide && (
        <>
          <small>Поиск по всему городу доступен с 18 лет. Вы можете выбрать свой клуб.</small>
          {me.age_missing && run && <CallAccess reason="age" run={run} className="cc-choice" />}
        </>
      )}
      {!d.club && !verified && me.wide && (
        <small>
          Для поиска по городу подтвердите email или привяжите Telegram в{" "}
          <Link to="/cabinet/profile?tab=account">профиле</Link>.
        </small>
      )}
    </>
  );
}

export function Terms({ d, update, open }: Props) {
  return (
    <>
      <button
        type="button"
        className="cc-choice cc-filters"
        aria-label="Уровень и позиция"
        onClick={() => open("filters")}
      >
        <Shirt />
        <span>
          {levels[d.level] || "Любой уровень"} · {positions[d.position] || "Любая позиция"}
        </span>
        <ChevronDown />
      </button>
      <div className="cg-pair">
        <label>
          Бюджет на игрока
          <span className="cg-control">
            <input
              name="price"
              inputMode="numeric"
              type="number"
              required
              min={0}
              max={100000}
              value={d.price}
              onChange={(e) => update({ price: e.target.value })}
            />
            <span>₴</span>
          </span>
        </label>
        <label>
          Платит
          <span className="cg-control">
            <select
              name="payer"
              value={d.payer}
              onChange={(e) => update({ payer: e.target.value === "player" ? "player" : "organizer" })}
            >
              <option value="player">Игрок</option>
              <option value="organizer">Организатор</option>
            </select>
            <ChevronDown />
          </span>
        </label>
      </div>
      <button
        className="cg-line"
        type="button"
        aria-label="Проверить условия"
        onClick={() => open("review")}
      >
        <MapPin />
        <span>
          {d.pitch?.name || d.area} · {d.time}–{clock(d.end, d.day)}
        </span>
        <ChevronRight />
      </button>
    </>
  );
}
