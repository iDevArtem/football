import { useState } from "react";
import { CalendarDays, Check, ChevronDown, MapPin, Search, SlidersHorizontal } from "lucide-react";
import { ALL_CITIES } from "../../hooks/useCityFilter";
import { ModalSheet } from "../ui/ModalSheet";
import { HOME_DATE_TABS } from "./homeUtils";
import { defaultKind, scopes, type Filters, type Scope } from "./schedule";

function kindLabel(kind: Filters["kind"]) {
  return kind === "training" ? "Тренировки" : kind === "match" ? "Игры" : "Все встречи";
}

type Props = { value: Filters; change: (value: Partial<Filters>) => void };
export function MatchFilters({
  value,
  change,
  open,
  archive,
}: Props & { open: (panel: "dates" | "filters") => void; archive?: boolean }) {
  const current = HOME_DATE_TABS.find((t) => t.key === value.day);
  const changedKind = value.kind !== defaultKind(value.scope);
  const active = changedKind || value.free || !!value.search || value.day !== "all";
  return (
    <>
      <header className="games-heading">
        <h1>{archive ? "История" : value.scope === "my" ? "Мои игры" : value.scope === "live" ? "LIVE" : "Поле"}</h1>
        {!archive && <button className="games-dates" onClick={() => open("dates")} aria-haspopup="dialog">
          <CalendarDays size={17} />
          {current.label}
          <ChevronDown size={15} />
        </button>}
        <button
          className="games-adjust"
          data-active={active}
          onClick={() => open("filters")}
          aria-haspopup="dialog"
          aria-label="Фильтры игр"
        >
          <SlidersHorizontal size={19} />
        </button>
      </header>
      <nav className="games-tabs" aria-label="Расписание">
        {(Object.keys(scopes) as Scope[]).filter(scope => scope !== "live").map((scope) => (
          <button
            key={scope}
            aria-pressed={scope === value.scope}
            onClick={() =>
              change({
                scope,
                free: scope === "upcoming" || scope === "my" ? value.free : false,
                day: scope === value.scope ? value.day : "all",
              })
            }
          >
            {scopes[scope]}
          </button>
        ))}
      </nav>
      {(changedKind || value.free || value.search) && (
        <div className="games-tags">
          {changedKind && <button onClick={() => change({ kind: defaultKind(value.scope) })}>
            {kindLabel(value.kind)} ×
          </button>}
          {value.free && <button onClick={() => change({ free: false })}>Есть места ×</button>}
          {value.search && <button onClick={() => change({ search: "" })}>{value.search} ×</button>}
        </div>
      )}
    </>
  );
}

function DateOptions({ day, choose }: { day: Filters["day"]; choose: (value: Filters["day"]) => void }) {
  return (
    <div className="games-days" role="group" aria-label="Дата игры">
      {HOME_DATE_TABS.map((t) => (
        <button key={t.key} type="button" aria-pressed={t.key === day} onClick={() => choose(t.key)}>
          {t.label}
        </button>
      ))}
    </div>
  );
}

export function GamesFilterSheet({
  value,
  change,
  cities,
  panel,
  archive,
  close,
}: Props & { archive?: boolean; cities: string[]; panel: "dates" | "filters" | "city"; close: () => void }) {
  const [draft, setDraft] = useState(value);
  const [query, setQuery] = useState("");
  function submit(patch: Partial<Filters>) {
    change(patch);
    close();
  }
  const cityOnly = panel === "city";
  if (panel === "dates")
    return (
      <ModalSheet open onClose={close} className="games-sheet" title="Дата игры">
        <DateOptions day={value.day} choose={(day) => submit({ day })} />
      </ModalSheet>
    );
  return (
    <ModalSheet
      open
      onClose={close}
      className="games-sheet"
      title={cityOnly ? "Выберите город" : "Фильтры игр"}
    >
      {cityOnly ? (
        <>
          <label className="games-search">
            <Search size={20} />
            <input
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Найти город"
              aria-label="Найти город"
            />
          </label>
          <div className="games-cities">
            {cities
              .filter((c) => c.toLowerCase().includes(query.trim().toLowerCase()))
              .map((c) => (
                <button key={c} onClick={() => submit({ city: c === ALL_CITIES ? "" : c })}>
                  <MapPin size={19} />
                  {c}
                  {(value.city || ALL_CITIES) === c && <Check size={18} />}
                </button>
              ))}
            {!cities.some((c) => c.toLowerCase().includes(query.trim().toLowerCase())) && (
              <p>Нет такого города в списке игр</p>
            )}
          </div>
        </>
      ) : (
        <form
          className="games-filter-form"
          onSubmit={(e) => {
            e.preventDefault();
            submit({ ...draft, search: draft.search.trim() });
          }}
        >
          <label className="games-search">
            <Search size={20} />
            <input
              type="search"
              value={draft.search}
              onChange={(e) => setDraft({ ...draft, search: e.target.value })}
              maxLength={80}
              placeholder={draft.kind === "training" ? "Тренер, поле, клуб" : "Игра, поле, клуб"}
              aria-label="Поиск игр"
            />
          </label>
          <label className="games-search">
            <MapPin size={20} />
            <select
              aria-label="Город"
              value={draft.city || ALL_CITIES}
              onChange={(e) =>
                setDraft({ ...draft, city: e.target.value === ALL_CITIES ? "" : e.target.value })
              }
            >
              {cities.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </select>
            <ChevronDown size={18} />
          </label>
          {!archive && <DateOptions day={draft.day} choose={(day) => setDraft({ ...draft, day })} />}
          {["upcoming", "my"].includes(value.scope) && (
            <label className="games-switch">
              Есть свободные места
              <input
                type="checkbox"
                checked={draft.free}
                onChange={(e) => setDraft({ ...draft, free: e.target.checked })}
              />
            </label>
          )}
          <button className="games-action">Показать</button>
          <div className="games-filter-tools">
            {value.scope !== "live" && (
              <label>
                {kindLabel(draft.kind)}
                <ChevronDown size={15} />
                <select aria-label="Тип встречи" value={draft.kind ?? "all"} onChange={(e) => {
                  const kind = e.target.value;
                  setDraft({ ...draft, kind: kind === "match" || kind === "training" ? kind : undefined });
                }}>
                  <option value="match">Игры</option>
                  <option value="training">Тренировки</option>
                  <option value="all">Все встречи</option>
                </select>
              </label>
            )}
            <button type="button" aria-label="Сбросить фильтры"
              onClick={() => submit({ kind: defaultKind(value.scope), city: "", day: "all", free: false, search: "" })}>
              Сбросить
            </button>
          </div>
        </form>
      )}
    </ModalSheet>
  );
}
