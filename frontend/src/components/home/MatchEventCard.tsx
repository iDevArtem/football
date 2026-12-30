import { Link } from "react-router-dom";
import type { ScheduledLesson } from "../../types/training";
import { ChevronRight, LockKeyhole } from "lucide-react";
import { canRegister, gathering, countLabel, hasTeams, isLive, turnout } from "../game/lobby";
import { isTraining } from "../../utils/createGame";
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
  if (game.status === "game_started") return ["live", isLive(game) ? "LIVE" : isTraining(game.kind) ? "Идёт тренировка" : "Идёт игра"];
  if (game.status === "payment_collection") {
    if (game.my_payment?.debt && game.my_payment.refund_due && !game.can_manage) return ["pay", "Долг и возврат"];
    return [game.my_payment && !game.my_payment.debt && !game.my_payment.refund_due ? "joined" : "pay", player.label];
  }
  if (completed(game)) return ["done", game.score?.join(":") || "Завершена"];
  if (player.isJoined) return [player.isReserve ? "reserve" : "joined", player.label];
  if (game.can_manage) return ["manager", "Организатор"];
  const n = freePlaces(game, now);
  if (n) return ["open", game.flexible_capacity ? "Набор" : places(n)];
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
    <button className="games-row" data-started={tone === "live" || undefined} data-recruiting={game.recruiting || undefined} aria-pressed={selected} onClick={onSelect}>
      <span className="games-hour">
        <time dateTime={game.start_at} aria-label={dayLabel + " " + time}>
          {time}
        </time>
        <small>
          {hasTeams(game) && game.players_per_team && !(game.teams_count > 2)
            ? game.players_per_team + "×" + game.players_per_team
            : game.duration_minutes + " мин"}
        </small>
      </span>
      <span className="games-name">
        <b>
          {!game.is_public && <LockKeyhole size={13} aria-label="Закрытая игра" />}
          {title}
        </b>
        <small>{[game.recruiting ? "Нужны игроки" : gathering(game) && "Сбор игроков", isTraining(game.kind) && "Любительская тренировка", game.club_name !== title && game.club_name, venue, game.coach && "Тренер " + game.coach].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="games-count" data-tone={tone}>
        <strong>{label}</strong>
        <small>
          {game.target_players && canRegister(game, now) ? turnout(game) : countLabel(game)}
        </small>
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  );
}

export function LessonRow({ lesson: x, now }: { lesson: ScheduledLesson; now: number }) {
  const start = new Date(x.start).toISOString();
  const { time, dayLabel } = formatHomeMatchWhen(start, x.duration, new Date(now));
  const state = x.state === "finished" ? "Завершена" : x.state === "cancelled" ? "Отменена"
    : x.state === "running" ? "Идёт" : x.state === "draft" ? "Черновик"
    : x.my?.state === "main" ? "В составе" : x.my?.state === "reserve" ? "В резерве"
    : x.mine ? "Организатор" : x.invited ? "Приглашение" : x.count >= x.capacity ? "Резерв" : "Набор";
  return (
    <Link className="games-row" to={"/training?tab=mine&" + (x.mine ? "work" : "player") + "=1&lesson=" + encodeURIComponent(x.id)}>
      <span className="games-hour">
        <time dateTime={start} aria-label={dayLabel + " " + time}>{time}</time>
        <small>{x.duration} мин</small>
      </span>
      <span className="games-name">
        <b>{x.title}</b>
        <small>{["Занятие", x.place, x.host].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="games-count"><strong>{state}</strong><small>{x.count} из {x.capacity}</small></span>
      <ChevronRight size={17} />
    </Link>
  );
}
