import { useState, type ReactNode } from "react";
import { Link } from "react-router-dom";
import type { Summary } from "../../types/venues";
import { project as projectCoordinates } from "../city/map";

function project(item: Summary) {
  return { ...projectCoordinates(item.venue.lat, item.venue.lng), item };
}
export function VenueMap({
  items,
  renderSelection,
  onUnavailable,
}: {
  items: Summary[];
  renderSelection?: (item: Summary) => ReactNode;
  onUnavailable?: () => void;
}) {
  const points = items.map(project);
  const [center, setCenter] = useState(points[0]);
  const [zoom, setZoom] = useState(12);
  const [selectedId, setSelectedId] = useState(items[0]?.id);
  if (!items.length) return null;
  const selected = items.find((item) => item.id === selectedId) ?? items[0];
  const n = 2 ** zoom,
    scale = n * 256;
  const tiles = [];
  for (let x = Math.floor(n * center.x) - 2; x <= Math.floor(n * center.x) + 2; x++) {
    for (let y = Math.floor(n * center.y) - 1; y <= Math.floor(n * center.y) + 1; y++) {
      if (x >= 0 && y >= 0 && x < n && y < n)
        tiles.push(
          <img
            key={[zoom, x, y].join("-")}
            width="256"
            height="256"
            alt=""
            loading="lazy"
            onError={(event) => {
              event.currentTarget.hidden = true;
              if (x === Math.floor(n * center.x) && y === Math.floor(n * center.y)) onUnavailable?.();
            }}
            src={"https://tile.openstreetmap.org/" + zoom + "/" + x + "/" + y + ".png"}
            style={{
              left: "calc(50% + " + (x * 256 - center.x * scale) + "px)",
              top: "calc(50% + " + (y * 256 - center.y * scale) + "px)",
            }}
          />,
        );
    }
  }
  return (
    <section className="fb-panel">
      <div className="vn-map">
        {tiles}
        {points.map(({ x, y, item }, i) => (
          <button
            key={item.id}
            title={item.venue.name}
            aria-label={item.venue.name}
            aria-pressed={selected.id === item.id}
            style={{
              left: "calc(50% + " + (x - center.x) * scale + "px)",
              top: "calc(50% + " + (y - center.y) * scale + "px)",
            }}
            onClick={() => setSelectedId(item.id)}
          >
            {i + 1}
          </button>
        ))}
        <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noreferrer">
          © OpenStreetMap contributors
        </a>
      </div>
      <div className="cm-row">
        <button
          className="btn secondary"
          aria-label="Отдалить"
          onClick={() => setZoom(Math.max(2, zoom - 1))}
        >
          −
        </button>
        <button
          className="btn secondary"
          aria-label="Приблизить"
          onClick={() => setZoom(Math.min(18, zoom + 1))}
        >
          +
        </button>
        <button className="btn secondary" onClick={() => setCenter(project(selected))}>
          К объекту
        </button>
      </div>
      <select
        aria-label="Показать на карте"
        value={selected.id}
        onChange={(e) => {
          const p = points.find((p) => p.item.id === e.target.value);
          setCenter(p);
          setSelectedId(p.item.id);
        }}
      >
        {items.map((v, i) => (
          <option value={v.id} key={v.id}>
            {i + 1}. {v.venue.name}
          </option>
        ))}
      </select>
      {renderSelection ? (
        renderSelection(selected)
      ) : (
        <Link to={"/venues/" + selected.id}>
          {selected.venue.name} · {selected.venue.address} →
        </Link>
      )}
    </section>
  );
}
