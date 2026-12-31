import { SavedPoster } from "../game/MatchPoster";
import { LimeCard } from "../game/LimeCard";
import { PreviewCard } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { Link } from "react-router-dom";
import { ArrowRight, ChevronRight, MapPin, Route, Shirt, Users } from "lucide-react";
import type { GameSummary } from "../../types/domain";
import type { LiveSummary } from "../../types/live";
import { useGameData } from "../../hooks/useGameData";
import { useGameJoin } from "../../hooks/useGameJoin";
import { useLiveSession } from "../../hooks/useLiveSession";
import { openMapsLocation } from "../../utils/pwa";
import { MemberRow } from "../MemberRow";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { noPlaces, beforeKickoff, countLabel, hasTeams, isLive, gameRoster, gameTerms, placeLabel, directions, canRegister } from "../game/lobby";
import { KYIV_TIMEZONE, formatHomeMatchWhen, getMatchVenue, isPubliclyVisiblePlayer, personalPaymentLabel } from "./homeUtils";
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
  refresh,
  pin,
  stale,
}: {
  game: GameSummary;
  uid?: string;
  now: number;
  roster: () => void;
  open: () => void;
  refresh: () => Promise<unknown>;
  pin?: () => void;
  stale?: string;
}) {
  const signup = beforeKickoff(game);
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
  const { join, joining, confirmation } = useGameJoin(game, refresh);
  const direct = !!uid && !mine && !game.can_manage && !noPlaces(game) && canRegister(game, now);
  const personal = detail.data?.my_payment ?? game.my_payment;
  const collecting = game.status === "payment_collection";
  const route = directions(game);
  const n = freePlaces(game, now);
  const waiting = acceptingReserves(game, now);
  const note =
    game.status === "cancelled"
      ? "Игра отменена"
      : mine
        ? mine.status === "reserve" && mine.queue_number === undefined
          ? "Вы в резерве"
          : placeLabel(mine, base, reserve).replace(/^В /, "Вы в ")
        : game.can_manage
          ? "Вы организатор"
          : n
            ? game.flexible_capacity ? "Открытый набор" : "Свободно " + n
            : waiting
              ? "Набор в резерв"
              : "Запись закрыта";
  const label = collecting && game.can_manage ? "Управлять сбором"
    : collecting && personal ? "Расчёты" : direct ? "Детали" : "Открыть игру";
  const venue = getMatchVenue(game);
  const faces = base.filter(isPubliclyVisiblePlayer).slice(0, 3);
  return (
    <PreviewCard className="games-preview" aria-label="Выбранная игра">
      {confirmation}
      {signup ? (
        <SavedPoster game={game} showProgram>
          <LimeCard game={game} now={now} timeZone={KYIV_TIMEZONE} />
        </SavedPoster>
      ) : (
        <>
          <div className="games-meta">
            {live && (
              <strong>
                <i />
                {isLive(game) ? "LIVE" : "Идёт"}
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
        </>
      )}
      {(detail.error || detail.stale || stale) && (
        <ErrorState retry={() => Promise.all([refresh(), detail.refresh()])}>
          {detail.error || detail.stale || stale}
        </ErrorState>
      )}
      {!signup && game.coach && <p>Тренер · {game.coach}</p>}
      {!signup && game.program && <p>{game.program}</p>}
      {ended && game.score && <b>Счёт · {game.score.join(":")}</b>}
      {ended && game.finish_note && <p>{game.finish_note}</p>}
      {scoreboard && (
        <Score key={summary.session_id} gameId={game.id} summary={summary} refresh={detail.refresh} />
      )}
      <div className="games-occupancy">
        <button
          onClick={roster}
          aria-label={
            "Показать состав · " +
            countLabel(game) +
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
          {signup ? "Состав" : countLabel(game)}
          {!signup && game.reserve_count > 0 && <small title="В резерве">+{game.reserve_count}</small>}
          <ChevronRight size={16} />
        </button>
        {!live && !ended && (!signup || mine || game.can_manage) && (
          <small>
            {note}
          </small>
        )}
        {!live && !signup && <b>{collecting && personal ? (
          <>
            {personalPaymentLabel(personal)}
            {personal.friends > 0 && <small>С учётом друзей</small>}
          </>
        ) : cost}</b>}
      </div>
      <div className="games-buttons" data-join={direct || undefined}>
        {direct && (
          <button className="games-action" disabled={joining} onClick={() => {
            pin?.();
            void join(waiting);
          }}>
            {joining ? "Записываем…" : waiting ? "В резерв" : "Записаться"}
          </button>
        )}
        {scoreboard && (
          <Link className="games-action" to={"/cabinet/live/" + game.id}>
            {summary.state === "final" ? "Результаты" : "К табло"}
            <ArrowRight size={19} />
          </Link>
        )}
        <button className={scoreboard || direct ? "games-secondary" : "games-action"} onClick={open}>
          {label}
          {!scoreboard && !direct && <ArrowRight size={19} />}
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
      {hasTeams(game) && (mine || game.can_manage) && !ended && game.status !== "cancelled" && (
        <Link className="games-text" to={"/cabinet/games/" + game.id + "?lineup=1"}>Расстановка</Link>
      )}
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
            Основа · {countLabel(game)}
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
