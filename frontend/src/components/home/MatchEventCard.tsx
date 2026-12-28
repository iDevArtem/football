import { ChevronRight, LockKeyhole } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import { getHomeMatchCta, getMatchVenue, formatHomeMatchWhen } from "./homeUtils";
import { completed, freePlaces, acceptingReserves } from "./schedule";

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
  const player = getHomeMatchCta(game, uid, now);
  if (game.status === "game_started") return ["live", "LIVE"];
  if (game.status === "payment_collection") {
    if (game.my_payment?.debt && game.my_payment.refund_due && !game.can_manage) return ["pay", "Долг и возврат"];
    return [game.my_payment && !game.my_payment.debt && !game.my_payment.refund_due ? "joined" : "pay", player.label];
  }
  if (completed(game)) return ["done", "Завершена"];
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
