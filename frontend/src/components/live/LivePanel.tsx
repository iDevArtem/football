import { Presence } from "../ui/Presence";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Radio } from "lucide-react";
import { votePath } from "../../utils/football";
import { useLiveSession } from "../../hooks/useLiveSession";
import type { GameSummary } from "../../types/domain";
import type { State } from "../../types/live";
import { AttendanceList, Teams } from "./Teams";
import { Operator } from "./Setup";
import { Preparation } from "./Preparation";
import { Results, Scoreboard } from "./Scoreboard";
import "./live.css";
import "./arena.css";
import "./preparation.css";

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
  compact?: boolean;
  startAtAttendance?: boolean;
}

export function LivePanel({ game, refresh, open, toggle, compact, startAtAttendance }: Props) {
  const summary = game.live_summary;
  const session = useLiveSession(game.id, summary, open, refresh);
  const { live, send, disabled, busy, retry, stale, message } = session;
  const [tick, setTick] = useState(performance.now());
  const state = live?.state;
  const prep = state === "draft" || state === "ready";
  const active = ["running", "paused", "break_time"].includes(state);
  const canEdit = live?.allowed_actions.includes("SetTeams");
  const editTeams = canEdit && state === "break_time" && !live.current_match;
  const block = disabled || live?.roster_changed;
  const control = { live, send, disabled };
  useEffect(() => {
    if (!open || (!active && !stale)) return;
    const timer = window.setInterval(() => setTick(performance.now()), 250);
    return () => window.clearInterval(timer);
  }, [open, active, stale]);
  const elapsed = Math.max(0, Math.floor((tick - session.syncTime) / 1000));
  const now = Math.max(tick, session.syncTime) + session.offset;
  const notices = (
    <>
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
        </>
      )}
    </>
  );
  if (compact) {
    return (
      <>
        <button
          className="lobby-live"
          disabled={!summary.can_open && (disabled || !!live)}
          onClick={async () => {
            if (summary.can_open || (await send("Create"))) toggle();
          }}
        >
          <Radio />
          {!game.can_manage
            ? "Команды LIVE"
            : summary.state === "ready"
              ? "К старту матча"
              : "Явка и подготовка"}
        </button>
        {notices}
      </>
    );
  }
  const panel = open && live && (
    prep ? (
      <Preparation
        key={live.session_id}
        {...control}
        disabled={block}
        game={game}
        startAtAttendance={startAtAttendance}
        notices={notices}
        close={toggle}
      />
    ) : (active || state === "review" || state === "final") ? (
      <Scoreboard {...control} now={now} reconnect={session.reconnect} toggle={toggle} notices={notices}>
        {active && live.allowed_actions.includes("GrantOperator") && <Operator {...control} />}
        {live.can_vote && (
          <Link className="btn primary" to={votePath(game.id)}>
            {now < live.result.at + 86400000 ? "Выбрать MVP и оценить игроков" : "Итоги голосования"}
          </Link>
        )}
        <Results {...control} />
        <details className="lv-block">
          <summary>Составы{editTeams ? " и замены" : ""}</summary>
          {canEdit && active && <AttendanceList {...control} disabled={block} />}
          <Teams key={live.version} {...control} disabled={block} edit={editTeams} />
        </details>
        {state === "final" && (
          <button className="lv-primary" onClick={toggle}>
            {game.can_manage && game.status === "finished"
              ? "К проверке плательщиков"
              : "К деталям встречи"}
          </button>
        )}
      </Scoreboard>
    ) : null
  );
  return (
    <>
      <Presence>{panel}</Presence>
      {!panel && (
        <section className="lv" aria-label="LIVE">
          <header className="lv-head">
            <h2>
              <Radio size={20} /> LIVE <span>{labels[state ?? summary.state]}</span>
            </h2>
            {summary.can_open ? (
              <button onClick={toggle}>
                {open
                  ? "Детали игры"
                  : ["draft", "ready"].includes(summary.state)
                    ? "К подготовке"
                    : "К табло"}
              </button>
            ) : (
              <button className="lv-primary" disabled={disabled || !!live} onClick={() => send("Create")}>
                Открыть подготовку
              </button>
            )}
          </header>
          {notices}
        </section>
      )}
    </>
  );
}
