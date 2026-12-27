import { PreviewCard } from "../ui/Presence";
import { LoadingState } from "../ui/Feedback";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronRight, MapPin, Route, Shirt, Users } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import type { LiveSummary } from "../../types/live";
import { useGameData } from "../../hooks/useGameData";
import { useLiveSession } from "../../hooks/useLiveSession";
import { openMapsLocation } from "../../utils/pwa";
import { MemberRow } from "../MemberRow";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { gameRoster, gameTerms, placeLabel, directions } from "../game/lobby";
import { formatHomeMatchWhen, getHomeMatchCta, getMatchVenue, isPubliclyVisiblePlayer } from "./homeUtils";
import { kits } from "./kitArt";
import { completed, freePlaces, scoreLine, acceptingReserves } from "./schedule";

function Score({
  gameId,
  summary,
  refresh,
}: {
  gameId: string;
  summary: LiveSummary;
  refresh: () => Promise<void>;
}) {
  const { live, stale, message } = useLiveSession(gameId, summary, true, refresh);
  if (!live) return message ? <p role="alert">{message}</p> : <LoadingState>Загружаем табло…</LoadingState>;
  const line = scoreLine(live);
  if (!line) return null;
  const { left, right, score, caption } = line;
  return (
    <div className="games-score" aria-live="polite">
      <small>{stale ? "Нет связи · последний счёт" : caption}</small>
      <span>
        <Shirt fill={kits[left.color]} size={20} />
        {left.name}
      </span>
      <b>{score}</b>
      <span>
        {right.name}
        <Shirt fill={kits[right.color]} size={20} />
      </span>
    </div>
  );
}

export function MatchPreview({
  game,
  uid,
  now,
  roster,
  open,
}: {
  game: GameSummary;
  uid?: string;
  now: number;
  roster: () => void;
  open: () => void;
}) {
  const ended = completed(game);
  const live = game.status === "game_started";
  const detail = useGameData<GameSummary>(uid && (live || ended) ? "/games/" + game.id : null, 30000);
  const summary = detail.data?.live_summary;
  const scoreboard =
    summary?.can_open && ["running", "paused", "break_time", "review", "final"].includes(summary.state);
  const { base, reserve, mine } = gameRoster(game, uid);
  const { time, dayLabel, durationLabel } = formatHomeMatchWhen(
    game.start_at,
    game.duration_minutes,
    new Date(now),
  );
  const { format, cost } = gameTerms(game);
  const cta = getHomeMatchCta(game, uid);
  const route = directions(game);
  const n = freePlaces(game, now);
  const waiting = acceptingReserves(game, now);
  // Feed entries omit private queue numbers and may include manual reserves.
  const note =
    game.status === "cancelled"
      ? "Игра отменена"
      : mine
        ? mine.status === "reserve"
          ? "Вы в резерве"
          : placeLabel(mine, base, reserve)
        : game.can_manage
          ? "Вы организатор"
          : n
            ? "Свободно " + n
            : waiting
              ? "Набор в резерв"
              : "Запись закрыта";
  const label =
    cta.label === "К оплате" ? cta.label : waiting && !mine && !game.can_manage ? "В резерв" : "Открыть игру";
  const venue = getMatchVenue(game);
  const faces = base.filter(isPubliclyVisiblePlayer).slice(0, 3);
  return (
    <PreviewCard className="games-preview" aria-label="Выбранная игра">
      <div className="games-meta">
        {live && (
          <strong>
            <i />
            LIVE
          </strong>
        )}
        <span>
          {dayLabel}, {time}
        </span>
        <span>{format}</span>
        <span>{durationLabel}</span>
      </div>
      <h2>{game.title}</h2>
      <p>
        <MapPin size={17} />
        {[game.club_name !== game.title && game.club_name, venue, game.city !== venue && game.city]
          .filter(Boolean)
          .join(" · ")}
      </p>
      {detail.error && (
        <button className="games-text" onClick={() => void detail.refresh()}>
          Обновить данные игры
        </button>
      )}
      {scoreboard && (
        <Score key={summary.session_id} gameId={game.id} summary={summary} refresh={detail.refresh} />
      )}
      <div className="games-occupancy">
        <button
          onClick={roster}
          aria-label={
            "Показать состав · " +
            game.confirmed_count +
            " из " +
            game.max_players +
            " · Резерв " +
            game.reserve_count
          }
        >
          <span className="games-faces">
            {faces.map((p) => (
              <PlayerAvatar key={p.id} name={p.display_name} avatarUrl={p.avatar_url} size={30} />
            ))}
            {!faces.length && <Users size={18} />}
          </span>
          {game.confirmed_count} из {game.max_players}
          {game.reserve_count > 0 && <small title="В резерве">+{game.reserve_count}</small>}
          <ChevronRight size={16} />
        </button>
        {!live && !ended && (
          <small>
            {note}
            {n > 0 && (game.friends_allowed || game.status === "friends_allowed")
              ? " · Можно с друзьями"
              : ""}
          </small>
        )}
        {!live && <b>{cost}</b>}
      </div>
      <div className="games-buttons">
        {scoreboard && (
          <Link className="games-action" to={"/cabinet/live/" + game.id}>
            {summary.state === "final" ? "Результаты" : "К табло"}
            <ArrowRight size={19} />
          </Link>
        )}
        <button className={scoreboard ? "games-secondary" : "games-action"} onClick={open}>
          {label}
          {!scoreboard && <ArrowRight size={19} />}
        </button>
        {route && !scoreboard && (
          <button
            className="games-route"
            aria-label="Построить маршрут"
            onClick={() => openMapsLocation(route)}
          >
            <Route size={21} />
          </button>
        )}
      </div>
    </PreviewCard>
  );
}

export function MatchRoster({ game, uid }: { game: GameSummary; uid?: string }) {
  const { base, reserve } = gameRoster(game, uid);
  return (
    <div className="games-roster">
      <p>
        {game.title} · {gameTerms(game).format}
      </p>
      {!game.participants ? (
        <p>Состав пока недоступен</p>
      ) : (
        <>
          <h3>
            Основа · {game.confirmed_count} из {game.max_players}
          </h3>
          {!base.length && <p>Пока никто не записался</p>}
          {base.map((p, index) => (
            <MemberRow key={p.id} participant={p} index={index} game={game} brief canLinkPlayers={!!uid} />
          ))}
          {!!reserve.length && (
            <>
              <h3>Резерв · {reserve.length}</h3>
              {reserve.map((p, index) => (
                <div key={p.id}>
                  <MemberRow participant={p} index={index} game={game} brief canLinkPlayers={!!uid} />
                  {p.queue_number !== undefined && <small>{placeLabel(p, base, reserve)}</small>}
                </div>
              ))}
            </>
          )}
        </>
      )}
    </div>
  );
}
