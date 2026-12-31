import { memo, useEffect, useRef } from "react";
import { Shirt } from "lucide-react";
import type { Team } from "../../types/live";
import { dress, kits } from "../home/kitArt";
export { kits } from "../home/kitArt";

export function Jersey({ team }: { team: Pick<Team, "color"> }) {
  return <Shirt aria-hidden="true" strokeWidth={1.5} fill={kits[team.color]} color="#121514" />;
}

const frames = { goal: 0, pause: 1, sub: 2, end: 3, rest: 4, handshake: 5, win: 6, stats: 7, empty: 8 };
const preparation = { format: 0, distribute: 1, roles: 2, ready: 3 };
export type Scene = keyof typeof frames | keyof typeof preparation;

export const Backdrop = memo(function Backdrop({
  scene,
  first,
  second,
}: {
  scene: Scene;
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
