import { useState } from "react";
import { SlidersHorizontal } from "lucide-react";
import { defaults, type Filters, type Day } from "./yardFeed";
import type { YardEvent } from "./yardSchedule";
import { getMatchVenue } from "./homeUtils";

export function DayTabs({
  day,
  choose,
  filters,
  set,
  open,
}: {
  day: Day;
  choose: (day: Day) => void;
  filters: Filters;
  set: (f: Filters) => void;
  open: () => void;
}) {
  const labels = {
    after: filters.after && "С " + filters.after,
    format: filters.format && filters.format + "×" + filters.format,
    free: filters.free && "Есть места",
    pitch: filters.pitch && "Поле",
  };
  const keys = (Object.keys(labels) as (keyof Filters)[]).filter((k) => labels[k]);
  return (
    <div className="hp-tabs">
      <div>
        {["Сегодня", "Завтра", "Все даты"].map((title, i) => (
          <button key={i} aria-pressed={day === i} onClick={() => choose(i as Day)}>
            {title}
          </button>
        ))}
      </div>
      <button aria-label="Фильтры" aria-pressed={!!keys.length} onClick={open}>
        <SlidersHorizontal size={21} />
      </button>
      {!!keys.length && (
        <section>
          {keys.map((k) => (
            <button
              aria-label={"Убрать " + labels[k]}
              key={k}
              onClick={() => set({ ...filters, [k]: defaults[k] })}
            >
              {labels[k]} ×
            </button>
          ))}
          {keys.length > 1 && (
            <button className="hp-reset" onClick={() => set(defaults)}>
              Сбросить
            </button>
          )}
        </section>
      )}
    </div>
  );
}
export function YardFilters({
  filters,
  events,
  count,
  apply,
  fields,
}: {
  filters: Filters;
  events: YardEvent[];
  count: (f: Filters) => number;
  apply: (f: Filters) => void;
  fields: () => void;
}) {
  const [f, set] = useState(filters);
  const venues = Array.from(new Map(events.filter((e) => e.pitch).map((e) => [e.pitch, e.game])));
  return (
    <div className="hp-filters">
      <b>Начало</b>
      <div>
        {["", "19:00"].map((t) => (
          <button key={t} aria-pressed={f.after === t} onClick={() => set({ ...f, after: t })}>
            {t ? "С " + t : "Весь день"}
          </button>
        ))}
      </div>
      <b>Формат игры</b>
      <div>
        {[0, 5, 6, 7].map((n) => (
          <button key={n} aria-pressed={f.format === n} onClick={() => set({ ...f, format: n })}>
            {n ? n + "×" + n : "Любой"}
          </button>
        ))}
      </div>
      <button role="switch" aria-checked={f.free} onClick={() => set({ ...f, free: !f.free })}>
        Только со свободными местами
        <i className="hp-switch" />
      </button>
      <details>
        <summary>Своё время и площадка</summary>
        <label>
          С <input type="time" value={f.after} onChange={(e) => set({ ...f, after: e.target.value })} />
        </label>
        <select aria-label="Поле" value={f.pitch} onChange={(e) => set({ ...f, pitch: e.target.value })}>
          <option value="">Все поля</option>
          {venues.map(([key, g]) => (
            <option key={key} value={key}>
              {getMatchVenue(g)} {g.location?.address}
            </option>
          ))}
        </select>
        {venues.length > 0 && <button onClick={fields}>Расписание площадок</button>}
      </details>
      <footer>
        <button className="fb-secondary" onClick={() => set(defaults)}>
          Сбросить
        </button>
        <button className="fb-primary" onClick={() => apply(f)}>
          Показать · {count(f)}
        </button>
      </footer>
    </div>
  );
}
