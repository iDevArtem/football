import { useEffect, useRef, useState } from "react";
import { Pause, Play, Timer, Undo2, Volume2, VolumeX } from "lucide-react";
import type { ClockName, Live, LiveControls } from "../../types/live";
import { clockText, remaining } from "../../utils/liveClock";
import { ModalSheet } from "../ui/ModalSheet";
import { Side } from "./Teams";
import { Protocol } from "./Protocol";
import { Kickoff } from "./Setup";

const clocks = { overall: "Общее время", period: "Тайм", change: "Смена" };
const reasons = { time: "Время", limit: "Лимит голов", manual: "Вручную" };
type Confirm = { title: string; detail: string; action: string; payload?: object; reason?: boolean };

function beep(audio: AudioContext) {
  const tone = audio.createOscillator();
  const volume = audio.createGain();
  tone.connect(volume).connect(audio.destination);
  tone.frequency.value = 840;
  volume.gain.setValueAtTime(0.14, audio.currentTime);
  volume.gain.exponentialRampToValueAtTime(0.001, audio.currentTime + 0.45);
  tone.start();
  tone.stop(audio.currentTime + 0.46);
}

function TimerSettings({
  live,
  send,
  disabled,
  now,
  close,
}: LiveControls & { now: number; close: () => void }) {
  const [clock, choose] = useState<ClockName>(
    live.clocks.change ? "change" : live.clocks.period ? "period" : "overall",
  );
  const timer = live.clocks[clock];
  const [seconds, setSeconds] = useState("");
  const [reason, setReason] = useState("");
  const ms = timer && remaining(timer, now);
  const running = timer?.deadline != null;
  return (
    <ModalSheet title="Управление временем" open onClose={close}>
      <form
        className="lv lv-form"
        onSubmit={(e) => {
          e.preventDefault();
          send("AdjustClock", { clock, remaining_ms: Number(seconds) * 1000, reason });
          close();
        }}
      >
        <label>
          Какие часы изменить
          <select
            value={clock}
            onChange={(e) => {
              choose(e.target.value as ClockName);
              setSeconds("");
            }}
          >
            {Object.keys(live.clocks).map((k) => (
              <option value={k} key={k}>
                {clocks[k]}
              </option>
            ))}
          </select>
        </label>
        <strong className="lv-time">{clockText(ms)}</strong>
        <div className="lv-row">
          <button
            type="button"
            disabled={disabled || !ms}
            onClick={() => send(running ? "PauseClock" : "ResumeClock", { clock })}
          >
            {running ? "Пауза" : "Продолжить"}
          </button>
          {[10, 60].map((n) => (
            <button
              type="button"
              key={n}
              disabled={disabled}
              onClick={() => send("AdjustClock", { clock, delta_ms: n * 1000 })}
            >
              {n === 10 ? "+10 с" : "+1 мин"}
            </button>
          ))}
        </div>
        <label>
          Установить остаток, сек
          <input
            type="number"
            inputMode="numeric"
            min={0}
            max={36000}
            required
            value={seconds}
            onChange={(e) => setSeconds(e.target.value)}
          />
        </label>
        <label>
          Причина
          <input maxLength={120} required value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>
        <button className="lv-primary" disabled={disabled || !reason.trim()}>
          Установить время
        </button>
      </form>
    </ModalSheet>
  );
}

