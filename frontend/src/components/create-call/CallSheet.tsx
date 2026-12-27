import { useState } from "react";
import { CalendarDays, Clock3, Link2, MapPin, Users } from "lucide-react";
import { levels } from "../../types/football";
import { local } from "../../utils/localTime";
import { date, positions } from "../community/shared";
import { ModalSheet } from "../ui/ModalSheet";
import { clock, dayLabel, type Panel } from "./CallSteps";
import {
  areaError,
  linkGame,
  momentError,
  startTime,
  type Audience,
  type Draft,
  type Patch,
} from "./draft";

function Area({ d, save, demo }: { d: Draft; save: Patch; demo: boolean }) {
  const [city, setCity] = useState(d.city);
  const [area, setArea] = useState(d.area);
  const [error, setError] = useState("");
  return (
    <form
      className="lv cc-options"
      noValidate
      onSubmit={(e) => {
        e.preventDefault();
        const error = areaError(city, area);
        if (error) return setError(error);
        save({ city: city.trim(), area: area.trim() });
      }}
    >
      <label>
        Город
        <input
          name="city"
          value={city}
          readOnly={demo}
          maxLength={64}
          required
          onChange={(e) => setCity(e.target.value)}
        />
      </label>
      <label>
        Район
        <input
          name="area"
          value={area}
          maxLength={64}
          required
          onChange={(e) => setArea(e.target.value)}
        />
      </label>
      <p>Укажите район без точного адреса и координат.</p>
      {d.pitch && city.trim().toLowerCase() !== d.pitch.city.trim().toLowerCase() && (
        <p>При смене города площадка отвяжется.</p>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="main-action">Готово</button>
    </form>
  );
}

function Moment({ d, field, save }: { d: Draft; field: "end" | "expires"; save: Patch }) {
  const ending = field === "end";
  const [value, setValue] = useState(d[field]);
  const [error, setError] = useState("");
  const start = startTime(d);
  return (
    <form
      className="lv cc-options"
      onSubmit={(e) => {
        e.preventDefault();
        const message = momentError(field, { ...d, [field]: value });
        if (message) return setError(message);
        save({ [field]: value });
      }}
    >
      <label>
        Дата и время
        <input
          type="datetime-local"
          name={field}
          value={value}
          required
          min={local(Date.now())}
          onChange={(e) => {
            setValue(e.target.value);
            setError("");
          }}
        />
      </label>
      {Number.isFinite(start) && (
        <div className="prep-row">
          {(ending ? [60, 90, 120] : [-60, -30, 0]).map((offset) => {
            const time = local(start + offset * 60000);
            return (
              <button
                key={offset}
                type="button"
                aria-pressed={value === time}
                disabled={start + offset * 60000 <= Date.now()}
                onClick={() => {
                  setValue(time);
                  setError("");
                }}
              >
                {ending ? offset + " мин" : offset ? "За " + -offset + " мин" : "К началу"}
              </button>
            );
          })}
        </div>
      )}
      {error && <p role="alert">{error}</p>}
      <button className="main-action">Готово</button>
    </form>
  );
}

function Filters({ d, save }: { d: Draft; save: Patch }) {
  const [level, setLevel] = useState(d.level);
  const [position, setPosition] = useState(d.position);
  return (
    <form
      className="lv cc-options"
      onSubmit={(e) => {
        e.preventDefault();
        save({ level, position });
      }}
    >
      <label>
        Уровень
        <select name="level" value={level} onChange={(e) => setLevel(e.target.value)}>
          <option value="">Любой уровень</option>
          {Object.entries(levels).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <label>
        Позиция
        <select name="position" value={position} onChange={(e) => setPosition(e.target.value)}>
          <option value="">Любая позиция</option>
          {Object.entries(positions).map(([key, label]) => (
            <option key={key} value={key}>
              {label}
            </option>
          ))}
        </select>
      </label>
      <button className="main-action">Готово</button>
    </form>
  );
}

const titles = {
  filters: "Уровень и позиция",
  game: "Связать с игрой",
  place: "Город и район",
  end: "Окончание встречи",
  expires: "Отклики до",
  review: "Перед публикацией",
};
export function CallSheet({
  panel,
  me,
  d,
  update,
  demo,
  close,
}: {
  d: Draft;
  update: Patch;
  demo: boolean;
  panel: Panel;
  me: Audience;
  close: () => void;
}) {
  function save(changes: Partial<Draft>) {
    update(changes);
    close();
  }
  return (
    <ModalSheet open title={titles[panel]} onClose={close}>
      {panel === "game" && (
        <div className="lv cg-options cc-options">
          <p>Время возьмём из матча. Игроки подтвердят запись отдельно.</p>
          <button aria-pressed={!d.game} onClick={() => save(linkGame())}>
            Без привязки к игре
          </button>
          {!me.games.length && <p>Пока нет игр, с которыми можно связать клич.</p>}
          {me.games.map((g) => (
            <button key={g.id} aria-pressed={d.game?.id === g.id} onClick={() => save(linkGame(g))}>
              <Link2 />
              <span>
                {g.title}
                <small>
                  {date(g.start)} · {g.duration} мин{g.reserve ? " · Резерв" : ""}
                </small>
              </span>
            </button>
          ))}
        </div>
      )}
      {panel === "filters" && <Filters d={d} save={save} />}
      {panel === "place" && <Area d={d} save={save} demo={demo} />}
      {(panel === "end" || panel === "expires") && <Moment d={d} field={panel} save={save} />}
      {panel === "review" && (
        <div className="cg-review">
          <b>{d.description}</b>
          <p>
            {me.clubs.find((c) => c.id === d.club)?.name ||
              (demo ? "Только в демо" : me.wide ? "Все игроки города" : "Выберите клуб")}
          </p>
          {d.game && (
            <div>
              <Link2 />
              {d.game.title}
            </div>
          )}
          <div>
            <MapPin />
            {[d.city, d.area, d.pitch?.name].filter(Boolean).join(" · ")}
          </div>
          <div>
            <CalendarDays />
            {dayLabel(d.day)} · {d.time}–{clock(d.end, d.day)}
          </div>
          <div>
            <Clock3 />
            Отклики до {date(Date.parse(d.expires))}
          </div>
          <div>
            <Users />
            Мест · {d.places} · {levels[d.level] || "Любой уровень"} ·{" "}
            {positions[d.position] || "Любая позиция"}
          </div>
          <p>
            {d.price.trim() === ""
              ? "Укажите взнос"
              : Number(d.price)
                ? d.price + " ₴ с человека · платит " + (d.payer === "player" ? "игрок" : "организатор")
                : "Бесплатно"}
          </p>
          <button className="main-action" onClick={close}>
            Вернуться к условиям
          </button>
        </div>
      )}
    </ModalSheet>
  );
}
