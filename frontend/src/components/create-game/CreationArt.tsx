import type { ReactNode } from "react";
import { pitchLines } from "../home/field";
import { Player } from "../live/Scenes";

const tiles = { organizer: 0, schedule: 2, format: 3, created: 5, call: 0 };

function PreviewSides({ size }: { size: number }) {
  return (
    <div className="cg-formation">
      {[true, false].map((left) =>
        pitchLines(size, left).map((row) =>
          Array.from({ length: row.count }, (_, i) => (
            <div
              className="arena-runner"
              key={String(left) + (row.start + i)}
              style={{
                left: row.y + "%",
                top: ((i + 0.5) * 100) / row.count + "%",
                height: Math.min(35, 106 / row.count, 92 / Math.sqrt(size)) + "%",
                transform: "translate(-50%,-68%) scaleX(" + (left ? 1 : -1) + ")",
              }}
            >
              <Player
                frame={row.role === "GK" ? 3 : (row.start + i) % 3}
                color={left ? "yellow" : "blue"}
              />
            </div>
          )),
        ),
      )}
    </div>
  );
}

export function CreationArt({
  step,
  size,
  speech,
}: {
  step: keyof typeof tiles;
  size?: number;
  speech?: ReactNode;
}) {
  const tile = tiles[step];
  return (
    <div className="arena-scene cg-scene" key={step}>
      <div className="cg-art">
        <div
          className="cg-tile"
          style={{ backgroundPosition: (tile % 3) * 50 + "% " + Math.floor(tile / 3) * 100 + "%" }}
        >
          {step === "format" && size >= 2 && size <= 15 && Number.isInteger(size) && (
            <PreviewSides size={size} />
          )}
        </div>
        {speech && <span className="cg-speech" aria-hidden="true">{speech}</span>}
      </div>
    </div>
  );
}
