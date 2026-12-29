import type { CSSProperties } from "react";
import { ChevronDown, ChevronUp, Users } from "lucide-react";

export interface MatchMeterProps {
  confirmed: number;
  maxPlayers: number;
  color?: string;
  milestoneAt?: number | null;
}

export function MatchMeter({
  confirmed,
  maxPlayers,
  color = "var(--lime)",
  milestoneAt = null,
}: MatchMeterProps) {
  const total = Math.max(0, Math.floor(maxPlayers));
  const filled = Math.max(0, Math.min(Math.floor(confirmed), total));
  const milestoneIndex =
    milestoneAt !== null &&
    Number.isInteger(milestoneAt) &&
    milestoneAt > 0 &&
    milestoneAt < total
      ? milestoneAt - 1
      : -1;

  return (
    <span
      className="meter"
      style={{ "--fill": color } as CSSProperties}
      aria-hidden="true"
    >
      {Array.from({ length: total }, (_, idx) => {
        const classes: string[] = [];
        if (idx < filled) classes.push("filled");
        if (idx === milestoneIndex) classes.push("milestone");
        return (
          <i
            key={idx}
            className={classes.length > 0 ? classes.join(" ") : undefined}
          />
        );
      })}
    </span>
  );
}

export interface MatchProgressProps {
  confirmed: number;
  reserve: number;
  maxPlayers: number;
  playersPerTeam?: number | null;
  status: string;
  formatDescription: string;
  expanded?: boolean;
  onToggle?: () => void;
}

const ACTIVE_REGISTRATION_STATUSES = new Set([
  "gathering",
  "registration_open",
  "friends_allowed",
  "full",
]);

export function MatchProgress({
  confirmed,
  reserve,
  maxPlayers,
  playersPerTeam = null,
  status,
  formatDescription,
  expanded = false,
  onToggle,
}: MatchProgressProps) {
  const n = Math.max(0, Math.min(confirmed, maxPlayers));
  const r = Math.max(0, reserve);
  const isFull = maxPlayers > 0 && n >= maxPlayers;
  const isRegistrationActive = ACTIVE_REGISTRATION_STATUSES.has(status);
  const milestoneAt =
    playersPerTeam && playersPerTeam >= 2 && playersPerTeam * 2 < maxPlayers
      ? playersPerTeam * 2
      : null;

  const meterColor = isFull
    ? "var(--gold)"
    : status === "cancelled"
      ? "var(--red)"
      : "var(--lime)";

  const rightLabel =
    r > 0
      ? `+${r} в резерве`
      : isFull
        ? isRegistrationActive
          ? "Состав собран · резерв"
          : "Мест нет"
        : !isRegistrationActive
          ? `В резерве · ${r}`
          : `Свободно мест · ${Math.max(0, maxPlayers - n)}`;

  const content = (
    <>
      <span className="row between">
        <span className="row tiny">
          <Users size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
          <b>
            {n}
            <span className="muted"> / {maxPlayers}</span>
          </b>
          {onToggle ? (
            expanded ? (
              <ChevronUp
                size={16}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            ) : (
              <ChevronDown
                size={16}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            )
          ) : null}
        </span>
        <span className={isFull ? "gold" : "muted"}>{rightLabel}</span>
      </span>
      <MatchMeter
        confirmed={n}
        maxPlayers={maxPlayers}
        color={meterColor}
        milestoneAt={milestoneAt}
      />
      {formatDescription ? <small>{formatDescription}</small> : null}
    </>
  );

  if (onToggle) {
    return (
      <button
        type="button"
        className="progress"
        onClick={onToggle}
        aria-expanded={expanded}
      >
        {content}
      </button>
    );
  }

  return <div className="progress">{content}</div>;
}
