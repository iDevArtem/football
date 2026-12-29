import { useId } from "react";
import { MapPin, Shield, Users } from "lucide-react";
import { resolveMediaUrl } from "../../api/client";
import { formation, limeModel, type LimeGame } from "./lime";
import "./lime.css";

function point(u: number, v: number) {
  return "translate(" + (24 + 0.91 * u + 0.88 * v) + " " + (126 - 0.46 * u + 0.44 * v) + ")";
}

const colors = [
  ["#ff8474", "#ef263d", "#a31226"],
  ["#66bfff", "#1871ec", "#093d9a"],
  ["#fff384", "#ffc919", "#aa6a00"],
  ["#fff", "#fbfcff", "#5c7675"],
];

function LimePitch({ game, model }: { game: LimeGame; model: ReturnType<typeof limeModel> }) {
  const id = useId().replace(/:/g, "");
  const { size, training, count } = model;
  const spots = formation(size, training);
  const extra = Math.max(0, count - spots.length);
  const third = size && game.teams_count >= 3 ? Math.min(size, extra) : 0;
  const reserve = game.reserve_count;
  const scale = size >= 10 ? 0.68 : size >= 6 ? 0.82 : 1;
  function chip(x: number, y: number, k: number, s = 1) {
    return (
      <g key={x + "-" + y} transform={point(x, y) + " scale(" + s + ")"}>
        <ellipse rx="9" ry="6.3" cy="2" fill="#15351e55" />
        <ellipse rx="9" ry="6.3" cy="-2.5" fill={colors[k][2]} />
        <ellipse
          rx="9"
          ry="6.2"
          cy="-6"
          fill={"url(#" + id + k + ")"}
          stroke={colors[k][2]}
          strokeWidth="1.2"
        />
        <path d="M-5-9q4-3 9-1" stroke="#fff" strokeWidth="1.5" opacity=".7" fill="none" />
      </g>
    );
  }
  function bench(amount: number, k: number) {
    const n = Math.min(amount, 5);
    return Array.from({ length: n }, (_, i) =>
      chip((k === 3 ? 118 : 95) + (i - (n - 1) / 2) * 24, k === 3 ? -16 : 156, k),
    );
  }
  function goal(u: number) {
    return (
      <g transform={point(u, 50)} fill="none" stroke="white" strokeWidth="1.95" strokeLinejoin="round">
        <path d="M0 0v-15l25 12.5v15M0-15l-6 3v15l25 12.5 6-3m-6 3v-15L-6-12M19 .5l6-3" />
        <path
          opacity=".73"
          strokeWidth=".92"
          d="M-2-10V5m4-13V7m4-13V9m4-13v15m4-13v15M-6-8l25 12.5M-6-4l25 12.5M-6 0l25 12.5"
        />
      </g>
    );
  }
  return (
    <div className="lime-pitch">
      <svg
        viewBox="0 0 336 224"
        role="img"
        aria-label={Math.min(spots.length, count) + " на поле, " + extra + " рядом, резерв " + reserve}
      >
        <defs>
          {colors.map(([a, b], k) => (
            <linearGradient key={k} id={id + k} x2=".28" y2="1">
              <stop stopColor={a} />
              <stop offset="1" stopColor={b} />
            </linearGradient>
          ))}
          <linearGradient id={id + "grass"} x2=".5" y2="1">
            <stop stopColor="#9ddb4e" />
            <stop offset=".48" stopColor="#56bc42" />
            <stop offset="1" stopColor="#2da045" />
          </linearGradient>
        </defs>
        {bench(reserve, 3)}
        <path d="M24 126 137 182.3 311.4 94v11L137 193.5 24 137Z" fill="#075e3f" />
        <path d="M24 126 137 182.3v11.2L24 137Z" fill="#178451" />
        <g transform="matrix(.91 -.46 .88 .44 24 126)">
          <rect width="192" height="128" fill={"url(#" + id + "grass)"} />
          {Array.from({ length: 6 }, (_, i) => (
            <rect key={i} x={i * 32} width="16" height="128" fill="#05783f" opacity=".19" />
          ))}
          <g stroke="white" strokeWidth="2" fill="none">
            <rect x="8" y="8" width="176" height="112" />
            <circle cx="96" cy="64" r="18" />
            <path d="M96 8v112M8 30h29v68H8m176-68h-29v68h29M8 45h11v38H8m176-38h-11v38h11M37 52q11 12 0 24m118-24q-11 12 0 24" />
            <circle cx="96" cy="64" r="2" fill="white" />
          </g>
        </g>
        {goal(190)}
        {training && (
          <>
            {[37, 60, 83, 106].map((x) => (
              <g key={x} transform={point(x, 64)}>
                <path fill="#fd6d13" stroke="#a54407" d="M-7 0 -2-14H2L7 0Q0 4-7 0Z" />
                <path d="M-4-7h8l1 3H-5Z" fill="white" />
              </g>
            ))}
            <g transform={point(139, 63)}>
              <circle r="7" stroke="#284132" fill="white" />
              <path d="m0-4 4 3-2 5h-5l-1-5Z" fill="#20372a" />
            </g>
          </>
        )}
        {spots.slice(0, count).map(([x, y], i) => chip(x, y, size ? i % 2 : 1, scale))}
        {goal(8)}
        {bench(third, 2)}
      </svg>
      {reserve > 0 && <div className="lime-reserve">Резерв {reserve}</div>}
      {extra > 0 && (
        <div className="lime-extra">
          {extra === third ? "3-я команда · " + third + "/" + size : "Ещё " + extra}
        </div>
      )}
    </div>
  );
}

