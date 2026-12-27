import { ChevronRight, LockKeyhole } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { getHomeMatchCta, getMatchVenue, formatHomeMatchWhen } from "./homeUtils";
import { completed, freePlaces, acceptingReserves } from "./schedule";

export function SoccerBallGlyph({ size = 54 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 48 48" aria-hidden="true" fill="currentColor">
      <circle cx="24" cy="24" r="20" stroke="currentColor" fill="none" strokeWidth="3.4" />
      <path d="m24 14 9 7-3.5 10.5h-11L15 21ZM14 7l10-3 9 3-9 3zm-9 9 5 1-1 8-5 4zm38 0-5 1 1 8 5 4zM9 36l8 1 3 6-6-1zm30 0-8 1-3 6 6-1z" />
      <path d="M24 9v7M8 19l9 3m23-3-9 3m-12 8-4 9m14-9 4 9" stroke="currentColor" strokeWidth="2.5" />
    </svg>
  );
}

function places(n: number) {
  const end = n % 10;
  return (
    n +
    " " +
    (n % 100 >= 11 && n % 100 <= 14
      ? "мест"
      : end === 1
        ? "место"
        : end >= 2 && end <= 4
          ? "места"
          : "мест")
  );
}

function status(game: GameSummary, uid: string, now: number) {
  if (game.status === "cancelled") return ["closed", "Отменена"];
  const player = getHomeMatchCta(game, uid);
  if (game.status === "game_started") return ["live", "LIVE"];
  if (completed(game)) return player.label === "К оплате" ? ["pay", "К оплате"] : ["done", "Завершена"];
  if (player.isJoined) return [player.isReserve ? "reserve" : "joined", player.label];
  if (game.can_manage) return ["manager", "Организатор"];
  const n = freePlaces(game, now);
  if (n) return ["open", places(n)];
  if (acceptingReserves(game, now)) return ["reserve", "Резерв"];
  return ["closed", "Запись закрыта"];
}

export function MatchEventCard({
  game,
  selected,
  uid,
  now,
  when,
  onSelect,
}: {
  game: GameSummary;
  selected: boolean;
  uid?: string;
  now: number;
  when: ReturnType<typeof formatHomeMatchWhen>;
  onSelect: () => void;
}) {
  const [tone, label] = status(game, uid, now);
  const { time, dayLabel } = when;
  const venue = getMatchVenue(game);
  const title = game.title || game.club_name || "Футбол";
  return (
    <button className="games-row" aria-pressed={selected} onClick={onSelect}>
      <span className="games-hour">
        <time dateTime={game.start_at} aria-label={dayLabel + " " + time}>
          {time}
        </time>
        <small>
          {game.players_per_team && !(game.teams_count > 2)
            ? game.players_per_team + "×" + game.players_per_team
            : game.duration_minutes + " мин"}
        </small>
      </span>
      <span className="games-name">
        <b>
          {!game.is_public && <LockKeyhole size={13} aria-label="Закрытая игра" />}
          {title}
        </b>
        <small>{[game.club_name !== title && game.club_name, venue].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="games-count" data-tone={tone}>
        <strong>{label}</strong>
        <small>
          {game.confirmed_count} из {game.max_players}
        </small>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}
