// frontend/src/components/GameHeroBanner.tsx
import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import {
  ExternalLink,
  LockKeyhole,
  MapPin,
  Wallet,
} from "lucide-react";
import type { GameSummary } from "../types/domain";
import { isStandalonePwa, openMapsLocation } from "../utils/pwa";
import { formatMatchWhen } from "../utils/dates";
import { gameLabel, gameTerms } from "./game/lobby";
import { GameStateBadge } from "./ui/Badges";
import { ClubCrest } from "./ui/ClubCrest";

function getPitchAsset(gameId: string): string {
  if (!gameId) return new URL("../../assets/pitch0.webp", import.meta.url).href;
  let hash = 2166136261;
  for (let i = 0; i < gameId.length; i += 1) {
    hash ^= gameId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % 3;
  return new URL(`../../assets/pitch${index}.webp`, import.meta.url).href;
}

export function GameHeroBanner({ game }: { game: GameSummary }) {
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

  const clubLabel = gameLabel(game);

  return (
    <section
      className="gamehero"
      style={{ "--pic": `url(${getPitchAsset(game.id)})` } as CSSProperties}
    >
      <div className="row wrap">
        <GameStateBadge status={game.status} label={game.status_label} />

        {game.club_id ? (
          <Link to={`/cabinet/clubs/${game.club_id}`} className="row tiny">
            <ClubCrest clubId={game.club_id} name={clubLabel} size={28} />
            <span>{clubLabel}</span>
          </Link>
        ) : (
          <span className="tiny">{clubLabel}</span>
        )}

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
      {game.score && <strong>Счёт · {game.score.join(":")}</strong>}
      {game.coach && <p>Тренер · {game.coach}</p>}
      {game.program && <p>{game.program}</p>}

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
            {gameTerms(game).cost}
          </span>
        </b>
      </div>
    </section>
  );
}
