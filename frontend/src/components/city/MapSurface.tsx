import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { Clock3, Crosshair, MapPin, UserRound, Minus, Plus, Star } from "lucide-react";
import { fit, markers, tiles, type Point, type Size, type Spot, type View } from "./map";
import { demoLayout, demoPin } from "./demo";
import { SoccerBallGlyph } from "../ui/SoccerBallGlyph";

export function pinTime(at: number) {
  return new Date(at).toLocaleTimeString("ru", { hour: "2-digit", minute: "2-digit" });
}

function Pin({ spot, favorite }: { spot: Spot; favorite: boolean }) {
  const first = spot.activities[0];
  if (first?.live)
    return (
      <>
        <i className="city-live" />
        LIVE
      </>
    );
  if (first?.kind === "player")
    return (
      <>
        <UserRound className="city-gold" fill="currentColor" />
        Игрок
      </>
    );
  if (first)
    return (
      <>
        <Clock3 />
        {pinTime(first.start)}
      </>
    );
  if (favorite) return <Star className="city-gold" fill="currentColor" />;
  return <SoccerBallGlyph size={24} />;
}

type Props = {
  gameLabel?: (game: import("../../types/domain").GameSummary) => string;
  spots: Spot[];
  visible: Spot[];
  demo: boolean;
  favorites: string[];
  pick: (spot: Spot) => void;
  cluster: (members: Spot[]) => void;
  browse: () => void;
  active?: string;
};

