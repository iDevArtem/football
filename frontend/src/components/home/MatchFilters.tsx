import { SlidersHorizontal } from "lucide-react";
import { HOME_DATE_TABS, type HomeDateFilter } from "./homeUtils";

export interface MatchFiltersProps {
  dayFilter: HomeDateFilter;
  onDayFilterChange: (next: HomeDateFilter) => void;
  hasActiveFilters: boolean;
  onOpenFilters: () => void;
}

export function MatchFilters({
  dayFilter,
  onDayFilterChange,
  hasActiveFilters,
  onOpenFilters,
}: MatchFiltersProps) {
  return (
    <div className="gm-bar">
      <h2>Афиша матчей</h2>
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
  );
}
