import { useState } from "react";
import type { LiveControls, Rules } from "../../types/live";
import { clockText } from "../../utils/liveClock";

export function RuleSettings({ live, send, disabled, close }: LiveControls & { close: () => void }) {
  const [rules, setRules] = useState<Rules>(live.rules);
  const dirty = Object.entries(rules).some(([k, v]) => live.rules[k] !== v);
  const fields = [
    ["minutes", "Тайм, мин", 0, 480],
    ["seconds", "Секунды", 0, 59],
    ["periods", "Таймов", 1, 4],
    ["goal_limit", "До голов", 1, 99],
    ["change_seconds", "Перерыв / смена, сек", 1, 600],
  ] as const;
  const invalid = rules.mode !== "goals" && (rules.period_seconds < 10 || rules.period_seconds > 28800);
  const [minutes, setMinutes] = useState(String(Math.floor(live.rules.period_seconds / 60)));
  const [seconds, setSeconds] = useState(String(live.rules.period_seconds % 60));
  return (
    <form
      className="lv-block"
      onSubmit={async (e) => {
        e.preventDefault();
        if (!dirty || (await send("SetRules", rules))) close();
      }}
    >
      <label>
        Условие окончания
        <select
          value={rules.mode}
          onChange={(e) =>
            setRules({
              ...rules,
              period_seconds:
                e.target.value === "goals"
                  ? live.rules.period_seconds
                  : Number(minutes) * 60 + Number(seconds),
              goal_limit: e.target.value === "time" ? live.rules.goal_limit : rules.goal_limit,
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
          (rules.mode === "goals" && field !== "goal_limit" && field !== "change_seconds") ||
          (rules.mode === "time" && field === "goal_limit") ? null : (
            <label key={field}>
              {label}
              <input
                required
                type="number"
                inputMode="numeric"
                min={min}
                max={max}
                value={
                  field === "minutes" ? minutes : field === "seconds" ? seconds : rules[field] || ""
                }
                onChange={(e) => {
                  const value = e.target.value;
                  if (field === "minutes" || field === "seconds") {
                    const min = field === "minutes" ? value : minutes;
                    const sec = field === "seconds" ? value : seconds;
                    setMinutes(min);
                    setSeconds(sec);
                    setRules({ ...rules, period_seconds: Number(min) * 60 + Number(sec) });
                  } else setRules({ ...rules, [field]: Number(value) });
                }}
              />
            </label>
          ),
        )}
      </div>
      <p>
        Общее время · {clockText(live.duration_ms)}. После гола тайм останавливается на 10 секунд. Общее
        время продолжает идти.
      </p>
      {invalid && <p role="alert">Длина тайма от 10 секунд до 480 минут.</p>}
      <button className="lv-primary" disabled={disabled || invalid}>
        {dirty ? "Сохранить правила" : "Готово"}
      </button>
    </form>
  );
}

export function Operator({ live, send, disabled, close }: LiveControls & { close?: () => void }) {
  const [choice, setChoice] = useState("");
  const [id, setId] = useState("");
  const players = live.people.filter((p) => p.type === "player");
  const holder = players.find((p) => p.id === live.operator_participant_id);
  return (
    <details className="lv-block" open={!!close}>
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
          onClick={async () => {
            if (
              await send(
                "GrantOperator",
                choice === "account" ? { user_id: id } : { participant_id: choice },
              )
            )
              close?.();
          }}
        >
          Передать
        </button>
        {!live.is_operator && (
          <button
            disabled={disabled}
            onClick={async () => {
              if (await send("RevokeOperator")) close?.();
            }}
          >
            Вести самому
          </button>
        )}
      </div>
    </details>
  );
}

export function Kickoff({ live, send, disabled }: LiveControls) {
  const [pair, setPair] = useState(live.teams.length === 2 ? "AB" : "");
  const nextPeriod = !!live.current_match;
  return (
    <div className="lv-block">
      {!nextPeriod && (
        <label>
          Следующая пара
          <select value={pair} onChange={(e) => setPair(e.target.value)}>
            <option value="">Выберите команды</option>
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
        onClick={() => send("StartNext", nextPeriod ? {} : { pair: pair.split("") })}
      >
        {nextPeriod ? "Начать следующий тайм" : "Начать матч"}
      </button>
    </div>
  );
}
