import { Link } from "react-router-dom";
import { Archive, SlidersHorizontal } from "lucide-react";
import { HOME_DATE_TABS, type HomeDateFilter } from "./homeUtils";

export type HomeMatchScope = "all" | "my";

export interface MatchFiltersProps {
  dayFilter: HomeDateFilter;
  onDayFilterChange: (next: HomeDateFilter) => void;
  hasActiveFilters: boolean;
  onOpenFilters: () => void;
  showScopeBar?: boolean;
  scope?: HomeMatchScope;
  onScopeChange?: (next: HomeMatchScope) => void;
  myGamesCount?: number;
}

export function MatchFilters({
  dayFilter,
  onDayFilterChange,
  hasActiveFilters,
  onOpenFilters,
  showScopeBar = false,
  scope = "all",
  onScopeChange,
  myGamesCount = 0,
}: MatchFiltersProps) {
  return (
    <>
      <div className="gm-bar">
        <h2>Матчи</h2>
        <div className="gm-tabs" role="tablist" aria-label="Фильтр по дате">
          {HOME_DATE_TABS.map((tab) => {
            const isSelected = dayFilter === tab.key;
            return (
              <button
                key={tab.key}
                type="button"
                role="tab"
                aria-selected={isSelected}
                aria-pressed={isSelected}
                onClick={() => onDayFilterChange(tab.key)}
              >
                {tab.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="gm-filter"
          aria-label="Фильтры матчей"
          title="Фильтры матчей"
          aria-pressed={hasActiveFilters}
          onClick={onOpenFilters}
        >
          <SlidersHorizontal
            size={21}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
        </button>
      </div>

      {showScopeBar && onScopeChange ? (
        <div className="gm-scope-row">
          <div className="gm-scope-pills" role="tablist" aria-label="Раздел матчей">
            <button
              type="button"
              role="tab"
              aria-selected={scope === "all"}
              className={`gm-scope-pill${scope === "all" ? " is-active" : ""}`}
              onClick={() => onScopeChange("all")}
            >
              Все
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={scope === "my"}
              className={`gm-scope-pill${scope === "my" ? " is-active" : ""}`}
              onClick={() => onScopeChange("my")}
            >
              Мои{myGamesCount > 0 ? ` · ${myGamesCount}` : ""}
            </button>
          </div>

          <Link to="/cabinet/games/history" className="gm-history-link">
            <Archive size={16} strokeWidth={1.9} className="i" aria-hidden="true" />
            <span>История</span>
          </Link>
        </div>
      ) : null}
    </>
  );
}