export function Scoreboard(props: LiveControls & { now: number; reconnect: () => void }) {
  const { live, send, disabled, now } = props;
  const [confirm, ask] = useState<Confirm | null>(null);
  const [reason, setReason] = useState("");
  const [edit, setEdit] = useState(false);
  const [sound, setSound] = useState(false);
  const audio = useRef<AudioContext>();
  const signalled = useRef(new Set<string>());
  const { state, current_match: current, matches, goals, rules } = live;
  const playing = state === "running" || state === "paused";
  const changing = state === "break_time";
  const active = changing || playing;
  const operate = live.allowed_actions.includes("RecordGoal");
  const canEnd = live.allowed_actions.includes("EndSession");
  const match = current ?? matches[matches.length - 1];
  const team = (id: string) => live.teams.find((t) => t.id === id);
  const left = (key: ClockName) => live.clocks[key] && remaining(live.clocks[key], now);
  const key = changing ? "change" : "period";
  const timer = live.clocks[key];
  const deadline = timer?.deadline;
  const paused = changing ? deadline === null : state === "paused";
  const overall = left("overall");
  const last = goals.filter((g) => !g.void).slice(-1)[0];
  const canCorrect =
    operate &&
    last &&
    last.match_id === match?.id &&
    last.period === match.period &&
    (playing || (changing && !current && match.reason === "limit"));

  useEffect(
    () => () => {
      void audio.current?.close();
    },
    [],
  );
  useEffect(() => {
    if (!active || document.hidden) return;
    for (const name of [key, "overall"] as const) {
      const end = live.clocks[name]?.deadline;
      const token = name + "-" + end;
      if (!end || now < end || signalled.current.has(token)) continue;
      signalled.current.add(token);
      if (sound && now - end < 1800) {
        if (audio.current) beep(audio.current);
        navigator.vibrate?.(180);
      }
      props.reconnect();
    }
  }, [now, live, sound, active, key]);

  useEffect(() => {
    ask(null);
    setReason("");
  }, [live.version, live.view_revision]);

  function pause() {
    send(paused ? "ResumeClock" : "PauseClock", { clock: key });
  }
  function dismiss() {
    ask(null);
    setReason("");
  }
  return (
    <>
      {match && active && (
        <div className="lv-board">
          <div className="lv-row lv-top">
            <span>
              {current ? "Матч" : "Последний матч"} {match.id} · тайм {match.period}/{rules.periods}
            </span>
            {active && (
              <button
                aria-label="Сигнал таймера"
                aria-pressed={sound}
                onClick={() => {
                  if (!sound && window.AudioContext) {
                    audio.current ??= new AudioContext();
                    void audio.current.resume();
                  }
                  setSound(!sound);
                }}
              >
                {sound ? <Volume2 size={19} /> : <VolumeX size={19} />}
              </button>
            )}
          </div>
          {active && (
            <div className="lv-clock">
              <small>
                {changing ? (current ? "Перерыв" : "Смена команд") : paused ? "Пауза" : "Время тайма"}
              </small>
              <strong className="lv-time">
                {timer ? clockText(left(key)) : "До " + rules.goal_limit + " голов"}
              </strong>
              {timer && left(key) === 0 && (
                <b role="status">{changing ? "Можно начинать" : "Время вышло"}</b>
              )}
              <span>
                Общее · {clockText(overall)}{" "}
                {live.clocks.overall.deadline === null && overall > 0 && " · пауза"}
              </span>
              {overall === 0 && <b>Время встречи вышло. Новый матч недоступен.</b>}
            </div>
          )}
          <div className="lv-score" aria-live="polite">
            {match.pair.map((id, i) => (
              <div key={id}>
                <Side team={team(id)} />
                <strong>{match.score[i]}</strong>
                {operate && playing && (
                  <button
                    style={{ touchAction: "manipulation" }}
                    className="lv-goal"
                    disabled={disabled || paused || left("period") === 0}
                    aria-label={"Гол команды " + id}
                    onClick={() => send("RecordGoal", { match_id: match.id, team_id: id })}
                  >
                    + Гол {id}
                  </button>
                )}
              </div>
            ))}
          </div>
          {active && operate && (
            <div className="lv-row">
              <button disabled={disabled || left(key) === 0} onClick={pause}>
                {paused ? <Play size={17} /> : <Pause size={17} />}
                {paused ? "Продолжить" : "Пауза"}
              </button>
              <button disabled={disabled} onClick={() => setEdit(true)}>
                <Timer size={18} /> Время
              </button>
              {changing &&
                [10, 60].map((n) => (
                  <button
                    key={n}
                    disabled={disabled}
                    onClick={() => send("AdjustClock", { clock: "change", delta_ms: n * 1000 })}
                  >
                    {n === 10 ? "+10 с" : "+1 мин"}
                  </button>
                ))}
            </div>
          )}
          {active && live.teams.length === 3 && (
            <p>Отдыхает · {live.teams.find((t) => !match.pair.includes(t.id))?.name}</p>
          )}
          {canCorrect && (
            <div className="lv-row">
              <span>Гол · {last.team_id}</span>
              <button
                disabled={disabled}
                onClick={() =>
                  ask({
                    title: "Отменить гол",
                    detail: "Счёт и таблица будут пересчитаны.",
                    action: "UndoEvent",
                    reason: true,
                    payload: { event_id: last.id },
                  })
                }
              >
                <Undo2 size={16} /> Отменить
              </button>
              <button
                disabled={disabled}
                onClick={() =>
                  ask({
                    title: "Сменить команду",
                    detail: "Гол перейдёт сопернику.",
                    action: "CorrectEvent",
                    reason: true,
                    payload: { event_id: last.id, team_id: match.pair.find((id) => id !== last.team_id) },
                  })
                }
              >
                Исправить
              </button>
            </div>
          )}
        </div>
      )}
      {operate && (state === "ready" || changing) && (
        <Kickoff {...props} disabled={disabled || live.roster_changed || (overall === 0 && !current)} />
      )}
      {active && ((playing && operate) || canEnd) && (
        <details className="lv-block">
          <summary>Завершение</summary>
          <div className="lv-row">
            {playing && operate && (
              <>
                {current.period < rules.periods && (
                  <button
                    disabled={disabled}
                    onClick={() =>
                      ask({
                        title: "Завершить тайм",
                        detail: "Начнётся перерыв. Счёт сохранится.",
                        action: "EndPeriod",
                        payload: { match_id: current.id },
                      })
                    }
                  >
                    Конец тайма
                  </button>
                )}
                <button
                  disabled={disabled}
                  onClick={() =>
                    ask({
                      title: "Завершить матч",
                      detail: "Счёт войдёт в таблицу. Затем можно выбрать следующую пару.",
                      action: "EndMatch",
                      reason: true,
                      payload: { match_id: current.id },
                    })
                  }
                >
                  Конец матча
                </button>
              </>
            )}
            {canEnd && (
              <button
                disabled={disabled}
                onClick={() =>
                  ask({
                    title: "Завершить встречу",
                    detail: "Серия остановится. На следующем экране можно проверить и исправить голы.",
                    reason: !!current,
                    action: "EndSession",
                  })
                }
              >
                К итогам встречи
              </button>
            )}
          </div>
        </details>
      )}
      {state === "review" && live.allowed_actions.includes("FinalizeSession") && (
        <button
          className="lv-primary"
          disabled={disabled}
          onClick={() =>
            ask({
              title: "Подтвердить итог",
              detail:
                "Статистика появится в профилях. Сыгравшие участники смогут голосовать 24 часа. Оплата запускается отдельно.",
              action: "FinalizeSession",
            })
          }
        >
          Подтвердить итог
        </button>
      )}
      {edit && operate && active && <TimerSettings key={state} {...props} close={() => setEdit(false)} />}
      {confirm && (
        <ModalSheet open title={confirm.title} onClose={dismiss}>
          <form
            className="lv lv-form"
            onSubmit={(e) => {
              e.preventDefault();
              send(confirm.action, { ...confirm.payload, ...(confirm.reason ? { reason } : {}) });
              dismiss();
            }}
          >
            <p>{confirm.detail}</p>
            {confirm.reason && (
              <label>
                Причина
                <input
                  value={reason}
                  maxLength={120}
                  required
                  onChange={(e) => setReason(e.target.value)}
                />
              </label>
            )}
            <button className="lv-primary" disabled={disabled || (confirm.reason && !reason.trim())}>
              {confirm.title}
            </button>
            <button type="button" onClick={dismiss}>
              Назад
            </button>
          </form>
        </ModalSheet>
      )}
    </>
  );
}

