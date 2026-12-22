import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, ChevronRight, MapPin, Medal, Play, Radio, Trophy } from "lucide-react";
import { FieldPitch } from "../components/home/FieldPitch";
import { HomeHero } from "../components/home/HomeHero";
import { GameButton } from "../components/home/GameButton";
import { fieldGame, myEntry } from "../components/home/field";
import { formatHomeMatchWhen, getMatchVenue } from "../components/home/homeUtils";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { useLiveSession } from "../hooks/useLiveSession";
import type { GameSummary, User } from "../types/domain";
import { awards, type Football, type Meeting } from "../types/football";
import type { Live, State } from "../types/live";
import { parseUtcDate } from "../utils/dates";
import { votePath } from "../utils/football";
import { clockText, remaining } from "../utils/liveClock";
import "../styles/field.css";

const states: Record<State, string> = {
  draft: "Подготовка", ready: "Команды готовы", running: "Идёт матч", paused: "Пауза",
  break_time: "Перерыв", review: "Проверка итога", final: "Итоги", aborted: "Игра остановлена",
};

function Timer({ start, live, offset }: { start: number; live?: Live; offset: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const timer = window.setInterval(() => tick(t => t + 1), 1000);
    return () => window.clearInterval(timer);
  }, []);
  const clock = live && (live.clocks.change ?? live.clocks.period ?? live.clocks.overall);
  const ms = clock ? remaining(clock, performance.now() + offset) : start - Date.now();
  if (!clock && !(ms > 0)) return null;
  return <strong className="field-clock">{clockText(ms)}</strong>;
}

function GameScene({ game, user, refresh }: { game: GameSummary; user: User; refresh: () => Promise<void> }) {
  const summary = game.live_summary;
  const open = !!summary?.can_open && !["aborted", "final"].includes(summary.state);
  const { live, offset, stale, message } = useLiveSession(game.id, summary ?? {}, open, refresh);
  const me = myEntry(game, user.id);
  const queue = game.participants?.filter(p => p.status === "reserve") ?? [];
  const reserve = me?.status === "reserve";
  const { dayLabel, time } = formatHomeMatchWhen(game.start_at, game.duration_minutes);
  const match = live?.current_match;
  const teamName = (id: string) => live.teams.find(t => t.id === id)?.name || id;
  const started = game.status === "game_started";
  const onPitch = match && me && match.pair.some(id => (match.field?.[id] ?? match.lineups[id]).includes(me.id));
  const entry = onPitch ? "Вы на поле" : reserve ? "Резерв · №" + (queue.findIndex(p => p.id === me.id) + 1)
    : me ? (match ? "Вне поля" : "Вы в основе") : "Организатор";
  return (
    <>
      <section className="field-event">
        <div className="gm-kicker">
          {open ? states[live?.state ?? summary.state] : started ? "Игра началась" : "Ближайшая игра"}
          {(!started || live) && live?.state !== "review" && <Timer start={parseUtcDate(game.start_at)?.getTime()} live={live} offset={offset} />}
        </div>
        {match ? (
          <h2 className="field-score">
            <span>{teamName(match.pair[0])}</span>
            <strong>{match.score.join(" : ")}</strong>
            <span>{teamName(match.pair[1])}</span>
          </h2>
        ) : <h2>{game.title}</h2>}
        <p><CalendarDays size={16} />{dayLabel}, {time} · {entry}</p>
        <p><MapPin size={16} />{getMatchVenue(game)}</p>
        {open && stale && <small role="status">{message || "Обновляем данные табло…"}</small>}
        <GameButton to={(open ? "/cabinet/live/" : "/cabinet/games/") + game.id}
          icon={open ? <Radio size={20} /> : <Play size={18} />}>
          {open ? "Перейти в Live" : reserve ? "Смотреть состав" : "Открыть игру"}
        </GameButton>
      </section>
      {open && !live ? <p className="field-board" role="status">Загружаем расстановку…</p> :
        <FieldPitch key={live?.teams.length ? "teams" : "preview"} game={game} user={user} live={live} />}
    </>
  );
}

