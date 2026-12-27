import { useState } from "react";
import {
  ArrowLeftRight,
  ChevronLeft,
  CircleCheck,
  Ellipsis,
  Flag,
  Pause,
  Pencil,
  Play,
  Timer,
  Undo2,
  UserRound,
} from "lucide-react";
import type { LiveControls } from "../../types/live";
import { clockText, remaining } from "../../utils/liveClock";
import { Backdrop, Jersey, kits, Pitch, type Scene } from "./Scenes";
import { MatchReport, MatchScore, Periods } from "./MatchReport";
import { Scorer, Substitution } from "./QuickActions";

type Props = LiveControls & {
  now: number;
  toggle: () => void;
  menu: () => void;
  check: () => void;
  undo?: () => void;
  finalize: () => void;
  timer: () => void;
};

export function MatchView(props: Props) {
  const { live, now, disabled, send, toggle, menu, check, undo, finalize, timer } = props;
  const {
    state,
    current_match: current,
    matches,
    goals,
    rules,
    clocks,
    allowed_actions: allowed,
  } = live;
  const [stats, showStats] = useState(false);
  const [sub, substitute] = useState("");
  const [credit, choose] = useState("");
  const [reviewId, selectMatch] = useState<number>();
  const final = state === "final";
  const review = state === "review";
  const match = current ?? matches.find((m) => m.id === reviewId) ?? matches[matches.length - 1];
  const teams = match.pair.map((id) => live.teams.find((t) => t.id === id));
  const last = goals.filter((g) => g.match_id === match.id && !g.void).slice(-1)[0];
  const operate = allowed.includes("RecordGoal");
  const changing = state === "break_time";
  const paused = state === "paused";
  const overall = remaining(clocks.overall, now);
  const period = clocks.period && remaining(clocks.period, now);
  const change = clocks.change && remaining(clocks.change, now);
  const start = match.auto_resume_at ?? 0;
  const auto = state === "running" && start > now;
  const showGoal = auto && !!last;
  const editor = operate && current && credit && last?.id === credit;
  const swapping = sub && !!live.bench;
  const winner =
    match.score[0] === match.score[1] ? null : teams[match.score[0] > match.score[1] ? 0 : 1];
  const highlightedTeam = swapping
    ? sub
    : editor || showGoal
      ? last.team_id
      : final && !stats
        ? winner?.id
        : null;
  const first = teams.find((t) => t.id === highlightedTeam) ?? teams[0];
  const second = teams.find((t) => t !== first);
  function pickScene(): Scene {
    if (swapping) return "sub";
    if (editor || showGoal) return "goal";
    if (stats) return "stats";
    if (final && winner) return "win";
    if (!current) return "handshake";
    if (match.awaiting_break) return "end";
    if (changing && !match.swapped_for_next) return "rest";
    return paused ? "pause" : "pitch";
  }
  const scene = pickScene();
  const play = state === "running" && !auto && !editor && !swapping;
  const periodText = clocks.period ? clockText(period) : "До " + rules.goal_limit + " голов";
  const score = <MatchScore teams={teams} match={match} />;
  const inspect = (
    <button onClick={check}>
      <Pencil />
      {allowed.includes("ReviseGoal") || operate ? "Проверить голы" : "Протокол"}
    </button>
  );
  const subButton = live.bench && (
    <button disabled={disabled || live.roster_changed} onClick={() => substitute(teams[0].id)}>
      <ArrowLeftRight />
      Замена
    </button>
  );
  const scorer = last && operate && (
    <button disabled={disabled} onClick={() => choose(last.id)}>
      <UserRound />
      {last.scorer_id
        ? "Гол · " + (live.people.find((p) => p.id === last.scorer_id)?.display_name ?? last.team_id)
        : "Кто забил?"}
    </button>
  );
  const timeButton = (
    <button disabled={disabled} onClick={timer}>
      <Timer />
      Время
    </button>
  );
  const blockStart = disabled || live.roster_changed;
  const seconds = Math.ceil((start - now) / 1000);
  const nextPeriod = (
    <button
      className={match.swapped_for_next ? "main-action" : ""}
      disabled={blockStart}
      onClick={() => send("StartNext")}
    >
      <Play />
      Начать {match.period + 1}-й тайм
    </button>
  );
  const swapEnds = (
    <button
      className={match.swapped_for_next ? "" : "main-action"}
      disabled={disabled}
      onClick={() => send("SwapEnds", { match_id: match.id })}
    >
      {match.swapped_for_next ? (
        <>
          <Undo2 />
          Вернуть стороны
        </>
      ) : (
        <>
          <ArrowLeftRight />
          Сменить стороны
        </>
      )}
    </button>
  );
  const clockHeadline = changing
    ? "Перерыв · " + clockText(change)
    : (paused ? "Пауза" : auto ? "Автопауза · " + seconds + " с" : match.period + "-й тайм") +
      " · " +
      periodText;
  const goal = (i: number) => (
    <button
      key={teams[i].id}
      className={"arena-goal goal-" + i}
      style={{ backgroundColor: kits[teams[i].color] }}
      disabled={disabled || period === 0}
      aria-label={"Гол команды " + teams[i].id}
      onClick={() => send("RecordGoal", { team_id: teams[i].id, match_id: match.id, auto_pause: true })}
    >
      + Гол {teams[i].id}
    </button>
  );

  function content() {
    if (swapping)
      return (
        <>
          <b>
            {clockHeadline} · {match.score.join(" : ")}
          </b>
          <Substitution
            {...props}
            teams={teams}
            side={sub}
            setSide={substitute}
            close={() => substitute("")}
          />
        </>
      );
    if (editor)
      return (
        <>
          <b>
            {clockHeadline} · {match.score.join(" : ")}
          </b>
          <Scorer {...props} key={last.id} goal={last} close={() => choose("")} />
        </>
      );
    if (!current)
      return (
        <>
          {(final || review) && matches.length > 1 && (
            <select
              aria-label="Матч серии"
              value={match.id}
              onChange={(e) => selectMatch(+e.target.value)}
            >
              {matches.map((m) => (
                <option key={m.id} value={m.id}>
                  Матч {m.id} · {m.pair.join(" — ")} · {m.score.join(" : ")}
                </option>
              ))}
            </select>
          )}
          {final ? (
            <MatchReport
              key={match.id}
              match={match}
              live={live}
              teams={teams}
              stats={stats}
              showStats={showStats}
              check={check}
            />
          ) : (
            <>
              <h2>
                <Flag />
                {review ? "Проверка итога" : "Конец матча"}
              </h2>
              <small>
                {match.period}-й тайм ·{" "}
                {match.reason === "time"
                  ? "00:00"
                  : match.reason === "limit"
                    ? "Лимит голов"
                    : "Завершён вручную"}
              </small>
              {score}
              <Periods live={live} match={match} />
              {inspect}
              {undo && (
                <button disabled={disabled} onClick={undo}>
                  <Undo2 />
                  Отменить гол
                </button>
              )}
              {changing && operate && overall > 0 && (
                <button onClick={menu}>Следующая пара · {clockText(change)}</button>
              )}
              {allowed.includes("EndSession") && (
                <button className="main-action" disabled={disabled} onClick={() => send("EndSession")}>
                  К итогам встречи
                </button>
              )}
              {allowed.includes("FinalizeSession") && (
                <button className="main-action" disabled={disabled} onClick={finalize}>
                  <CircleCheck />
                  Подтвердить итог
                </button>
              )}
              {review && !live.manager && <small>Организатор проверяет результат</small>}
            </>
          )}
        </>
      );
    if (changing) {
      if (match.awaiting_break)
        return (
          <>
            <h2>
              <Flag />
              Конец {match.period}-го тайма
            </h2>
            <strong className="arena-time">00:00</strong>
            {score}
            {inspect}
            {operate && (
              <button
                className="main-action"
                disabled={disabled}
                onClick={() => send("ResumeClock", { clock: "change" })}
              >
                Начать перерыв
              </button>
            )}
          </>
        );
      return (
        <>
          <h2>
            {match.swapped_for_next ? (
              <>
                <CircleCheck />
                Стороны сменены
              </>
            ) : (
              <>
                <Timer />
                Перерыв
              </>
            )}
          </h2>
          {match.swapped_for_next && (
            <small>
              {match.period + 1}-й тайм · перерыв {clockText(change)}
            </small>
          )}
          <strong className="arena-time">
            {match.swapped_for_next ? clockText(rules.period_seconds * 1000) : clockText(change)}
          </strong>
          {score}
          {operate && (
            <>
              {!match.swapped_for_next && (
                <div className="arena-pair">
                  <button
                    disabled={disabled}
                    onClick={() => send("AdjustClock", { clock: "change", delta_ms: 60000 })}
                  >
                    +1 мин
                  </button>
                  {subButton}
                </div>
              )}
              {swapEnds}
              {nextPeriod}
            </>
          )}
        </>
      );
    }
    if (auto)
      return (
        <>
          <h2>
            <Jersey team={first} />
            {showGoal ? "Гол! " + first.name : "Гол отменён"}
          </h2>
          <strong className="arena-time">{match.score.join(" : ")}</strong>
          <small>
            {match.period}-й тайм · {periodText}
          </small>
          <div className="arena-countdown">
            <span style={{ background: "conic-gradient(#00632b " + seconds * 10 + "%,#fff 0)" }}>
              <b>{seconds}</b>
            </span>
            <div>
              Автопауза<small>Продолжим через {seconds} с</small>
            </div>
          </div>
          {showGoal && scorer}
          {undo && (
            <button className="arena-quiet" disabled={disabled} onClick={undo}>
              <Undo2 />
              Отменить гол
            </button>
          )}
          {operate && (
            <button
              disabled={disabled}
              className="main-action"
              onClick={() => send("PauseClock", { clock: "period" })}
            >
              <Pause />
              Оставить на паузе
            </button>
          )}
        </>
      );
    if (paused)
      return (
        <>
          <h2>
            <Pause />
            Пауза
          </h2>
          <strong className="arena-time">{periodText}</strong>
          <small>{match.period}-й тайм · Время остановлено</small>
          {score}
          {scorer}
          {operate && (
            <>
              <div className="arena-pair">
                {subButton}
                {timeButton}
              </div>
              <button
                className="main-action"
                disabled={disabled}
                onClick={() => send("ResumeClock", { clock: "period" })}
              >
                <Play />
                Продолжить игру
              </button>
            </>
          )}
        </>
      );
    return (
      <>
        <div className="arena-live-clock">
          <h2>
            <i />
            {match.period}-й тайм
          </h2>
          <strong className="arena-time">{periodText}</strong>
          <small>
            Общее время {clockText(overall)}
            {!clocks.overall.deadline && overall > 0 ? " · пауза" : ""}
          </small>
        </div>
        {teams.map((t, i) => (
          <div key={t.id} className={"arena-side side-" + i}>
            <span>
              <Jersey team={t} />
              {t.name}
            </span>
            <strong>{match.score[i]}</strong>
          </div>
        ))}
        {operate && (
          <>
            {goal(0)}
            {goal(1)}
            <button
              className="main-action arena-pause"
              disabled={disabled || period === 0}
              onClick={() => send("PauseClock", { clock: "period" })}
            >
              <Pause />
              Пауза
            </button>
            {subButton}
          </>
        )}
      </>
    );
  }
  return (
    <div className={"arena-stage" + (play ? " is-playing" : "")} data-scene={scene}>
      <div className="arena-scene">
        {scene === "pitch" ? (
          <Pitch live={live} match={match} />
        ) : (
          <Backdrop scene={scene} first={first.color} second={second.color} />
        )}
      </div>
      <nav aria-label="Управление встречей">
        <button aria-label="Детали игры" onClick={toggle}>
          <ChevronLeft />
        </button>
        <button aria-label="Меню матча" onClick={menu}>
          <Ellipsis />
        </button>
      </nav>
      <section className="arena-card">
        {content()}
        {current && !operate && <small>Просмотр · Счёт ведёт ведущий</small>}
        {(current || changing) && overall === 0 && (
          <small>Общее время вышло. Новый матч недоступен.</small>
        )}
      </section>
    </div>
  );
}
