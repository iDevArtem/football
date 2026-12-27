interface Point { x: number; y: number }
export type Positions = Map<string, Point>;

export function rememberSeats(bench: HTMLElement | null, positions: Positions) {
  bench?.querySelectorAll<HTMLElement>("[data-seat]").forEach(seat => {
    const rect = seat.getBoundingClientRect();
    positions.set(seat.dataset.seat!, { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
  });
}

// Use the previous screen position even when the bench disappears and the pitch resizes.
export function runToGroup(actor: HTMLElement, from: Point | undefined, newcomer: boolean, reduced: boolean) {
  if (reduced) return;
  const box = actor.getBoundingClientRect();
  const x = box.left + box.width / 2;
  const y = box.top + box.height / 2;
  const dx = (from?.x ?? (x < innerWidth / 2 ? -box.width : innerWidth + box.width)) - x;
  const dy = (from?.y ?? y) - y;
  const duration = Math.hypot(dx, dy) < 4 ? 0 : newcomer ? 1250 : 650;
  if (duration) {
    actor.animate([{ translate: dx + "px " + dy + "px" }, { translate: "0px 0px" }],
      { duration, easing: "ease-in-out" });
    actor.dataset.running = Math.abs(dy) > Math.abs(dx) * .9
      ? (dy > 0 ? "up" : "down") : (dx < 0 ? "right" : "left");
    window.setTimeout(() => { delete actor.dataset.running; }, duration);
  }
  if (newcomer) {
    const hello = actor.querySelector(".pitch-hello")?.animate([
      { opacity: 0 }, { opacity: 1, offset: .06 }, { opacity: 1, offset: .88 }, { opacity: 0 },
    ], { duration: 2100, delay: duration });
    if (hello) {
      actor.dataset.greeting = "true";
      hello.onfinish = hello.oncancel = () => { delete actor.dataset.greeting; };
    }
  }
}