const eventNames: Record<string, string> = {
  Create: "Открыта подготовка",
  SetAttendance: "Обновлена явка",
  ReconcileRoster: "Сверен состав",
  SetTeams: "Изменены команды",
  ShuffleTeams: "Проведена жеребьёвка",
  SetRules: "Изменены правила",
  ReadySession: "Состав подтверждён",
  StartSession: "Начало встречи",
  StartNext: "Начало игры после перерыва",
  EndMatch: "Конец матча",
  EndPeriod: "Конец тайма",
  Timeout: "Время тайма вышло",
  RecordGoal: "Гол",
  AttributeGoal: "Уточнены автор и ассистент",
  ReviseGoal: "Исправлен протокол",
  Substitute: "Замена",
  UndoEvent: "Гол отменён",
  CorrectEvent: "Гол перенесён сопернику",
  PauseClock: "Пауза",
  ResumeClock: "Игра продолжена",
  AdjustClock: "Изменено время",
  GrantOperator: "Назначен ведущий",
  RevokeOperator: "Ведущий сменился",
  EndSession: "Встреча завершена",
  FinalizeSession: "Итог подтверждён",
};

export function Results(props: LiveControls) {
  const { live } = props;
  const team = (id: string) => live.teams.find((t) => t.id === id);
  return (
    <section className="lv-block">
      <Protocol key={live.version} {...props} />
      <h3>{live.state === "final" ? "Итоговая таблица · версия " + live.result.revision : "Таблица"}</h3>
      <table>
        <thead>
          <tr>
            <th>Команда</th>
            <th>И</th>
            <th>В</th>
            <th>Н</th>
            <th>П</th>
            <th>Голы</th>
            <th>О</th>
          </tr>
        </thead>
        <tbody>
          {live.standings.map((row) => (
            <tr key={row.id}>
              <td>
                {row.place}. {row.id} · {team(row.id).name}
              </td>
              <td>{row.won + row.drawn + row.lost}</td>
              <td>{row.won}</td>
              <td>{row.drawn}</td>
              <td>{row.lost}</td>
              <td>
                {row.goals}:{row.against}
              </td>
              <td>
                <b>{row.points}</b>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
      <details>
        <summary>Матчи · {live.matches.length}</summary>
        {live.matches.map((m) => (
          <div className="lv-person" key={m.id}>
            <span>
              {m.id}. {m.pair.join(" — ")} · {reasons[m.reason]}
            </span>
            <b>{m.score.join(" : ")}</b>
          </div>
        ))}
      </details>
      <details>
        <summary>Последние действия</summary>
        {live.recent_events
          .slice()
          .reverse()
          .map((event) => (
            <div className="lv-person" key={event.version}>
              <span>{eventNames[event.type] ?? "Встреча обновлена"}</span>
              <time>{new Date(event.at).toLocaleTimeString("ru-RU")}</time>
            </div>
          ))}
      </details>
    </section>
  );
}
