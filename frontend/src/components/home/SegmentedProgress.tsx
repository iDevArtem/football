import "../../styles/home-arena.css";

export interface SegmentedProgressProps {
  confirmed: number;
  maxPlayers: number;
  playersPerTeam?: number | null;
}

export function SegmentedProgress({
  confirmed,
  maxPlayers,
  playersPerTeam = null,
}: SegmentedProgressProps) {
  const total = Math.max(1, Math.floor(maxPlayers || 15));
  const filled = Math.max(0, Math.min(Math.floor(confirmed), total));

  // Optional milestone separator (e.g., 10th of 15 slots when 5x5 with 3 teams)
  const milestoneIndex =
    playersPerTeam && playersPerTeam >= 2 && playersPerTeam * 2 < total
      ? playersPerTeam * 2 - 1
      : total === 15
        ? 9
        : -1;

  return (
    <span className="gm-segments" aria-hidden="true">
      {Array.from({ length: total }, (_, idx) => {
        const classes: string[] = [];
        if (idx < filled) classes.push("gm-filled");
        if (idx === milestoneIndex) classes.push("gm-milestone");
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