export function MapSurface({ spots, visible, demo, favorites, pick, cluster, browse, active, gameLabel }: Props) {
  const root = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState<Size>({ width: 0, height: 0 });
  const [camera, move] = useState<View>();
  const [failed, setFailed] = useState(false);
  const [retry, setRetry] = useState(0);
  const pointers = useRef(new Map<number, Point>());
  const pinch = useRef(0);
  const drag = useRef(0);
  const bounds = fit(spots, size);
  const view = camera ?? bounds;
  const { width, height } = size;
  const scale = 256 * 2 ** view.zoom;
  const shown = demo ? visible.map((s) => demoPin(s, size)) : markers(visible, view, size);
  const main =
    visible.find((s) => s.activities[0]?.kind === "game" && !s.activities[0].live) ?? visible[0];
  const focus = shown.find((p) => p.spots.some((s) => s.id === active));
  const artwork = demo || !spots.length;
  useLayoutEffect(() => {
    const el = root.current;
    const measure = () => setSize({ width: el.clientWidth, height: el.clientHeight });
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  const constrain = (x: number, y: number, zoom: number): View => ({
    x: Math.max(0, Math.min(1, x)),
    y: Math.max(0, Math.min(1, y)),
    zoom,
  });
  function zoomBy(step: number, at: Point = { x: width / 2, y: height / 2 }) {
    const zoom = Math.min(18, Math.max(1, view.zoom + step));
    const change = 1 / scale - 1 / (256 * 2 ** zoom);
    move(constrain(view.x + (at.x - width / 2) * change, view.y + (at.y - height / 2) * change, zoom));
  }
  function pan(dx: number, dy: number) {
    move((prev) => {
      const v = prev ?? bounds;
      return constrain(v.x + dx / (256 * 2 ** v.zoom), v.y + dy / (256 * 2 ** v.zoom), v.zoom);
    });
  }
  const wheelTime = useRef(0);
  useEffect(() => {
    const el = root.current;
    if (artwork || active) return;
    function wheel(e: WheelEvent) {
      if (e.ctrlKey || !e.deltaY) return;
      e.preventDefault();
      if (e.timeStamp - wheelTime.current < 170) return;
      wheelTime.current = e.timeStamp;
      zoomBy(-Math.sign(e.deltaY), { x: e.clientX, y: e.clientY });
    }
    el.addEventListener("wheel", wheel, { passive: false });
    return () => el.removeEventListener("wheel", wheel);
  }, [artwork, active, width, height, view.zoom, view.x, view.y]);

  function up(e: React.PointerEvent) {
    pointers.current.delete(e.pointerId);
    pinch.current = 0;
  }
  const centerId = [
    view.zoom,
    Math.floor(view.x * 2 ** view.zoom),
    Math.floor(view.y * 2 ** view.zoom),
  ].join("/");
  return (
    <div
      className="city-surface"
      ref={root}
      data-demo={demo}
      data-art={demo && width && height ? demoLayout(size) : undefined}
      data-empty={!spots.length}
      data-zooming={!!active}
      style={{ transformOrigin: focus ? focus.x + "px " + focus.y + "px" : undefined }}
      role="region"
      aria-label="Карта площадок"
      tabIndex={artwork || active ? -1 : 0}
      onKeyDown={(e) => {
        if (artwork || e.target !== e.currentTarget) return;
        if (e.key === "+" || e.key === "=") zoomBy(1);
        else if (e.key === "-") zoomBy(-1);
        else if (e.key === "Home") move(undefined);
        else if (e.key.startsWith("Arrow"))
          pan(
            e.key === "ArrowLeft" ? -70 : e.key === "ArrowRight" ? 70 : 0,
            e.key === "ArrowUp" ? -70 : e.key === "ArrowDown" ? 70 : 0,
          );
        else return;
        e.preventDefault();
      }}
      onPointerDown={(e) => {
        if (!pointers.current.size) drag.current = 0;
        if (artwork || e.button !== 0 || (e.target as Element).closest("a,.city-controls,.city-warning"))
          return;
        pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
        (e.target as Element).setPointerCapture(e.pointerId);
      }}
      onPointerMove={(e) => {
        const held = pointers.current,
          prev = held.get(e.pointerId);
        if (!prev) return;
        const x = e.clientX,
          y = e.clientY;
        held.set(e.pointerId, { x, y });
        drag.current += Math.hypot(prev.x - x, prev.y - y);
        if (held.size === 1 && drag.current > 5) pan(prev.x - x, prev.y - y);
        if (held.size === 2) {
          const [a, b] = Array.from(held.values()),
            distance = Math.hypot(a.x - b.x, a.y - b.y);
          if (!pinch.current) pinch.current = distance;
          if (Math.abs(Math.log2(distance / pinch.current)) > 0.56) {
            zoomBy(distance > pinch.current ? 1 : -1, { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 });
            pinch.current = distance;
          }
        }
      }}
      onPointerUp={up}
      onPointerCancel={up}
      onLostPointerCapture={up}
      onClickCapture={(e) => {
        if (e.detail && drag.current > 5) {
          e.preventDefault();
          e.stopPropagation();
          drag.current = 0;
        }
      }}
    >
      {!artwork && width > 0 && (
        <>
          <div className="city-tiles" aria-hidden="true">
            {tiles(view, size).map((tile) => (
              <img
                key={retry + "-" + tile.id}
                alt=""
                draggable={false}
                width={256}
                height={256}
                style={{ left: tile.x, top: tile.y }}
                src={"https://tile.openstreetmap.org/" + tile.id + ".png"}
                onLoad={() => {
                  if (tile.id === centerId) setFailed(false);
                }}
                onError={(e) => {
                  e.currentTarget.hidden = true;
                  if (tile.id === centerId) setFailed(true);
                }}
              />
            ))}
          </div>
          <a
            className="city-credit"
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            © OpenStreetMap contributors
          </a>
          <div className="city-controls">
            <button disabled={view.zoom >= 18} aria-label="Приблизить" onClick={() => zoomBy(1)}>
              <Plus />
            </button>
            <button disabled={view.zoom <= 1} aria-label="Отдалить" onClick={() => zoomBy(-1)}>
              <Minus />
            </button>
            <button aria-label="Показать весь город" onClick={() => move(undefined)}>
              <Crosshair />
            </button>
          </div>
          {failed && (
            <div className="city-warning" role="status">
              <b>Карта не загрузилась</b>
              <button
                onClick={() => {
                  setFailed(false);
                  setRetry((v) => v + 1);
                }}
              >
                Повторить
              </button>
              <button onClick={browse}>Список</button>
            </div>
          )}
        </>
      )}
      {shown.map(({ x, y, spots: members }) => {
        const first = members[0],
          grouped = members.length > 1;
        return (
          <button
            key={first.id}
            className="city-pin"
            data-recruiting={!grouped && first.activities[0]?.recruiting || undefined}
            data-round={!grouped && !first.activities.length}
            data-main={!grouped && first.id === main?.id}
            style={{ left: x, top: y }}
            aria-label={
              grouped
                ? "Площадки рядом · " + members.length
                : first.name + " · " + (first.activities[0]?.title || "Поле") + (first.activities[0]?.recruiting ? " · Нужны игроки" : "")
            }
            onClick={() => (grouped ? cluster(members) : pick(first))}
          >
            {grouped ? (
              <>
                <MapPin />
                {members.length}
              </>
            ) : (
              gameLabel && first.activities[0]?.game && !first.activities[0].live
                ? gameLabel(first.activities[0].game)
                : <Pin spot={first} favorite={favorites.includes(first.id)} />
            )}
          </button>
        );
      })}
    </div>
  );
}
