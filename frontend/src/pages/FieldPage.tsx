import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarDays, History, ChevronRight, MapPin, Medal, Play, Radio, Trophy } from "lucide-react";
import { FieldPitch } from "../components/home/FieldPitch";
import { HomeHero } from "../components/home/HomeHero";
import { BoardFrame } from "../components/home/BoardFrame";
import { fieldGame, myEntry } from "../components/home/field";
import { gameRoster, placeLabel } from "../components/game/lobby";
import { formatHomeMatchWhen, getMatchVenue } from "../components/home/homeUtils";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useLiveSession } from "../hooks/useLiveSession";
import type { GameSummary, User } from "../types/domain";
import { awards, type Football, type Meeting } from "../types/football";
import type { Live, State } from "../types/live";
import { parseUtcDate } from "../utils/dates";
import { activeVotes, recentResults } from "../components/football/profile";
import { votePath } from "../utils/football";
import { clockText, remaining } from "../utils/liveClock";
import "../styles/field.css";

const states: Record<State, string> = {
  draft: "Подготовка",
  ready: "Команды готовы",
  running: "Идёт матч",
  paused: "Пауза",
  break_time: "Перерыв",
  review: "Проверка итога",
  final: "Итоги",
  aborted: "Игра остановлена",
};

function Timer({ start, live, offset }: { start: number; live?: Live; offset: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick((t) => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const clock = live && (live.clocks.change ?? live.clocks.period ?? live.clocks.overall);
  const now = performance.now() + offset;
  const resume = live?.current_match?.auto_resume_at;
  if (resume > now) return <strong className="field-clock">Пауза · {clockText(resume - now)}</strong>;
  const ms = clock ? remaining(clock, now) : start - Date.now();
  if (!clock && !(ms > 0)) return null;
  return <strong className="field-clock">{clockText(ms)}</strong>;
}

function GameScene({ game, user, refresh, selected }: {
  game: GameSummary; user: User; refresh: () => Promise<void>; selected: boolean;
}) {
  const summary = game.live_summary;
  const open = !!summary?.can_open && !["aborted", "final"].includes(summary.state);
  const { live, offset, stale, message } = useLiveSession(game.id, summary ?? {}, open, refresh);
  const me = myEntry(game, user.id);
  const { base, reserve: queue } = gameRoster(game, user.id);
  const reserve = me?.status === "reserve";
  const { dayLabel, time } = formatHomeMatchWhen(game.start_at, game.duration_minutes);
  const match = live?.current_match;
  const teamName = (id: string) => live.teams.find((t) => t.id === id)?.name || id;
  const started = game.status === "game_started";
  const onPitch =
    match && me && match.pair.some((id) => (match.field?.[id] ?? match.lineups[id]).includes(me.id));
  const entry = onPitch
    ? "Вы на поле"
    : reserve
      ? placeLabel(me, base, queue)
      : me
        ? match
          ? "Вне поля"
          : "Вы в основе"
        : "Организатор";
  return (
    <>
      <section className="field-event">
        <div className="field-status">
          {open ? states[live?.state ?? summary.state] : started ? "Игра началась"
            : selected ? "Выбранная игра" : "Ближайшая игра"}
          {(!started || live) && live?.state !== "review" && (
            <Timer start={parseUtcDate(game.start_at)?.getTime()} live={live} offset={offset} />
          )}
        </div>
        {match ? (
          <h2 className="field-score">
            <span>{teamName(match.pair[0])}</span>
            <strong>{match.score.join(" : ")}</strong>
            <span>{teamName(match.pair[1])}</span>
          </h2>
        ) : (
          <h2>{game.title}</h2>
        )}
        <p>
          <CalendarDays size={16} />
          {dayLabel}, {time} · {entry}
        </p>
        <p>
          <MapPin size={16} />
          {getMatchVenue(game)}
        </p>
        {open && stale && <small role="status">{message || "Обновляем данные табло…"}</small>}
        <Link className="games-action" to={(open ? "/cabinet/live/" : "/cabinet/games/") + game.id}>
          {open ? <Radio size={20} /> : <Play size={18} />}
          {open ? "Перейти в LIVE" : reserve ? "Смотреть состав" : "Открыть игру"}
        </Link>
      </section>
      {open && !live ? (
        <div className="field-board">
          <LoadingState>Загружаем расстановку…</LoadingState>
        </div>
      ) : (
        <FieldPitch key={live?.teams.length ? "teams" : "preview"} game={game} user={user} live={live} />
      )}
    </>
  );
}

function FreeScene({ user, vote }: { user: User | null; vote?: Meeting }) {
  return (
    <>
      <section className="field-event">
        <div className="field-status">{vote ? "Встреча завершена" : "Быстрая игра"}</div>
        <h2>{vote ? vote.title : "Сыграем в футбол?"}</h2>
        {vote && (
          <p>
            Победы {vote.won} · Ничьи {vote.drawn} · Поражения {vote.lost}
          </p>
        )}
        <Link className="games-action" to={vote ? votePath(vote.game_id) : "/games"}>
          {vote ? <Trophy size={18} /> : <Play size={18} />}
          {vote ? "Голосовать за MVP" : "Найти игру"}
        </Link>
      </section>
      <FieldPitch user={user} />
    </>
  );
}

function Progress({ data, vote }: { data: Football; vote?: Meeting }) {
  const recent = recentResults(data.history ?? []);
  const earned = data.achievements ?? [];
  return (
    <section className="field-progress">
      {vote && (
        <Link className="field-vote" to={votePath(vote.game_id)}>
          <Trophy size={17} />
          Выбрать MVP · {vote.title}
        </Link>
      )}
      <Link className="field-heading" to="/cabinet/profile?tab=rating">
        Моя форма <ChevronRight size={18} />
      </Link>
      {recent.length ? (
        <div className="field-results">
          {recent.map(({ row, game: m }) => (
            <Link
              key={row.game_id + m.match_id}
              to={"/cabinet/games/" + row.game_id}
              data-outcome={m.outcome}
              title={row.title}
              aria-label={row.title + " · " + m.score.join(" : ")}
            >
              {m.score.join(" : ")}
            </Link>
          ))}
        </div>
      ) : (
        <p>Здесь появятся результаты последних пяти мини-матчей.</p>
      )}
      <Link className="field-heading" to="/cabinet/profile?tab=awards">
        Достижения <ChevronRight size={18} />
      </Link>
      <div className="field-awards">
        {earned.length ? (
          earned.map((a) => (
            <Link key={a.code} to={a.game_id ? "/cabinet/games/" + a.game_id : "/cabinet/profile?tab=awards"}>
              <Medal size={18} />
              {awards[a.code]}
            </Link>
          ))
        ) : (
          <p>Сыграйте первую встречу в Live, чтобы получить медаль.</p>
        )}
      </div>
    </section>
  );
}

export default function FieldPage() {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const match = params.get("match");
  const { user, loading } = useAuth();
  const games = useGameData<GameSummary[]>(user ? "/games/my" : null);
  const profile = useGameData<Football>(user ? "/football/me" : null, 60000);
  const now = Date.now();
  const next = user && fieldGame(games.data ?? [], user.id, now, match);
  const detail = useGameData<GameSummary>(next ? "/games/" + next.id : null);
  const refresh = useCallback(async () => {
    await Promise.all([games.refresh(), detail.refresh(), profile.refresh()]);
  }, [games.refresh, detail.refresh, profile.refresh]);
  const vote = activeVotes(profile.data?.history ?? [], now)[0];
  const error = games.error || detail.error;
  const game = detail.data;
  const active = user && game && fieldGame([game], user.id, now);
  return (
    <BoardFrame
      className="field-page"
      city={user?.city}
      location={
        <Link className="call-location" to={match ? "/cabinet/games?match=" + encodeURIComponent(match) : "/cabinet/games"}>
          <CalendarDays size={18} />
          <span>Мои игры</span>
        </Link>
      }
      shortcut={
        <Link
          className="games-history"
          aria-label="История игр"
          title="История игр"
          to="/cabinet/games/history"
        >
          <History size={20} />
        </Link>
      }
      action={{ label: "Создать игру", onClick: () => navigate("/games/new") }}
    >
      <div className="hub" aria-label="Моё поле" role="region" tabIndex={0}>
        {(games.stale || detail.stale) && <ErrorState retry={refresh}>{games.stale || detail.stale}</ErrorState>}
        {loading ? (
          <LoadingState>Открываем поле…</LoadingState>
        ) : (
          <>
            {error ? (
              <section className="field-event">
                <ErrorState retry={refresh}>{error}</ErrorState>
              </section>
            ) : games.loading || detail.loading ? (
              <div className="field-event">
                <LoadingState>Проверяем игры…</LoadingState>
              </div>
            ) : active ? (
              <GameScene
                key={user.id + game.id + game.live_summary?.session_id}
                selected={!!match}
                user={user}
                game={game}
                refresh={refresh}
              />
            ) : match && user ? (
              <section className="field-event">
                <p>Эта встреча больше недоступна на поле.</p>
                <Link className="games-secondary" to="/cabinet/games">Мои игры</Link>
              </section>
            ) : (
              <FreeScene user={user} vote={vote} />
            )}
            <HomeHero user={user} data={profile.data} />
            {profile.error && (
              <section className="field-progress">
                <ErrorState retry={profile.refresh}>{profile.error}</ErrorState>
              </section>
            )}
            {profile.data && <Progress data={profile.data} vote={active ? vote : undefined} />}
          </>
        )}
      </div>
    </BoardFrame>
  );
}