function FreeScene({ user, vote }: { user: User | null; vote?: Meeting }) {
  return (
    <>
      <section className="field-event">
        <div className="gm-kicker">{vote ? "Встреча завершена" : "Быстрая игра"}</div>
        <h2>{vote ? vote.title : "Сыграем в футбол?"}</h2>
        {vote && <p>Победы {vote.won} · Ничьи {vote.drawn} · Поражения {vote.lost}</p>}
        <GameButton to={vote ? votePath(vote.game_id) : "/games"} icon={vote ? <Trophy size={18} /> : <Play size={18} />}>
          {vote ? "Голосовать за MVP" : "Найти игру"}
        </GameButton>
      </section>
      <FieldPitch user={user} />
    </>
  );
}

function Progress({ data, vote }: { data: Football; vote?: Meeting }) {
  const recent = (data.history ?? []).flatMap(row => [...row.games].reverse().map(m => ({
    ...m, meeting: row.game_id, title: row.title,
  }))).slice(0, 5);
  const earned = data.achievements ?? [];
  return (
    <section className="field-progress">
      {vote && <Link className="field-vote" to={votePath(vote.game_id)}><Trophy size={17} />Выбрать MVP · {vote.title}</Link>}
      <Link className="field-heading" to="/cabinet/profile?tab=rating">Моя форма <ChevronRight size={18} /></Link>
      {recent.length ? (
        <div className="field-results">
          {recent.map(m => (
            <Link key={m.meeting + m.match_id} to={"/cabinet/games/" + m.meeting} data-outcome={m.outcome}
              title={m.title} aria-label={m.title + " · " + m.score.join(" : ")}>
              {m.score.join(" : ")}
            </Link>
          ))}
        </div>
      ) : <p>Здесь появятся результаты последних пяти мини-матчей.</p>}
      <Link className="field-heading" to="/cabinet/profile?tab=rating">Достижения <ChevronRight size={18} /></Link>
      <div className="field-awards">
        {earned.length ? earned.map(a => (
          <Link key={a.code} to={a.game_id ? "/cabinet/games/" + a.game_id : "/cabinet/profile?tab=rating"}>
            <Medal size={18} />{awards[a.code]}
          </Link>
        )) : <p>Сыграйте первую встречу в Live, чтобы получить медаль.</p>}
      </div>
    </section>
  );
}

export default function FieldPage() {
  const { user, loading } = useAuth();
  const games = useGameData<GameSummary[]>(user ? "/games/my" : null);
  const profile = useGameData<Football>(user ? "/football/me" : null, 60000);
  const now = Date.now();
  const next = user && fieldGame(games.data ?? [], user.id, now);
  const detail = useGameData<GameSummary>(next ? "/games/" + next.id : null);
  const refresh = useCallback(async () => {
    await Promise.all([games.refresh(), detail.refresh(), profile.refresh()]);
  }, [games.refresh, detail.refresh, profile.refresh]);
  const vote = profile.data?.history?.find(row => !row.closed && row.vote_until > now);
  const error = games.error || detail.error;
  const game = detail.data;
  const active = user && game && fieldGame([game], user.id, now);
  return (
    <main className="layout field-page">
      {loading ? <p role="status">Открываем поле…</p> : (
        <>
          <HomeHero user={user} data={profile.data} />
          {error ? (
            <section className="field-event" role="alert">
              <p>{error}</p>
              <button className="btn secondary" onClick={refresh}>Обновить</button>
            </section>
          ) : games.loading || detail.loading ? <p className="field-event" role="status">Проверяем игры…</p>
            : active ? <GameScene key={user.id + game.id + game.live_summary?.session_id} user={user} game={game} refresh={refresh} />
            : <FreeScene user={user} vote={vote} />}
          {profile.error && <p className="field-progress" role="alert">{profile.error}</p>}
          {profile.data && <Progress data={profile.data} vote={active ? vote : undefined} />}
        </>
      )}
    </main>
  );
}
