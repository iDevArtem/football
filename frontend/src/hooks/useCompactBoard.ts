import { useEffect, useState } from "react";

// The schedule and the call feed switch to a sheet at the same breakpoint in games.css.
const compact = "(orientation: portrait), (max-width: 719px)";

export function useCompactBoard() {
  const [media] = useState(() => window.matchMedia(compact));
  const [narrow, setNarrow] = useState(media.matches);
  useEffect(() => {
    const update = () => setNarrow(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, [media]);
  return narrow;
}
