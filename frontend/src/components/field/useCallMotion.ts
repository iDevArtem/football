import { useEffect, useRef } from "react";
import { prefersReducedMotion } from "../home/homeUtils";

// Animate the park underneath the dialog so the camera follows the chosen group.
export function useCallMotion(paused: boolean) {
  const scene = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = scene.current;
    const park = el?.closest<HTMLElement>(".call-field");
    const player = park?.querySelector<HTMLElement>('.pitch-person[aria-expanded="true"]');
    if (!player || !el.animate || paused || prefersReducedMotion()) return;
    const { left, top, width, height } = player.getBoundingClientRect();
    const x = left + width / 2;
    const y = top + height / 2;
    // Only transform the scenery. The native dialog and the sheet stay in viewport coordinates.
    const surface = park.querySelector<HTMLElement>(".field-park");
    const zoom = surface.animate(
      [{ transform: "scale(1)" }, { transform: "scale(1.45)", transformOrigin: x + "px " + y + "px" }],
      { duration: 215, easing: "ease-in" },
    );
    const appear = el.animate(
      [
        { opacity: 0, transform: "scale(.95)" },
        { opacity: 1, transform: "scale(1)" },
      ],
      { duration: 200, easing: "ease-out", delay: 20, fill: "backwards" },
    );
    return () => {
      zoom.cancel();
      appear.cancel();
    };
  }, []);
  return scene;
}
