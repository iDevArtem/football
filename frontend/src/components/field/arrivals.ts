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
  const distance = Math.hypot(dx, dy);
  if (distance >= 4) {
    actor.dataset.running = Math.abs(dy) > Math.abs(dx) * .9
      ? (dy > 0 ? "up" : "down") : (dx < 0 ? "right" : "left");
    return { dx, dy, speed: distance / (newcomer ? 1.25 : .65), newcomer };
  }
  finishRun(actor, newcomer);
}

export function finishRun(actor: HTMLElement, newcomer: boolean) {
  delete actor.dataset.running;
  if (newcomer) {
    const hello = actor.querySelector(".pitch-hello")?.animate([
      { opacity: 0 }, { opacity: 1, offset: .06 }, { opacity: 1, offset: .88 }, { opacity: 0 },
    ], { duration: 2100 });
    if (hello) {
      actor.dataset.greeting = "true";
      hello.onfinish = hello.oncancel = () => { delete actor.dataset.greeting; };
    }
  }
}
