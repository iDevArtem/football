import { memo, useEffect, useRef } from "react";
import type { CSSProperties } from "react";
import { usePitchDrag } from "../home/usePitchDrag";
import { Shirt } from "lucide-react";
import type { Live, Match, Team } from "../../types/live";
import { pitchLines, placePlayers } from "../home/field";
import { dress, kits } from "../home/kitArt";
export { kits } from "../home/kitArt";

export function Jersey({ team }: { team: Pick<Team, "color"> }) {
  return <Shirt aria-hidden="true" strokeWidth={1.5} fill={kits[team.color]} color="#121514" />;
}

const frames = { goal: 0, pause: 1, sub: 2, end: 3, rest: 4, handshake: 5, win: 6, stats: 7, empty: 8 };
const preparation = { format: 0, distribute: 1, roles: 2, ready: 3 };
type Illustration = keyof typeof frames | keyof typeof preparation;
export type Scene = Illustration | "pitch";

export const Backdrop = memo(function Backdrop({
  scene,
  first,
  second,
}: {
  scene: Illustration;
  first: string;
  second: string;
}) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const art = new Image();
    const prep = scene in preparation;
    const frame = prep ? preparation[scene] : frames[scene];
    art.onload = () => dress(canvas.current, art, frame, [first, second], prep ? 2 : 3);
    art.src = prep
      ? new URL("../../../assets/preparation.webp", import.meta.url).href
      : new URL("../../../assets/live-scenes.webp", import.meta.url).href;
    return () => {
      art.onload = null;
    };
  }, [scene, first, second]);
  return <canvas key={scene} ref={canvas} className={"arena-art art-" + scene} aria-hidden="true" />;
});

export function Player({ frame, color }: { frame: number; color: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const art = new Image();
    art.onload = () => dress(canvas.current, art, frame, [color, color], 2);
    art.src = new URL("../../../assets/live-players.webp", import.meta.url).href;
    return () => {
      art.onload = null;
    };
  }, [frame, color]);
  return <canvas ref={canvas} aria-hidden="true" />;
}

export function Gathering({ ids }: { ids: string[] }) {
  const cols = Math.max(3, Math.ceil(Math.sqrt(ids.length * 1.55)));
  const rows = Math.ceil(ids.length / cols);
  return (
    <div className="arena-pitch" aria-hidden="true">
      <div className="arena-lines">
        {ids.map((id, i) => {
          const row = Math.floor(i / cols);
          const count = Math.min(cols, ids.length - row * cols);
          return (
            <div
              key={id}
              className="arena-runner"
              style={{
                left: (((i % cols) + 0.5) * 100) / count + "%",
                top: ((row + 0.65) * 90) / rows + (i % 2 ? -3 : 3) + "%",
                height: Math.min(28, 110 / rows) + "%",
                transform: "translate(-50%,-70%) scaleX(" + (i % cols < count / 2 ? 1 : -1) + ")",
                animationDelay: -i * 0.43 + "s",
              }}
            >
              <Player color={i % 2 ? "white" : "purple"} frame={i % 3} />
            </div>
          );
        })}
      </div>
    </div>
  );
}

interface PitchEditor {
  selected: string;
  target: string;
  disabled: boolean;
  pick: (id: string) => void;
  swap: (from: string, to: string) => void;
}

export const Pitch = memo(function Pitch({
  live,
  match,
  pair,
  editor,
}: {
  live: Live;
  match?: Match;
  pair?: string[];
  editor?: PitchEditor;
}) {
  const sides = match ? (match.ends_swapped ? [...match.pair].reverse() : match.pair) : pair;
  const teams = sides.map((id) => live.teams.find((t) => t.id === id));
  const ids = teams.flatMap((team) =>
    placePlayers(
      live.size,
      match ? { ...team, players: (match.field ?? match.lineups)[team.id] } : team,
      live.people,
    ),
  );
  const { drag, handlers } = usePitchDrag((from, to) => editor?.swap(ids[from], ids[to]));
  return (
    <div
      className="arena-pitch"
      data-pitch-group=""
      role={editor ? "group" : "img"}
      aria-label={teams[0].name + " слева, " + teams[1].name + " справа"}
    >
      <div className="arena-lines">
        {teams.map((team, side) =>
          pitchLines(live.size, !side).flatMap(({ y, count, start, role }) =>
            Array.from({ length: count }, (_, i) => {
              const index = start + i;
              const slot = index + side * live.size;
              const id = ids[slot];
              if (!id) return null;
              const height = live.size <= 5 ? 21 : live.size <= 10 ? 16 : 13;
              const style: CSSProperties = {
                left: y + "%",
                top: 8 + (85 * (i + 0.5)) / count + "%",
                height: height + "%",
                transform: "translate(-50%,-68%)",
                animationDelay: -(index + side) * 0.53 + "s",
              };
              const person = live.people.find((p) => p.id === id);
              const actor = (
                <span style={{ transform: side ? "scaleX(-1)" : undefined }} className="arena-figure">
                  <Player
                    frame={role === "GK" ? 3 : (person?.position ?? index + side) % 3}
                    color={team.color}
                  />
                </span>
              );
              if (!editor)
                return (
                  <div key={id} className="arena-runner" style={style}>
                    {actor}
                  </div>
                );
              const selected = editor.selected === id;
              const moving = drag?.from === slot;
              return (
                <button
                  key={id}
                  className="arena-runner prep-runner"
                  style={style}
                  data-slot={slot}
                  data-draggable="true"
                  data-target={drag ? drag.target === slot : editor.target === id}
                  data-moving={moving}
                  disabled={editor.disabled}
                  aria-label={team.id + " · " + person?.display_name + " №" + person?.position}
                  aria-pressed={selected}
                  {...handlers(slot, () => editor.pick(id))}
                >
                  <span
                    className="prep-body"
                    style={moving ? { transform: `translate(${drag.dx}px,${drag.dy}px)` } : undefined}
                  >
                    {actor}
                    {(moving || (selected && !drag)) && (
                      <span className="prep-label">{person?.display_name}</span>
                    )}
                  </span>
                </button>
              );
            }),
          ),
        )}
        <svg className="arena-ball" viewBox="0 0 22 22">
          <circle r="10" cx="11" cy="11" fill="white" stroke="#333" />
          <path d="M6 9l5 -4 5 4 -2 6H8Z" fill="#1a1d1c" />
        </svg>
      </div>
    </div>
  );
});
