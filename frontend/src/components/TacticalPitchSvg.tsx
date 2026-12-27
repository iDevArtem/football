import { useId } from "react";
import type { PositionCode } from "../types/domain";
import "../styles/players.css";

const PITCH_POSITIONS: ReadonlyArray<readonly [PositionCode, number, number]> = [
  ["FWD", 105, 38],
  ["MID", 105, 76],
  ["DEF", 105, 110],
  ["GK", 105, 134],
];

export interface TacticalPitchSvgProps {
  stadium?: boolean;
  primaryPosition?: PositionCode | null;
  secondaryPositions?: PositionCode[] | null;
}

export function TacticalPitchSvg({
  stadium = false,
  primaryPosition = null,
  secondaryPositions = [],
}: TacticalPitchSvgProps) {
  const uid = useId().replace(/:/g, "");
  const secondary = (secondaryPositions ?? []).filter(
    (pos) => pos !== primaryPosition
  );

  const clipId = `pitch-clip-${uid}`;
  const glowLineId = `pitch-glow-${uid}`;
  const greenGradId = `pitch-green-${uid}`;
  const blueGradId = `pitch-blue-${uid}`;

  return (
    <svg
      className={stadium ? "field-grass" : "pl-pitch pl-pitch-3d"}
      preserveAspectRatio={stadium ? "none" : "xMidYMid meet"}
      aria-hidden={stadium || undefined}
      viewBox={stadium ? "0 5 210 146" : "0 0 210 158"}
      aria-label="Амплуа на поле"
      role="img"
    >
      <defs>
        {stadium && (
          <>
            <linearGradient id={uid + "turf"} x2="0" y2="1">
              <stop stopColor="#4c9932" />
              <stop offset="1" stopColor="#23733c" />
            </linearGradient>
            <pattern id={uid + "stripe"} width="210" height="22" patternUnits="userSpaceOnUse">
              <rect width="210" height="11" fill="#a8ffd9" opacity=".085" />
            </pattern>
          </>
        )}
        <clipPath id={clipId}>
          <polygon points="38,14 172,14 198,144 12,144" />
        </clipPath>
        <filter id={glowLineId} x="-15%" y="-15%" width="130%" height="130%">
          <feGaussianBlur stdDeviation="2.2" result="blur" />
          <feMerge>
            <feMergeNode in="blur" />
            <feMergeNode in="SourceGraphic" />
          </feMerge>
        </filter>
        <radialGradient id={greenGradId}>
          <stop offset="0%" stopColor="#52ff9b" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#26d973" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#26d973" stopOpacity="0" />
        </radialGradient>
        <radialGradient id={blueGradId}>
          <stop offset="0%" stopColor="#58ccff" stopOpacity="0.95" />
          <stop offset="55%" stopColor="#2da6ff" stopOpacity="0.45" />
          <stop offset="100%" stopColor="#2da6ff" stopOpacity="0" />
        </radialGradient>
      </defs>

      {/* Perspective turf base + horizontal grass stripes */}
      <g clipPath={`url(#${clipId})`}>
        {stadium ? (
          <>
            <rect width="210" height="158" fill={`url(#${uid}turf)`} />
            <rect width="210" height="158" fill={`url(#${uid}stripe)`} />
          </>
        ) : (
          <>
            <rect x="0" y="0" width="210" height="158" fill="#170d2c" />
            <rect x="0" y="14" width="210" height="22" fill="#21123d" opacity="0.72" />
            <rect x="0" y="58" width="210" height="22" fill="#21123d" opacity="0.72" />
            <rect x="0" y="102" width="210" height="22" fill="#21123d" opacity="0.72" />
          </>
        )}
      </g>

      {/* Neon purple pitch lines */}
      <g
        fill="none"
        stroke={stadium ? "#bfffe6" : "#b27eff"}
        strokeWidth={stadium ? 0.65 : 1.5}
        strokeLinejoin="round"
        filter={stadium ? undefined : `url(#${glowLineId})`}
        opacity="0.92"
      >
        {stadium && <path d="M94 14V9H116V14 M89 144V151H121V144 M92 38Q105 49 118 38 M85 113Q105 96 125 113" />}
        {/* Outer touchline trapezoid */}
        <polygon points="38,14 172,14 198,144 12,144" />
        {/* Halfway line */}
        <line x1="25.5" y1="76" x2="184.5" y2="76" />
        {/* Center circle (foreshortened ellipse) */}
        <ellipse cx="105" cy="76" rx="26" ry="15" />
        {/* Top penalty area + 6-yard box */}
        <polygon points="73,14 137,14 142,38 68,38" />
        <polygon points="88,14 122,14 124,24 86,24" />
        {/* Bottom penalty area + 6-yard box */}
        <polygon points="59,113 151,113 158,144 52,144" />
        <polygon points="80,129 130,129 133,144 77,144" />
      </g>

      {/* Position markers */}
      {PITCH_POSITIONS.map(([pos, x, y]) => {
        const isMain = primaryPosition === pos;
        const isSub = !isMain && secondary.includes(pos);
        if (!isMain && !isSub) return null;

        return (
          <g key={pos} transform={`translate(${x} ${y})`}>
            <circle
              r={isMain ? 20 : 16}
              fill={`url(#${isMain ? greenGradId : blueGradId})`}
            />
            <circle
              r={isMain ? 7.5 : 6}
              fill={stadium ? (isMain ? "#ffcf37" : "#157de0") : (isMain ? "#3df28b" : "#38bdf8")}
              stroke="#ffffff"
              strokeOpacity="0.85"
              strokeWidth="1.4"
            />
          </g>
        );
      })}
    </svg>
  );
}
