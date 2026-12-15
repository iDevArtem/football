import type { PositionCode } from "../types/domain";

const PITCH_POSITIONS: ReadonlyArray<readonly [PositionCode, number, number]> = [
  ["GK", 80, 166],
  ["DEF", 80, 132],
  ["MID", 80, 96],
  ["FWD", 80, 43],
];

export interface TacticalPitchSvgProps {
  primaryPosition?: PositionCode | null;
  secondaryPositions?: PositionCode[] | null;
}

export function TacticalPitchSvg({
  primaryPosition = null,
  secondaryPositions = [],
}: TacticalPitchSvgProps) {
  const secondary = secondaryPositions ?? [];

  return (
    <svg
      className="pl-pitch"
      viewBox="0 0 160 192"
      aria-label="Амплуа на поле"
      role="img"
    >
      <rect x="1" y="1" width="158" height="190" rx="9" fill="#142922" />
      <path
        d="M1 24H159M1 72H159M1 120H159M1 168H159"
        stroke="#1b352b"
        strokeWidth="23"
      />
      <g fill="none" stroke="#558371" strokeWidth="1">
        <path d="M10 10H150V182H10ZM10 96H150M42 10V39H118V10M42 182V153H118V182M63 10V21H97V10M63 182V171H97V182" />
        <circle cx="80" cy="96" r="20" />
        <path d="M67 39Q80 51 93 39M67 153Q80 141 93 153" />
      </g>
      {PITCH_POSITIONS.map(([pos, x, y]) => {
        const isMain = primaryPosition === pos;
        const isSub = !isMain && secondary.includes(pos);

        return (
          <g key={pos} transform={`translate(${x} ${y})`}>
            {isMain ? (
              <circle r="18" fill="var(--lime)" opacity=".21" />
            ) : null}
            <circle
              r={isMain ? 11 : isSub ? 7 : 4}
              fill={
                isMain ? "var(--lime)" : isSub ? "#16352d" : "#598774"
              }
              stroke={isMain ? "white" : isSub ? "var(--lime)" : "none"}
              strokeWidth="2"
            />
            {isMain ? <circle r="3" fill="#132110" /> : null}
          </g>
        );
      })}
    </svg>
  );
}
