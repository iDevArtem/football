import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Radio } from "lucide-react";
import { votePath } from "../../utils/football";
import { useLiveSession } from "../../hooks/useLiveSession";
import type { GameSummary } from "../../types/domain";
import type { State } from "../../types/live";
import { AttendanceList, Teams } from "./Teams";
import { Format, Operator } from "./Setup";
import { Results, Scoreboard } from "./Scoreboard";
import "./live.css";

const labels: Record<State, string> = {
  draft: "Подготовка",
  ready: "Команды готовы",
  running: "Идёт матч",
  paused: "Пауза",
  break_time: "Перерыв",
  review: "Проверка итога",
  final: "Итоги",
  aborted: "Протокол отменён",
};

interface Props {
  game: GameSummary;
  refresh: () => Promise<void>;
  open: boolean;
  toggle: () => void;
}

export function LivePanel({ game, refresh, open, toggle }: Props) {
  const summary = game.live_summary;
  const session = useLiveSession(game.id, summary, open, refresh);
  const { live, send, disabled, busy, retry, stale, message } = session;
  const [unsavedRules, setUnsavedRules] = useState(false);
  const [tick, setTick] = useState(performance.now());
  const state = live?.state;
  const prep = state === "draft" || state === "ready";
  const active = ["running", "paused", "break_time"].includes(state);
  const canEdit = live?.allowed_actions.includes("SetTeams");
  const editTeams = canEdit && (prep || (state === "break_time" && !live.current_match));
  const block = disabled || live?.roster_changed;
  const control = { live, send, disabled };
  useEffect(() => {
    if (!open || (!active && !stale)) return;
    const timer = window.setInterval(() => setTick(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, [open, active, stale]);
  const elapsed = Math.max(0, Math.floor((tick - session.syncTime) / 1000));
  const now = Math.max(tick, session.syncTime) + session.offset;
  return (
    <section className="lv" aria-label="LIVE">
      <header className="lv-head">
        <h2>
          <Radio size={20} /> LIVE <span>{labels[state ?? summary.state]}</span>
        </h2>
        {summary.can_open ? (
          <button onClick={toggle}>{open ? "Детали игры" : "К табло"}</button>
        ) : (
          <button className="lv-primary" disabled={disabled || !!live} onClick={() => send("Create")}>
            Открыть подготовку
          </button>
        )}
      </header>
      {busy && (
        <small className="lv-saving" role="status">
          Сохраняем…
        </small>
      )}
      {message && (
        <div role="alert" className="lv-row lv-warn">
          <span>{message}</span>
          <button onClick={session.clear}>Закрыть</button>
        </div>
      )}
      {retry && (
        <div className="lv-row lv-warn" role="alert">
          <span>Нет подтверждения. Повтор с тем же номером не удвоит действие.</span>
          <button disabled={busy || !navigator.onLine} onClick={retry}>
            Проверить команду
          </button>
        </div>
      )}
      {stale && (open || summary.can_create) && !retry && (
        <p role="status">
          {live
            ? "Сверяем данные · последнее обновление " + elapsed + " с назад. Время приблизительное."
            : navigator.onLine
              ? "Подключаемся к табло…"
              : "Нет сети. Управление недоступно."}
        </p>
      )}
      {open && live && (
        <>
          {live.capacity_warning && (
            <p className="lv-warn">Место в протоколе заканчивается. Завершите встречу.</p>
          )}
          {live.roster_changed && (prep || active) && (
            <div className="lv-block lv-warn">
              <b>Состав изменился</b>
              <span>{live.roster_changes?.join(" · ")}</span>
              {canEdit && (
                <button
                  disabled={disabled}
                  onClick={() => send("ReconcileRoster", { roster_key: live.roster_key })}
                >
                  Обновить состав и проверить явку
                </button>
              )}
            </div>
          )}
          {(prep || active) && !live.is_operator && <small>Счёт ведёт назначенный ведущий</small>}
          {prep && canEdit && <AttendanceList {...control} disabled={block} />}
          {prep && (
            <Teams
              key={live.version}
              {...control}
              count={game.teams_count ?? 3}
              disabled={block}
              edit={editTeams}
            />
          )}
          {prep && canEdit && (
            <Format
              key={JSON.stringify(live.rules)}
              {...control}
              disabled={block}
              onDirty={setUnsavedRules}
            />
          )}
          {prep && !canEdit && (
            <p>
              Правила ·{" "}
              {live.rules.mode !== "goals" &&
                live.rules.periods + " × " + live.rules.period_seconds + " с "}
              {live.rules.mode === "either" && "или "}
              {live.rules.mode !== "time" && "до " + live.rules.goal_limit + " голов"}
            </p>
          )}
          {live.allowed_actions.includes("GrantOperator") && (prep || active) && (
            <Operator {...control} />
          )}
          {live.can_vote && (
            <Link className="btn primary" to={votePath(game.id)}>
              {now < live.result.at + 86400000 ? "Выбрать MVP и оценить игроков" : "Итоги голосования"}
            </Link>
          )}
          {state !== "aborted" && !prep && !active && <Results {...control} />}
          <Scoreboard
            {...control}
            disabled={disabled || (prep && unsavedRules)}
            now={now}
            reconnect={session.reconnect}
          />
          {active && <Results {...control} />}
          {!prep && state !== "aborted" && (
            <details className="lv-block">
              <summary>Составы{editTeams ? " и замены" : ""}</summary>
              {canEdit && active && <AttendanceList {...control} disabled={block} />}
              <Teams
                key={live.version}
                {...control}
                count={game.teams_count ?? 3}
                disabled={block}
                edit={editTeams}
              />
            </details>
          )}
          {state === "final" && (
            <button className="lv-primary" onClick={toggle}>
              {game.can_manage && game.status === "finished"
                ? "К проверке плательщиков"
                : "К деталям встречи"}
            </button>
          )}
        </>
      )}
    </section>
  );
}
