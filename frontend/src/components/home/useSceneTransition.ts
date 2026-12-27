import { useLayoutEffect, useRef } from "react";
import { useNavigationType } from "react-router-dom";
import { prefersReducedMotion } from "./homeUtils";

// Run after Suspense has committed the next route. The dock and the menu
// triggers stay still; no wrapper or key remounts the screen on filter changes.
export function useSceneTransition(scene: string) {
  const previous = useRef(scene);
  const direction = useNavigationType();
  useLayoutEffect(() => {
    if (previous.current === scene) return;
    previous.current = scene;
    if (window.scrollY) window.scrollTo({ top: 0, behavior: "instant" });
    if (prefersReducedMotion() || !Element.prototype.animate || scene.startsWith("/cabinet/live")) return;
    const back = direction === "POP";
    const animations: Animation[] = [];
    const background = document.querySelector(".games-park, .field-park, .city-surface, .entry-park");
    if (background) {
      animations.push(
        background.animate(
          [
            { scale: back ? 1.018 : 1.055, opacity: 0.8 },
            { scale: 1, opacity: 1 },
          ],
          { duration: 320, easing: "cubic-bezier(.2,.7,.2,1)" },
        ),
      );
    }
    const panel = document.querySelector(
      ".games-board, .fn-layout, .pf-layout, .hub, .pa-main, .cg-card, .entry-card, .layout.cab",
    );
    if (panel) {
      animations.push(
        panel.animate(
          [
            { opacity: 0.45, translate: back ? "0 -12px" : "0 16px" },
            { opacity: 1, translate: "0 0" },
          ],
          { duration: 230, easing: "cubic-bezier(.2,.8,.25,1)" },
        ),
      );
    }
    return () => animations.forEach((animation) => animation.cancel());
  }, [scene, direction]);
}
