import { Presence, useLeaving } from "../ui/Presence";
import { type ReactNode, useEffect, useState } from "react";
import { Timer, Undo2, Volume2, VolumeX } from "lucide-react";
import type { ClockName, LiveControls } from "../../types/live";
import { clockText, remaining } from "../../utils/liveClock";
import { ModalSheet } from "../ui/ModalSheet";
import { useMatchSignals } from "./useMatchSignals";
import { MatchView } from "./MatchView";
import { Protocol } from "./Protocol";
import { ArenaDialog } from "./ArenaDialog";
import { Kickoff } from "./Setup";

const clocks = { overall: "Общее время", period: "Тайм", change: "Смена" };
const reasons = { time: "Время", limit: "Лимит голов", manual: "Вручную" };
type Confirm = { title: string; detail: string; action: string; payload?: object; reason?: boolean };

function TimerSettings({
  live,
  send,
  disabled,
  now,
  close,
  notices,
}: LiveControls & { now: number; close: () => void; notices: ReactNode }) {
  const [clock, choose] = useState<ClockName>(
    live.clocks.change ? "change" : live.clocks.period ? "period" : "overall",
  );
  const timer = live.clocks[clock];
  const [seconds, setSeconds] = useState("");
  const [reason, setReason] = useState("");
  const ms = timer && remaining(timer, now);
  const running = timer?.deadline != null;
  const held = clock === "period" && live.current_match?.auto_resume_at > now;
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
        {notices}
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
            {held ? "Оставить на паузе" : running ? "Пауза" : "Продолжить"}
          </button>
          {[10, 60].map((n) => (
            <button
              type="button"
              key={n}
              disabled={disabled || held}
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
        <button className="lv-primary" disabled={disabled || held || !reason.trim()}>
          Установить время
        </button>
      </form>
    </ModalSheet>
  );
}

type BoardProps = LiveControls & {
  now: number;
  reconnect: () => void;
  toggle: () => void;
  children: ReactNode;
  notices: ReactNode;
};
export function Scoreboard(props: BoardProps) {
  const { live, send, disabled, now, toggle } = props;
  const [panel, setPanel] = useState<"menu" | "protocol" | null>(null);
  const [confirm, ask] = useState<Confirm | null>(null);
  const [reason, setReason] = useState("");
  const [edit, setEdit] = useState(false);
  const { state, current_match: current, matches, goals, rules } = live;
  const playing = state === "running" || state === "paused";
  const changing = state === "break_time";
  const active = changing || playing;
  const operate = live.allowed_actions.includes("RecordGoal");
  const canEnd = live.allowed_actions.includes("EndSession");
  const match = current ?? matches[matches.length - 1];
  const leaving = useLeaving();
  const { sound, toggleSound } = useMatchSignals(live, now, active && !leaving, props.reconnect);
  const overall = remaining(live.clocks.overall, now);
  const last = goals.filter((g) => !g.void).slice(-1)[0];
  const canCorrect =
    operate &&
    last &&
    last.match_id === match?.id &&
    last.period === match.period &&
    (playing || (changing && !current && match.reason === "limit"));

  useEffect(() => {
    setPanel(null);
    setEdit(false);
  }, [state, match.id, match.period]);

  useEffect(() => {
    ask(null);
    setReason("");
  }, [live.version, live.view_revision]);

  function dismiss() {
    ask(null);
    setReason("");
  }
  const undo = () =>
    ask({
      title: "Отменить гол",
      action: "UndoEvent",
      reason: true,
      detail:
        current?.auto_resume_at > now
          ? "Если отменить гол до конца отсчёта, игра останется на паузе."
          : "Счёт и таблица будут пересчитаны.",
      payload: { event_id: last.id },
    });
  const finalize = () =>
    ask({
      title: "Подтвердить итог",
      action: "FinalizeSession",
      detail:
        "Статистика появится в профилях. Сыгравшие участники смогут голосовать 24 часа. Оплата запускается отдельно.",
    });
  return (
    <ArenaDialog label="Табло LIVE" back={toggle}>
      {!panel && !edit && <div className="arena-notices">{props.notices}</div>}
      <MatchView
        {...props}
        key={[state, match.id, match.period].join("-")}
        menu={() => setPanel("menu")}
        check={() => setPanel("protocol")}
        undo={canCorrect ? undo : null}
        finalize={finalize}
        timer={() => setEdit(true)}
      />
      <Presence>{panel && (
        <ModalSheet
          open
          title={panel === "menu" ? "Меню матча" : "Протокол матча"}
          onClose={() => setPanel(null)}
        >
          <div className="lv">
            {props.notices}
            {panel === "protocol" ? (
              <Protocol key={live.version} {...props} expanded />
            ) : (
              <>
                {active && (
                  <small>
                    Матч {match.id} · Общее время {clockText(overall)}
                    {live.teams.length === 3 &&
                      " · Отдыхает " + live.teams.find((t) => !match.pair.includes(t.id))?.name}
                  </small>
                )}
                {active && (
                  <div className="lv-row">
                    <button aria-label="Сигнал таймера" aria-pressed={sound} onClick={toggleSound}>
                      {sound ? <Volume2 /> : <VolumeX />} Сигнал {sound ? "вкл." : "выкл."}
                    </button>
                    {operate && (
                      <button
                        disabled={disabled}
                        onClick={() => {
                          setPanel(null);
                          setEdit(true);
                        }}
                      >
                        <Timer />
                        Время
                      </button>
                    )}
                  </div>
                )}
                {changing && !current && operate && (
                  <Kickoff {...props} disabled={disabled || live.roster_changed || overall === 0} />
                )}
                {canCorrect && (
                  <div className="lv-row">
                    <button disabled={disabled} onClick={undo}>
                      <Undo2 />
                      Отменить гол · {last.team_id}
                    </button>
                    <button
                      disabled={disabled}
                      onClick={() =>
                        ask({
                          title: "Сменить команду",
                          detail: "Гол перейдёт сопернику.",
                          action: "CorrectEvent",
                          reason: true,
                          payload: {
                            event_id: last.id,
                            team_id: match.pair.find((id) => id !== last.team_id),
                          },
                        })
                      }
                    >
                      Исправить
                    </button>
                  </div>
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
                              detail:
                                "Серия остановится. На следующем экране можно проверить и исправить голы.",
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

                {props.children}
              </>
            )}
          </div>
        </ModalSheet>
      )}</Presence>
      <Presence>{edit && operate && active && (
        <TimerSettings key={state} {...props} close={() => setEdit(false)} />
      )}</Presence>
      <Presence>{confirm && (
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
      )}</Presence>
    </ArenaDialog>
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
  SwapEnds: "Смена сторон",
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