export function LimeCard({
  game,
  now = Date.now(),
  timeZone,
}: {
  game: LimeGame;
  now?: number;
  timeZone?: string;
}) {
  const model = limeModel(game, now, timeZone);
  const { cost, state, closed, full, waiting, goal, target, count } = model;
  const place = game.location;
  const logo = resolveMediaUrl(game.club_logo_url);
  const address = [game.city, place?.address !== place?.title && place?.address].filter(Boolean).join(", ");
  return (
    <section className="lime-card" aria-label={game.title}>
      <div className="lime-hero">
        <div className="lime-row">
          <div
            className="lime-status"
            data-tone={closed ? "closed" : full ? "full" : waiting ? "waiting" : "open"}
          >
            {state}
          </div>
          <div className="lime-format" data-wide={model.training}>
            {model.format}
          </div>
        </div>
        <div className="lime-clock">
          <div className="lime-date">{model.day}</div>
          <div className="lime-hour">
            <time dateTime={game.start_at}>{model.start}</time>
            {model.end && (
              <div>
                <div>до</div>
                {model.end}
              </div>
            )}
          </div>
        </div>
        <LimePitch game={game} model={model} />
        {game.club_name && (
          <div className="lime-club">
            {logo ? (
              <img
                alt=""
                src={logo}
                onError={(e) => {
                  e.currentTarget.hidden = true;
                }}
              />
            ) : (
              <Shield />
            )}
            <div>{game.club_name}</div>
          </div>
        )}
      </div>
      <div className="lime-info">
        <div className="lime-price">
          <div>{cost || "Бесплатно"}</div>
          {cost && model.timing}
        </div>
        <div className="lime-name" role="heading" aria-level={2}>
          {game.title}
        </div>
        <div className="lime-loc">
          <MapPin />
          <div>
            {[place?.title || "Площадка уточняется", place?.setting].filter(Boolean).join(" · ")}
            {place?.hint && <span className="lime-hint"> · {place.hint}</span>}
          </div>
        </div>
        {address && <div className="lime-address">{address}</div>}
        {model.notes.map((note) => (
          <div key={String(note)} className="lime-note">
            {note}
          </div>
        ))}
        {game.program && (
          <details className="lime-note">
            <summary>Программа тренировки</summary>
            {game.program}
          </details>
        )}
      </div>
      <div className="lime-progress">
        <Users />
        {game.flexible_capacity ? count + " в составе" : count + " из " + game.max_players}
        <div className="lime-meter" aria-hidden="true">
          {target > 24 ? (
            <div style={{ width: Math.min(100, (count / target) * 100) + "%" }} />
          ) : (
            Array.from({ length: target }, (_, i) => <i key={i} data-on={i < count} />)
          )}
          {goal > 0 && goal < target && <em style={{ left: (goal / target) * 100 + "%" }} />}
        </div>
        {model.turnout}
      </div>
    </section>
  );
}
