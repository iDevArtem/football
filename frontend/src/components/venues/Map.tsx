import { useState } from "react";
import { Link } from "react-router-dom";
import type { Summary } from "../../types/venues";

function project(item: Summary) {
  const rad = (Math.max(-85, Math.min(85, item.venue.lat)) * Math.PI) / 180;
  return { x: (item.venue.lng + 180) / 360, y: (1 - Math.asinh(Math.tan(rad)) / Math.PI) / 2, item };
}
export function VenueMap({ items }: { items: Summary[] }) {
  const points = items.map(project);
  const [center, setCenter] = useState(points[0]);
  const [zoom, setZoom] = useState(12);
  const [selected, setSelected] = useState(items[0]);
  if (!items.length) return null;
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
            onClick={() => setSelected(item)}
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
          setSelected(p.item);
        }}
      >
        {items.map((v, i) => (
          <option value={v.id} key={v.id}>
            {i + 1}. {v.venue.name}
          </option>
        ))}
      </select>
      <Link to={"/venues/" + selected.id}>
        {selected.venue.name} · {selected.venue.address} →
      </Link>
    </section>
  );
}
