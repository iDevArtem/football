import type { CSSProperties } from "react";
import { ChevronDown, ChevronUp, MapPin, Users } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { getPitchAsset } from "../MatchCard";
import { MemberRow } from "../MemberRow";
import { ClubCrest } from "../ui/ClubCrest";
import { SegmentedProgress } from "./SegmentedProgress";
import {
  formatHomeMatchWhen,
  getHomeMatchCta,
  getMatchVenue,
} from "./homeUtils";

export function SoccerBallGlyph({ size = 54 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 48 48"
      aria-hidden="true"
      fill="currentColor"
    >
      <circle
        cx="24"
        cy="24"
        r="20"
        stroke="currentColor"
        fill="none"
        strokeWidth="3.4"
      />
      <path d="m24 14 9 7-3.5 10.5h-11L15 21ZM14 7l10-3 9 3-9 3zm-9 9 5 1-1 8-5 4zm38 0-5 1 1 8 5 4zM9 36l8 1 3 6-6-1zm30 0-8 1-3 6 6-1z" />
      <path
        d="M24 9v7M8 19l9 3m23-3-9 3m-12 8-4 9m14-9 4 9"
        stroke="currentColor"
        strokeWidth="2.5"
      />
    </svg>
  );
}

export interface MatchEventCardProps {
  game: GameSummary;
  currentUserId: string | null;
  expanded: boolean;
  onToggleExpand: () => void;
  onOpen: () => void;
}

export function MatchEventCard({
  game,
  currentUserId,
  expanded,
  onToggleExpand,
  onOpen,
}: MatchEventCardProps) {
  const { time, dayLabel, durationLabel } = formatHomeMatchWhen(
    game.start_at,
    game.duration_minutes
  );
  const venue = getMatchVenue(game);
  const displayClubOrTitle = game.club_name || game.title || "Открытый сбор";
  const hasPricePerPlayer = game.price > 0;
  const costValue = hasPricePerPlayer ? game.price : game.hourly_rate;
  const costUnit = hasPricePerPlayer ? "чел." : "час";

  const { label: ctaLabel } = getHomeMatchCta(game, currentUserId);

  const activeRoster = (game.participants ?? []).filter(
    (p) => p.status === "confirmed" || p.status === "reserve"
  );

  const statusNote =
    game.reserve_count > 0
      ? `+${game.reserve_count} в резерве`
      : (game.friends_allowed || game.status === "friends_allowed") &&
          game.confirmed_count < game.max_players
        ? "+ Друзья"
        : "";

  return (
    <article
      className="gm-fixture"
      style={{ "--pic": `url(${getPitchAsset(game.id)})` } as CSSProperties}
    >
      <button
        type="button"
        className="gm-open"
        onClick={onOpen}
        aria-label={`${game.title}, ${displayClubOrTitle}, ${dayLabel}, ${time}, ${venue}`}
      >
        <span className="gm-clock">
          <strong>{time}</strong>
          <span>
            {dayLabel}
            <small>{durationLabel}</small>
          </span>
        </span>

        <span className="gm-crest">
          {game.club_id || game.club_name ? (
            <ClubCrest
              clubId={game.club_id}
              name={game.club_name || "Клуб"}
              size={54}
            />
          ) : (
            <SoccerBallGlyph size={50} />
          )}
        </span>

        <b className="gm-name">{displayClubOrTitle}</b>

        <span className="gm-location">
          <MapPin size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
          <span>{venue}</span>
        </span>

        <span className="gm-cost">
          <b>{costValue} ₴</b> / {costUnit}
        </span>
      </button>

      <div className="gm-join">
        <button
          type="button"
          className="gm-team"
          aria-expanded={expanded}
          aria-label={`${expanded ? "Скрыть" : "Показать"} состав · ${game.confirmed_count} из ${game.max_players} · ${displayClubOrTitle}`}
          onClick={onToggleExpand}
        >
          <span className="gm-count">
            <Users size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
            <b>
              {game.confirmed_count}/{game.max_players}
            </b>
            {expanded ? (
              <ChevronUp
                size={15}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            ) : (
              <ChevronDown
                size={15}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            )}
            {statusNote ? <small>{statusNote}</small> : null}
          </span>
          <SegmentedProgress
            confirmed={game.confirmed_count}
            maxPlayers={game.max_players}
            playersPerTeam={game.players_per_team}
          />
        </button>

        <button type="button" className="gm-play" onClick={onOpen}>
          {ctaLabel}
        </button>
      </div>

      {expanded ? (
        <div className="gm-roster">
          <b>{game.title}</b>
          <p>
            {game.format_description}
            {game.reserve_count > 0 ? ` · В резерве ${game.reserve_count}` : ""}
          </p>
          <div className="brief">
            {game.participants === undefined ? (
              <div className="quiet">Загрузка состава...</div>
            ) : activeRoster.length === 0 ? (
              <div className="quiet">Пока никого нет</div>
            ) : (
              activeRoster.map((participant, index) => (
                <MemberRow
                  key={participant.id}
                  participant={participant}
                  index={index}
                  game={game}
                  brief
                  canLinkPlayers={Boolean(currentUserId)}
                />
              ))
            )}
          </div>
        </div>
      ) : null}
    </article>
  );
}
