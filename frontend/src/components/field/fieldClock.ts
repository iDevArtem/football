// Run motion in real time even on high refresh displays. Discard time spent
// in the background so the ball and its owner resume at the same instant.
export function startFieldClock(compact: boolean, draw: (seconds: number) => void, tg?: WebApp | null) {
  const mini = tg?.isVersionAtLeast("8.0") ? tg : null;
  const interval = 1000 / (compact ? 30 : 60);
  let active = mini?.isActive !== false;
  let frame: number | undefined;
  let previous: number | undefined;
  let next = 0;

  function tick(now: number) {
    frame = requestAnimationFrame(tick);
    if (previous === undefined) {
      previous = now;
      next = now + interval;
      return;
    }
    // Allow for rounded timestamps. Skip missed frames instead of replaying them.
    if (now + 1 < next) return;
    next += (1 + Math.floor((now + 1 - next) / interval)) * interval;
    const elapsed = Math.min(64, now - previous);
    previous = now;
    draw(elapsed / 1000);
  }

  function pause() {
    if (frame !== undefined) cancelAnimationFrame(frame);
    frame = previous = undefined;
  }
  function sync() {
    if (!active || document.hidden) pause();
    else if (frame === undefined) frame = requestAnimationFrame(tick);
  }
  function activate() {
    active = true;
    sync();
  }
  function deactivate() {
    active = false;
    pause();
  }

  document.addEventListener("visibilitychange", sync);
  mini?.onEvent("activated", activate);
  mini?.onEvent("deactivated", deactivate);
  sync();
  return () => {
    pause();
    document.removeEventListener("visibilitychange", sync);
    mini?.offEvent("activated", activate);
    mini?.offEvent("deactivated", deactivate);
  };
}
