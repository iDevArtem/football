import { LockKeyhole, MapPin, Play, RotateCcw } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { ClubCrest } from "../ui/ClubCrest";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { GameButton } from "./GameButton";
import { SoccerBallGlyph } from "./MatchEventCard";
import {
  formatHomeMatchWhen,
  getMatchVenue,
  isPubliclyVisiblePlayer,
} from "./homeUtils";

export interface UpcomingMatchTicketProps {
  game: GameSummary | null;
  onOpenGame: (gameId: string) => void;
  hasActiveFilters?: boolean;
  onResetFilters?: () => void;
}

export function UpcomingMatchTicket({
  game,
  onOpenGame,
  hasActiveFilters = false,
  onResetFilters,
}: UpcomingMatchTicketProps) {
  if (!game) {
    return (
      <aside
        className="gm-ticket gm-ticket-empty"
        aria-label="Ближайшая игра"
      >
        <div className="gm-tear" aria-hidden="true" />
        <div className="gm-ticket-body">
          <b className="gm-caption">Ближайшая игра</b>
          <p className="gm-ticket-empty-text">
            {hasActiveFilters
              ? "По выбранным фильтрам матчей нет."
              : "Активных открытых сборов пока нет."}
          </p>
          {hasActiveFilters && onResetFilters ? (
            <GameButton
              onClick={onResetFilters}
              icon={
                <RotateCcw
                  size={20}
                  strokeWidth={2}
                  className="i"
                  aria-hidden="true"
                />
              }
            >
              Сбросить фильтры
            </GameButton>
          ) : null}
        </div>
      </aside>
    );
  }

  const { time, dayLabel } = formatHomeMatchWhen(
    game.start_at,
    game.duration_minutes
  );
  const venue = getMatchVenue(game);
  const clubLabel = game.club_name || game.title || "Открытый сбор";

  const activeRoster = (game.participants ?? []).filter(
    (p) => p.status === "confirmed" || p.status === "reserve"
  );
  const previewParticipants = activeRoster.slice(0, 4);
  const fallbackLockedCount =
    previewParticipants.length === 0
      ? Math.min(4, Math.max(0, game.confirmed_count))
      : 0;

  return (
    <aside className="gm-ticket" aria-label="Ближайшая игра">
      <div className="gm-tear" aria-hidden="true" />
      <div className="gm-ticket-body">
        <b className="gm-caption">Ближайшая игра</b>

        <div className="gm-when">
          <strong>{time}</strong>
          <b>{dayLabel}</b>
        </div>

        <div className="gm-host">
          {game.club_id || game.club_name ? (
            <ClubCrest
              clubId={game.club_id}
              name={game.club_name || "Клуб"}
              size={56}
            />
          ) : (
            <SoccerBallGlyph size={52} />
          )}
          <div>
            <strong>{clubLabel}</strong>
            <span>
              <MapPin
                size={17}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />{" "}
              {venue}
            </span>
          </div>
        </div>

        <div className="gm-slots">
          {previewParticipants.map((participant) => {
            const visible = isPubliclyVisiblePlayer(participant);
            return (
              <span key={participant.id}>
                {visible ? (
                  <PlayerAvatar
                    name={participant.display_name}
                    avatarUrl={participant.avatar_url}
                    size={48}
                  />
                ) : (
                  <LockKeyhole
                    size={19}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                )}
              </span>
            );
          })}

          {Array.from({ length: fallbackLockedCount }, (_, idx) => (
            <span key={`locked-${idx}`}>
              <LockKeyhole
                size={19}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            </span>
          ))}

          <b>
            {game.confirmed_count}/{game.max_players}
          </b>
        </div>

        <GameButton
          onClick={() => onOpenGame(game.id)}
          icon={
            <Play
              size={22}
              strokeWidth={2}
              className="i gm-play-icon"
              aria-hidden="true"
            />
          }
        >
          Открыть матч
        </GameButton>
      </div>
    </aside>
  );
}
