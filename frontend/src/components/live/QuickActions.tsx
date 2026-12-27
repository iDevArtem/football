import { useState } from "react";
import { ArrowRight, CircleCheck, Play } from "lucide-react";
import type { Goal, LiveControls, Team } from "../../types/live";
import { candidates } from "../../utils/football";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { Jersey } from "./Scenes";

export function Scorer({
  live,
  disabled,
  send,
  goal,
  close,
}: LiveControls & { goal: Goal; close: () => void }) {
  const [author, choose] = useState(goal.scorer_id ?? "");
  const [assist, setAssist] = useState(goal.assist_id ?? "");
  const match = live.current_match;
  const people = new Map(live.people.map((p) => [p.id, p]));
  const players = candidates(match, goal.team_id, goal);
  const options = (ids: string[]) =>
    ids.map((id) => (
      <option key={id} value={id}>
        {people.get(id)?.display_name ?? "Бывший участник"} · №{people.get(id)?.position}
      </option>
    ));
  return (
    <>
      <h2>Кто забил?</h2>
      {players.length <= 6 ? (
        <div className="arena-players">
          {players.map((id) => {
            const p = people.get(id);
            return (
              <button
                key={id}
                aria-pressed={author === id}
                onClick={() => {
                  choose(author === id ? "" : id);
                  if (id === assist) setAssist("");
                }}
              >
                <PlayerAvatar name={p?.display_name} avatarUrl={p?.avatar_url} />
                <span>{p?.display_name ?? "Игрок"}</span>
                <small>№{p?.position ?? "—"}</small>
              </button>
            );
          })}
        </div>
      ) : (
        <select
          aria-label="Автор гола"
          value={author}
          onChange={(e) => {
            choose(e.target.value);
            if (e.target.value === assist) setAssist("");
          }}
        >
          <option value="">Выберите игрока</option>
          {options(players)}
        </select>
      )}
      <label>
        Голевая передача
        <select value={assist} onChange={(e) => setAssist(e.target.value)}>
          <option value="">Не указана</option>
          {options(players.filter((id) => id !== author))}
        </select>
      </label>
      <button
        className="main-action"
        disabled={disabled}
        onClick={() => {
          send("AttributeGoal", {
            event_id: goal.id,
            scorer_id: author || null,
            assist_id: assist || null,
          });
          close();
        }}
      >
        Сохранить
      </button>
      <button onClick={close}>Заполнить позже</button>
    </>
  );
}

export function Substitution({
  live,
  send,
  disabled,
  teams,
  side,
  setSide,
  close,
}: LiveControls & { teams: Team[]; side: string; setSide: (id: string) => void; close: () => void }) {
  const match = live.current_match;
  const [out, leave] = useState("");
  const [into, enter] = useState("");
  const [before, setBefore] = useState<number | null>(null);
  const subs = match.substitutions ?? [];
  const done = before != null && subs[before];
  const bench = live.bench[side];
  const field = (match.field ?? match.lineups)[side];
  const people = new Map(live.people.map((p) => [p.id, p]));
  function reset(id: string) {
    setSide(id);
    leave("");
    enter("");
    setBefore(null);
  }
  const face = (id: string) => {
    const p = people.get(id);
    return (
      <div>
        <PlayerAvatar avatarUrl={p?.avatar_url} name={p?.display_name} size={54} />
        {p?.display_name ?? "Игрок"}
      </div>
    );
  };
  const options = (ids: string[]) =>
    ids.map((id) => {
      const p = people.get(id);
      return (
        <option value={id} key={id}>
          {p?.display_name ?? "Игрок"} · №{p?.position ?? "—"}
        </option>
      );
    });
  if (done && done.outgoing_id === out && done.incoming_id === into)
    return (
      <>
        <h2 className="arena-success">
          <CircleCheck />
          Замена проведена
        </h2>
        <div className="arena-swap">
          {face(out)}
          <ArrowRight />
          {face(into)}
        </div>
        {live.state === "paused" && (
          <button
            className="main-action"
            disabled={disabled}
            onClick={() => send("ResumeClock", { clock: "period" })}
          >
            <Play />
            Продолжить игру
          </button>
        )}
        <button onClick={() => reset(side)}>Ещё замена</button>
        <button onClick={close}>К табло</button>
      </>
    );
  return (
    <>
      <h2>Замена</h2>
      <div className="arena-pair">
        {teams.map((t) => (
          <button key={t.id} aria-pressed={t.id === side} onClick={() => reset(t.id)}>
            <Jersey team={t} />
            {t.name}
          </button>
        ))}
      </div>
      {bench.length ? (
        <>
          <label>
            Уходит
            <select value={out} onChange={(e) => leave(e.target.value)}>
              <option value="">Игрок на поле</option>
              {options(field)}
            </select>
          </label>
          <label>
            Выходит
            <select value={into} onChange={(e) => enter(e.target.value)}>
              <option value="">Запасной</option>
              {options(bench)}
            </select>
          </label>
          <button
            className="main-action"
            disabled={disabled || live.roster_changed || !field.includes(out) || !bench.includes(into)}
            onClick={() => {
              setBefore(subs.length);
              send("Substitute", {
                match_id: match.id,
                team_id: side,
                outgoing_id: out,
                incoming_id: into,
              });
            }}
          >
            Подтвердить замену
          </button>
        </>
      ) : (
        <p>Нет свободных запасных. Организатор может отметить явку в меню «Составы».</p>
      )}
      <button onClick={close}>К табло</button>
    </>
  );
}
