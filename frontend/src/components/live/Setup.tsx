import { useEffect, useState } from "react";
import type { LiveControls, Rules } from "../../types/live";
import { clockText } from "../../utils/liveClock";

export function Format({
  live,
  send,
  disabled,
  onDirty,
}: LiveControls & { onDirty: (dirty: boolean) => void }) {
  const [rules, setRules] = useState<Rules>(live.rules);
  const dirty = Object.entries(rules).some(([k, v]) => live.rules[k] !== v);
  useEffect(() => {
    onDirty(dirty);
    return () => onDirty(false);
  }, [dirty, onDirty]);
  const fields = [
    ["period_seconds", "Тайм, сек", 10, 28800],
    ["periods", "Таймов", 1, 4],
    ["goal_limit", "До голов", 1, 99],
    ["change_seconds", "Смена, сек", 1, 600],
  ] as const;
  const complete = live.teams.length > 0 && live.teams.every((t) => t.players.length === live.size);
  return (
    <form
      className="lv-block"
      onSubmit={(e) => {
        e.preventDefault();
        if (dirty) send("SetRules", rules);
        else send("ReadySession");
      }}
    >
      <h3>Правила матча</h3>
      <label>
        Условие окончания
        <select
          value={rules.mode}
          onChange={(e) =>
            setRules({
              ...rules,
              mode: e.target.value as Rules["mode"],
              periods: e.target.value === "goals" ? 1 : rules.periods,
            })
          }
        >
          <option value="either">Время или голы</option>
          <option value="time">Только время</option>
          <option value="goals">Только голы</option>
        </select>
      </label>
      <div className="lv-row">
        {fields.map(([field, label, min, max]) =>
          (rules.mode === "goals" && field.startsWith("period")) ||
          (rules.mode === "time" && field === "goal_limit") ? null : (
            <label key={field}>
              {label}
              <input
                required
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                value={rules[field] || ""}
                onChange={(e) => setRules({ ...rules, [field]: Number(e.target.value) })}
              />
            </label>
          ),
        )}
      </div>
      <p>Общее время · {clockText(live.duration_ms)}. Во время смены оно продолжает идти.</p>
      {dirty && (
        <button type="button" onClick={() => setRules(live.rules)}>
          Вернуть сохранённые правила
        </button>
      )}
      {(dirty || live.state === "draft") && (
        <button disabled={disabled || (!dirty && !complete)} className="lv-primary">
          {dirty ? "Сохранить правила" : "Подтвердить явку, состав и правила"}
        </button>
      )}
    </form>
  );
}

export function Operator({ live, send, disabled }: LiveControls) {
  const [choice, setChoice] = useState("");
  const [id, setId] = useState("");
  const players = live.people.filter((p) => p.type === "player");
  const holder = players.find((p) => p.id === live.operator_participant_id);
  return (
    <details className="lv-block">
      <summary>Ведущий · {live.is_operator ? "вы" : holder?.display_name || "назначен"}</summary>
      <p>Счёт и время ведёт один человек. Доступ к платежам не меняется.</p>
      <label>
        Передать управление
        <select value={choice} onChange={(e) => setChoice(e.target.value)}>
          <option value="">Выберите участника</option>
          {players.map((p) => (
            <option key={p.id} value={p.id}>
              {p.display_name} · №{p.position}
            </option>
          ))}
          <option value="account">Другой аккаунт с доступом к игре</option>
        </select>
      </label>
      {choice === "account" && (
        <label>
          ID аккаунта из профиля
          <input value={id} onChange={(e) => setId(e.target.value.trim())} />
        </label>
      )}
      <div className="lv-row">
        <button
          disabled={disabled || !choice || (choice === "account" && !/^[a-f\d]{24}$/i.test(id))}
          onClick={() =>
            send("GrantOperator", choice === "account" ? { user_id: id } : { participant_id: choice })
          }
        >
          Передать
        </button>
        {!live.is_operator && (
          <button disabled={disabled} onClick={() => send("RevokeOperator")}>
            Вести самому
          </button>
        )}
      </div>
    </details>
  );
}

export function Kickoff({ live, send, disabled }: LiveControls) {
  const [pair, setPair] = useState(live.state === "ready" || live.teams.length === 2 ? "AB" : "");
  const nextPeriod = !!live.current_match;
  const start = live.state === "ready";
  return (
    <div className="lv-block">
      {!nextPeriod && (
        <label>
          {start ? "Первая пара" : "Следующая пара"}
          <select value={pair} onChange={(e) => setPair(e.target.value)}>
            {!start && <option value="">Выберите команды</option>}
            {live.teams.flatMap((a, i) =>
              live.teams.slice(i + 1).map((b) => (
                <option key={a.id + b.id} value={a.id + b.id}>
                  {a.id} · {a.name} — {b.id} · {b.name}
                </option>
              )),
            )}
          </select>
        </label>
      )}
      <button
        className="lv-primary"
        disabled={
          disabled || (!nextPeriod && (!pair || live.teams.some((t) => t.players.length !== live.size)))
        }
        onClick={() =>
          send(start ? "StartSession" : "StartNext", nextPeriod ? {} : { pair: pair.split("") })
        }
      >
        {nextPeriod ? "Начать следующий тайм" : start ? "Начать игру и запустить время" : "Начать матч"}
      </button>
    </div>
  );
}
