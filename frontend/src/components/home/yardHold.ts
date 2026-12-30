type Point = Pick<PointerEvent, "pointerId" | "clientX" | "clientY">;

export function yardHold(show: (id?: string) => void) {
  let origin: Point | undefined;
  let timer: ReturnType<typeof setTimeout>;
  let visible: string | undefined;
  let skipClick = false;
  function cancel() {
    clearTimeout(timer);
    origin = undefined;
    if (visible) show();
    visible = undefined;
    skipClick = false;
  }
  return {
    cancel,
    start(point: Point, id: string) {
      // A second tap can target a player who only exists during this preview.
      if (visible !== id) cancel();
      else clearTimeout(timer);
      skipClick = false;
      origin = { pointerId: point.pointerId, clientX: point.clientX, clientY: point.clientY };
      timer = setTimeout(() => {
        visible = id;
        skipClick = true;
        show(id);
      }, 320);
    },
    move(point: Point) {
      if (!origin || point.pointerId !== origin.pointerId) return;
      if (Math.hypot(point.clientX - origin.clientX, point.clientY - origin.clientY) > 10) {
        cancel();
        skipClick = true;
      }
    },
    end(point: Point) {
      if (point.pointerId !== origin?.pointerId) return;
      clearTimeout(timer);
      origin = undefined;
      if (visible) timer = setTimeout(cancel, 1600);
    },
    consumeClick() {
      const skip = skipClick;
      skipClick = false;
      return skip;
    },
  };
}
