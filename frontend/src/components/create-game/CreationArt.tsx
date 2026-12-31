import type { ReactNode } from "react";

const tiles = { organizer: 0, schedule: 2, format: 3, created: 5, call: 0 };

export function CreationArt({
  step,
  speech,
}: {
  step: keyof typeof tiles;
  speech?: ReactNode;
}) {
  const tile = tiles[step];
  return (
    <div className="arena-scene cg-scene" key={step}>
      <div className="cg-art">
        <div
          className="cg-tile"
          style={{ backgroundPosition: (tile % 3) * 50 + "% " + Math.floor(tile / 3) * 100 + "%" }}
        />
        {speech && <span className="cg-speech" aria-hidden="true">{speech}</span>}
      </div>
    </div>
  );
}
