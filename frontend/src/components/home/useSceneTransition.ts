import { useLayoutEffect, useRef } from "react";
import { useNavigationType } from "react-router-dom";
import { prefersReducedMotion } from "./homeUtils";

// Run after Suspense has committed the next route. The dock and the menu
// triggers stay still; no wrapper or key remounts the screen on filter changes.
export function useSceneTransition(scene: string) {
  const previous = useRef<string>();
  const direction = useNavigationType();
  useLayoutEffect(() => {
    if (previous.current === scene) return;
    const first = previous.current === undefined;
    previous.current = scene;
    if (!first && window.scrollY) window.scrollTo({ top: 0, behavior: "instant" });
    if (prefersReducedMotion() || !Element.prototype.animate) return;
    const back = !first && direction === "POP";
    const animations: Animation[] = [];
    const background = document.querySelector(".games-park, .field-park, .city-surface, .entry-park");
    if (background) {
      animations.push(
        background.animate(
          [
            { scale: back ? 1.012 : 1.032, opacity: 0.65 },
            { scale: 1, opacity: 1 },
          ],
          { duration: 240, easing: "cubic-bezier(.2,.7,.2,1)" },
        ),
      );
    }
    const panel = document.querySelector(
      ".games-board, .fn-layout, .pf-layout, .hub, .entry-card, .layout.cab",
    );
    if (panel) {
      animations.push(
        panel.animate(
          [
            { opacity: 0.2, translate: back ? "0 -10px" : "0 12px" },
            { opacity: 1, translate: "0 0" },
          ],
          { duration: 200, easing: "cubic-bezier(.2,.8,.25,1)" },
        ),
      );
    }
    return () => animations.forEach((animation) => animation.cancel());
  }, [scene, direction]);
}
