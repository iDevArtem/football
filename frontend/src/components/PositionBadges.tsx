// frontend/src/components/PositionBadges.tsx
import type { PositionCode } from "../types/domain";

export const POSITION_LABELS: Record<PositionCode, string> = {
  GK: "Вратарь",
  DEF: "Защита",
  MID: "Полузащита",
  FWD: "Нападение",
};

export function formatPositionLabel(code: PositionCode): string {
  return POSITION_LABELS[code] || code;
}

export function getOrderedPositions(
  primaryPosition?: PositionCode | null,
  secondaryPositions?: PositionCode[] | null
): PositionCode[] {
  const ordered: PositionCode[] = [];
  if (primaryPosition && POSITION_LABELS[primaryPosition]) {
    ordered.push(primaryPosition);
  }
  for (const pos of secondaryPositions || []) {
    if (pos && POSITION_LABELS[pos] && !ordered.includes(pos)) {
      ordered.push(pos);
    }
  }
  return ordered;
}

export function formatPositionsText(
  primaryPosition?: PositionCode | null,
  secondaryPositions?: PositionCode[] | null
): string {
  return getOrderedPositions(primaryPosition, secondaryPositions)
    .map(formatPositionLabel)
    .join(" / ");
}

interface PositionBadgesProps {
  primaryPosition?: PositionCode | null;
  secondaryPositions?: PositionCode[] | null;
  variant?: "inline" | "pills";
  className?: string;
  emptyLabel?: string | null;
}

export function PositionBadges({
  primaryPosition,
  secondaryPositions,
  variant = "pills",
  className = "",
  emptyLabel = null,
}: PositionBadgesProps) {
  const positions = getOrderedPositions(primaryPosition, secondaryPositions);

  if (positions.length === 0) {
    if (!emptyLabel) return null;
    return <span className={`text-[11px] text-slate-500 ${className}`}>{emptyLabel}</span>;
  }

  if (variant === "inline") {
    return (
      <span className={`text-[11px] text-slate-400 ${className}`}>
        {positions.map((pos, idx) => (
          <span key={pos}>
            {idx > 0 && <span className="text-slate-600"> / </span>}
            <span className={pos === primaryPosition ? "text-emerald-300 font-medium" : "text-slate-400"}>
              {formatPositionLabel(pos)}
            </span>
          </span>
        ))}
      </span>
    );
  }

  return (
    <div className={`flex flex-wrap items-center gap-1 ${className}`}>
      {positions.map((pos) => {
        const isPrimary = pos === primaryPosition;
        return (
          <span
            key={pos}
            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${
              isPrimary
                ? "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30"
                : "bg-slate-800 text-slate-300 border border-slate-700"
            }`}
          >
            {formatPositionLabel(pos)}
          </span>
        );
      })}
    </div>
  );
}
