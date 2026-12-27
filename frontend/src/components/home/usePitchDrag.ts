import { useRef, useState, type PointerEvent } from "react";

interface Gesture {
  pointer: number;
  from: number;
  x: number;
  y: number;
}

interface Drag {
  from: number;
  target: number | null;
  dx: number;
  dy: number;
}

function dropSlot(e: PointerEvent<HTMLButtonElement>) {
  // Pointer capture keeps events on the source, even above the other team.
  const target = document.elementFromPoint(e.clientX, e.clientY)?.closest<HTMLElement>("[data-slot]");
  if (!target || !e.currentTarget.closest(".field-side, [data-pitch-group]")?.contains(target)) return null;
  return Number(target.dataset.slot);
}

export function usePitchDrag(move: (from: number, to: number) => void) {
  const gesture = useRef<Gesture | null>(null);
  const moved = useRef(false);
  const [drag, setDrag] = useState<Drag | null>(null);

  function start(e: PointerEvent<HTMLButtonElement>, from: number) {
    if (!e.isPrimary || e.button !== 0 || gesture.current) return;
    moved.current = false;
    if (!e.currentTarget.dataset.draggable) return;
    gesture.current = { pointer: e.pointerId, from, x: e.clientX, y: e.clientY };
    e.currentTarget.setPointerCapture(e.pointerId);
  }

  function update(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    const dx = e.clientX - g.x;
    const dy = e.clientY - g.y;
    if (!moved.current && Math.hypot(dx, dy) < 6) return;
    moved.current = true;
    setDrag({ from: g.from, target: dropSlot(e), dx, dy });
  }

  function finish(e: PointerEvent<HTMLButtonElement>) {
    const g = gesture.current;
    if (!g || g.pointer !== e.pointerId) return;
    gesture.current = null;
    setDrag(null);
    if (!moved.current || e.type !== "pointerup") return;
    const target = dropSlot(e);
    if (target !== null && target !== g.from) move(g.from, target);
  }

  function handlers(index: number, tap: () => void) {
    return {
      onPointerDown: (e: PointerEvent<HTMLButtonElement>) => start(e, index),
      onPointerMove: update,
      onPointerUp: finish,
      onPointerCancel: finish,
      onLostPointerCapture: finish,
      onClick: (e: React.MouseEvent<HTMLButtonElement>) => {
        // A completed or rejected drag may still generate a synthetic click.
        if (e.detail === 0 || !moved.current) tap();
      },
    };
  }
  return { drag, handlers };
}
