import { MapPin, Shield, Users } from "lucide-react";
import { resolveMediaUrl } from "../../api/client";
import { limeModel, type LimeGame } from "./lime";
import "./lime.css";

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
        <img className="lime-pitch" src="/assets/yard/card.webp" alt="" />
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
        {game.reserve_count ? "Резерв · " + game.reserve_count : model.turnout}
      </div>
    </section>
  );
}
