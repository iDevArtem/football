import { useState } from "react";
import { ChevronDown, SlidersHorizontal } from "lucide-react";
import { CityPicker } from "../ui/CityPicker";
import type { Me } from "../../types/community";
import { levels } from "../../types/football";
import { local } from "../../utils/localTime";
import { ModalSheet } from "../ui/ModalSheet";
import { days, filters, playerFilters, interval, type searchQuery } from "./feed";
import { Pick, positions, stamp, val } from "./shared";

type Selection = ReturnType<typeof searchQuery>;
type Change = (values: Record<string, string>) => void;
export type FilterPanel = "city" | "dates" | "filters";

export function FeedFilters({
  value,
  open,
  tab,
}: {
  value: Selection & { mine: boolean; following: boolean };
  open: (panel: FilterPanel) => void;
  tab: (next: "all" | "following" | "mine") => void;
}) {
  const { dates, mine, following, query } = value;
  const scope = mine ? "mine" : following ? "following" : "all";
  return (
    <>
      <header className="games-heading">
        <h1>Поле</h1>
        <button onClick={() => open("dates")} aria-haspopup="dialog">
          {days[dates.day]}
          <ChevronDown size={16} />
        </button>
        <button
          className="games-adjust"
          data-active={filters.some((key) => query.has(key))}
          aria-label="Фильтры поля"
          aria-haspopup="dialog"
          onClick={() => open("filters")}
        >
          <SlidersHorizontal size={20} />
        </button>
      </header>
      <nav className="games-tabs" aria-label="Поле">
        <button aria-pressed={scope === "all"} onClick={() => tab("all")}>
          Все
        </button>
        <button aria-pressed={following} onClick={() => tab("following")}>
          Подписки
        </button>
        <button aria-pressed={mine} onClick={() => tab("mine")}>
          Мои игры и поиск
        </button>
      </nav>
    </>
  );
}

function Dates({
  dates,
  change,
  players,
}: {
  dates: Selection["dates"];
  change: Change;
  players: boolean;
}) {
  const [custom, setCustom] = useState(dates.day === "interval");
  const [error, setError] = useState("");
  return (
    <>
      <div
        className="games-days"
        role="group"
        aria-label={players ? "Когда свободен игрок" : "Когда играем"}
      >
        {Object.entries(days).map(([key, label]) => (
          <button
            key={key}
            aria-pressed={custom ? key === "interval" : dates.day === key}
            onClick={() =>
              key === "interval"
                ? setCustom(true)
                : change({ day: key === "all" ? "" : key, start: "", end: "" })
            }
          >
            {label}
          </button>
        ))}
      </div>
      {custom && (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            const start = stamp(data, "start"),
              end = stamp(data, "end");
            if (!interval(start, end)) return setError("Конец интервала должен быть позже начала.");
            change({ day: "", start: String(start), end: String(end) });
          }}
        >
          <label>
            С<input name="start" type="datetime-local" required defaultValue={local(dates.start)} />
          </label>
          <label>
            До
            <input name="end" type="datetime-local" required defaultValue={local(dates.end)} />
          </label>
          {error && <p role="alert">{error}</p>}
          <button className="games-action">{players ? "Найти игроков" : "Показать на поле"}</button>
        </form>
      )}
    </>
  );
}

export function FeedFilterSheet({
  panel,
  value,
  close,
  change,
  me,
  players = false,
}: {
  players?: boolean;
  panel: FilterPanel;
  value: Selection;
  close: () => void;
  change: Change;
  me: Me;
}) {
  const { query, city, dates } = value;
  const fields = players ? playerFilters : filters;
  const title = {
    dates: players ? "Доступность" : "Когда играем",
    city: "Выберите город",
    filters: players ? "Фильтры игроков" : "Фильтры поля",
  }[panel];
  return (
    <ModalSheet open onClose={close} title={title} className="games-sheet calls-sheet">
      {panel === "city" ? (
        <CityPicker
          city={city}
          suggested={[me.card?.city, me.city]}
          onPick={(city) => change({ city, area: "" })}
        />
      ) : panel === "dates" ? (
        <>
          {players && (
            <p>
              Ищем тех, кто свободен хотя бы часть этого времени. Точное расписание видит только игрок.
            </p>
          )}
          <Dates dates={dates} change={change} players={players} />
        </>
      ) : (
        <form
          onSubmit={(e) => {
            e.preventDefault();
            const data = new FormData(e.currentTarget);
            change(Object.fromEntries(fields.map((key) => [key, val(data, key)])));
          }}
        >
          <label>
            Район
            <input
              name="area"
              defaultValue={query.get("area") || ""}
              maxLength={64}
              placeholder="Любой район"
            />
          </label>
          <div className="calls-pair">
            <Pick title="Позиция" name="position" items={positions} initial={query.get("position")} />
            <Pick title="Уровень" name="level" items={levels} initial={query.get("level")} />
          </div>
          <Pick
            title="Клуб"
            name="club"
            items={Object.fromEntries(me.clubs.map((c) => [c.id, c.name]))}
            initial={query.get("club")}
          />
          {!players && (
            <label className="games-switch">
              <input type="checkbox" name="free" value="1" defaultChecked={query.has("free")} />
              Только игры со свободными местами
            </label>
          )}
          {!players && (
            <label>
              Бюджет до, ₴
              <input
                name="budget"
                type="number"
                inputMode="numeric"
                min={0}
                defaultValue={query.get("budget") || ""}
                placeholder="0 — бесплатно"
              />
            </label>
          )}
          <div className="games-buttons">
            <button
              type="button"
              className="games-secondary"
              onClick={() => change(Object.fromEntries(fields.map((key) => [key, ""])))}
            >
              Сбросить
            </button>
            <button className="games-action">Применить</button>
          </div>
        </form>
      )}
    </ModalSheet>
  );
}
