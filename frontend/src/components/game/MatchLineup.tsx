import { useEffect, useState } from "react";
import { CalendarDays, ChevronLeft, MapPin } from "lucide-react";
import { LoadingState } from "../ui/Feedback";
import { ArenaDialog } from "../live/ArenaDialog";
import { FieldPitch } from "../home/FieldPitch";
import { myEntry } from "../home/field";
import { gameRoster, placeLabel } from "./lobby";
import { formatHomeMatchWhen, getMatchVenue } from "../home/homeUtils";
import { useLiveSession } from "../../hooks/useLiveSession";
import type { GameSummary, User } from "../../types/domain";
import type { Live, State } from "../../types/live";
import { parseUtcDate } from "../../utils/dates";
import { clockText, remaining } from "../../utils/liveClock";
import "../../styles/games.css";
import "../../styles/field.css";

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

export default function MatchLineup({ game, user, refresh, close }: {
  game: GameSummary; user: User; refresh: () => Promise<void>; close: () => void;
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
    <ArenaDialog className="lineup-dialog" label="Расстановка" back={close}>
      <main className="overhead games-page field-page">
        <div className="games-park" />
        <button className="call-location" onClick={close}><ChevronLeft />К игре</button>
        <div className="hub">
          <section className="field-event">
            <div className="field-status">
              {open ? states[live?.state ?? summary.state] : started ? "Игра началась"
                : "Расстановка"}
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
          </section>
          {open && !live ? (
            <div className="field-board">
              <LoadingState>Загружаем расстановку…</LoadingState>
            </div>
          ) : (
            <FieldPitch key={live?.teams.length ? "teams" : "preview"} game={game} user={user} live={live} />
          )}
        </div>
      </main>
    </ArenaDialog>
  );
}

