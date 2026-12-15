// frontend/src/components/GameHeroBanner.tsx
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import {
  ExternalLink,
  LockKeyhole,
  MapPin,
  Tickets,
  Wallet,
} from "lucide-react";
import type { GameSummary } from "../types/domain";
import { isStandalonePwa, openMapsLocation } from "../utils/pwa";
import { formatMatchWhen, getPitchAsset } from "./MatchCard";
import { GameStateBadge } from "./ui/Badges";
import { ClubCrest } from "./ui/ClubCrest";

export interface GameHeroBannerProps {
  game: GameSummary;
  hubCta?: boolean;
  onOpenGame?: () => void;
}

export function GameHeroBanner({
  game,
  hubCta = false,
  onOpenGame,
}: GameHeroBannerProps) {
  const { time, dayLabel, subLabel } = formatMatchWhen(
    game.start_at,
    game.duration_minutes
  );

  const venueLabel =
    game.location?.title?.trim() ||
    game.location?.address?.trim() ||
    game.city?.trim() ||
    "Площадка не указана";

  const hasCoords =
    typeof game.location?.latitude === "number" &&
    typeof game.location?.longitude === "number";

  const searchParts = [
    game.city?.trim(),
    game.location?.title?.trim(),
    game.location?.address?.trim(),
  ].filter(Boolean);

  const mapsUrl = hasCoords
    ? `https://www.google.com/maps/search/?api=1&query=${game.location!.latitude},${game.location!.longitude}`
    : searchParts.length > 0
      ? `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(
          searchParts.join(" ")
        )}`
      : null;

  const clubLabel = game.club_name || "Открытый сбор";
  const clubTarget = game.club_id ? `/cabinet/clubs/${game.club_id}` : "/";

  return (
    <section
      className="gamehero"
      style={{ "--pic": `url(${getPitchAsset(game.id)})` } as CSSProperties}
    >
      <div className="row wrap">
        <GameStateBadge status={game.status} label={game.status_label} />

        <Link to={clubTarget} className="row tiny">
          {game.club_id || game.club_name ? (
            <ClubCrest
              clubId={game.club_id}
              name={clubLabel}
              size={28}
            />
          ) : null}
          <span>{clubLabel}</span>
        </Link>

        {!game.is_public ? (
          <span title="Приватная игра" aria-label="Приватная игра">
            <LockKeyhole
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
          </span>
        ) : null}
      </div>

      <h1>{game.title}</h1>

      <div className="when">
        <strong>{time}</strong>
        <span>
          {dayLabel}
          <small>{subLabel}</small>
        </span>
      </div>

      <div className="row wrap">
        {mapsUrl ? (
          <a
            className="row tiny"
            aria-label="Открыть в Google Maps"
            href={mapsUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={(e) => {
              if (isStandalonePwa()) {
                e.preventDefault();
                openMapsLocation(mapsUrl);
              }
            }}
          >
            <MapPin
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>{venueLabel}</span>
            <ExternalLink
              size={14}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
          </a>
        ) : (
          <span className="row tiny">
            <MapPin
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>{venueLabel}</span>
          </span>
        )}

        <b className="row tiny">
          <Wallet
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>
            {game.price > 0 ? `${game.price} ₴ / чел. · ` : ""}
            {game.hourly_rate} ₴ / час
          </span>
        </b>
      </div>

      {hubCta ? (
        <div>
          {onOpenGame ? (
            <button
              type="button"
              className="btn primary"
              onClick={onOpenGame}
            >
              <Tickets
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Открыть матч</span>
            </button>
          ) : (
            <Link to={`/cabinet/games/${game.id}`} className="btn primary">
              <Tickets
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Открыть матч</span>
            </Link>
          )}
        </div>
      ) : null}
    </section>
  );
}
