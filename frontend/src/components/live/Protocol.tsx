import { useState } from "react";
import { ArrowLeftRight, Pencil } from "lucide-react";
import type { Goal, LiveControls, Match } from "../../types/live";
import { ModalSheet } from "../ui/ModalSheet";
import { candidates } from "../../utils/football";
import { names } from "./Teams";

function options(ids: string[], labels: Map<string, string>) {
  return ids.map((id) => (
    <option key={id} value={id}>
      {labels.get(id) ?? "Бывший участник"}
    </option>
  ));
}

function Substitution({ live, send, disabled }: LiveControls) {
  const [open, setOpen] = useState(false);
  const match = live.current_match;
  const [team, setTeam] = useState(match.pair[0]);
  const labels = names(live);
  const bench = live.bench[team];
  return (
    <>
      <button disabled={disabled || live.roster_changed} onClick={() => setOpen(true)}>
        <ArrowLeftRight size={16} /> Замена
      </button>
      {open && (
        <ModalSheet open title="Замена на поле" onClose={() => setOpen(false)}>
          <form
            className="lv lv-form"
            onSubmit={(e) => {
              e.preventDefault();
              const values = new FormData(e.currentTarget);
              send("Substitute", {
                match_id: match.id,
                team_id: team,
                outgoing_id: values.get("out"),
                incoming_id: values.get("in"),
              });
              setOpen(false);
            }}
          >
            <label>
              Команда
              <select value={team} onChange={(e) => setTeam(e.target.value)}>
                {match.pair.map((t) => (
                  <option key={t} value={t}>
                    {t} · {live.teams.find((row) => row.id === t).name}
                  </option>
                ))}
              </select>
            </label>
            {bench.length ? (
              <div key={team} className="lv">
                <label>
                  Уходит
                  <select name="out" defaultValue="" required>
                    <option value="">Выберите игрока</option>
                    {options((match.field ?? match.lineups)[team], labels)}
                  </select>
                </label>
                <label>
                  Выходит
                  <select name="in" defaultValue="" required>
                    <option value="">Выберите запасного</option>
                    {options(bench, labels)}
                  </select>
                </label>
                <p>
                  Время на поле перейдёт к запасному с момента замены. Он останется в этой команде и на
                  следующий матч.
                </p>
                <button className="lv-primary" disabled={disabled || live.roster_changed}>
                  Подтвердить замену
                </button>
              </div>
            ) : (
              <p>Нет свободных запасных. Организатор может отметить пришедших в разделе «Составы».</p>
            )}
          </form>
        </ModalSheet>
      )}
    </>
  );
}

function Credits({
  live,
  send,
  disabled,
  goal,
  close,
}: LiveControls & { goal?: Goal; close: () => void }) {
  const revise = live.allowed_actions.includes("ReviseGoal");
  const [matchId, choose] = useState(goal?.match_id ?? live.matches[0]?.id);
  const match = [...live.matches, live.current_match].find((m) => m?.id === matchId);
  const [side, setSide] = useState(goal?.team_id ?? match.pair[0]);
  const [scorer, setScorer] = useState(goal?.scorer_id ?? "");
  const [assist, setAssist] = useState(goal?.assist_id ?? "");
  const [reason, setReason] = useState("");
  const [remove, setRemove] = useState(false);
  const labels = names(live);
  const players = candidates(match, side, goal);
  const assistants = candidates(match, side, goal, scorer);
  const changeTeam = (id: string) => {
    setSide(id);
    setScorer("");
    setAssist("");
  };
  const title = !revise ? "Автор и ассистент" : !goal ? "Добавить гол" : "Исправить гол";
  return (
    <ModalSheet open title={title} onClose={close}>
      <form
        className="lv lv-form"
        onSubmit={(e) => {
          e.preventDefault();
          const credits = { event_id: goal?.id, scorer_id: scorer || null, assist_id: assist || null };
          if (revise)
            send("ReviseGoal", { ...credits, match_id: match.id, team_id: side, void: remove, reason });
          else send("AttributeGoal", credits);
          close();
        }}
      >
        {goal ? (
          <b>
            Матч {match.id} · {goal.team_id} · {goal.added_later ? "Внесён позже" : time(goal.at)}
          </b>
        ) : (
          <label>
            Матч
            <select
              value={match.id}
              onChange={(e) => {
                const next = live.matches.find((m) => m.id === Number(e.target.value));
                choose(next.id);
                changeTeam(next.pair[0]);
              }}
            >
              {live.matches.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.id} · {m.pair.join(" — ")} · {m.score.join(" : ")}
                </option>
              ))}
            </select>
          </label>
        )}
        {revise && goal && (
          <label>
            Действие
            <select
              value={remove ? "void" : "edit"}
              onChange={(e) => setRemove(e.target.value === "void")}
            >
              <option value="edit">Исправить данные</option>
              <option value="void">Отменить гол</option>
            </select>
          </label>
        )}
        {!remove && (
          <>
            {revise && (
              <label>
                Кому засчитан гол
                <select value={side} onChange={(e) => changeTeam(e.target.value)}>
                  {match.pair.map((t) => (
                    <option key={t} value={t}>
                      {t} · {live.teams.find((row) => row.id === t).name}
                    </option>
                  ))}
                </select>
              </label>
            )}
            <label>
              Автор
              <select
                value={scorer}
                onChange={(e) => {
                  setScorer(e.target.value);
                  if (!candidates(match, side, goal, e.target.value).includes(assist)) setAssist("");
                }}
              >
                <option value="">Не указан</option>
                {options(players, labels)}
              </select>
            </label>
            <label>
              Ассистент
              <select value={assist} onChange={(e) => setAssist(e.target.value)}>
                <option value="">Не указан</option>
                {options(assistants, labels)}
              </select>
            </label>
          </>
        )}
        {revise && (
          <>
            <label>
              Причина исправления
              <input
                required
                maxLength={120}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
              />
            </label>
            <p>Исправление останется в истории. Статистика обновится, платежи сохранятся.</p>
          </>
        )}
        <button disabled={disabled || (revise && !reason.trim())} className="lv-primary">
          {remove ? "Отменить гол" : "Сохранить"}
        </button>
      </form>
    </ModalSheet>
  );
}

function time(at: number) {
  return new Date(at).toLocaleTimeString("ru-RU");
}

function goalText(g: Goal, labels: Map<string, string>) {
  const name = (id: string) => labels.get(id) ?? "Бывший участник";
  return [
    g.team_id,
    g.scorer_id && name(g.scorer_id),
    g.assist_id && "Пас · " + name(g.assist_id),
    g.void && "отменён",
  ]
    .filter(Boolean)
    .join(" · ");
}

export function Protocol(props: LiveControls) {
  const { live, disabled } = props;
  const labels = names(live);
  const [edit, setEdit] = useState<Goal | "new" | null>(null);
  const revise = live.allowed_actions.includes("ReviseGoal");
  const editable = revise || live.allowed_actions.includes("AttributeGoal");
  const last = live.goals
    .slice()
    .reverse()
    .find((g) => !g.void);
  const matches: Match[] = live.current_match ? [...live.matches, live.current_match] : live.matches;
  const subs = matches.flatMap((m) => m.substitutions ?? []);
  return (
    <>
      <div className="lv-row">
        {live.bench && <Substitution {...props} />}
        {editable && last && !revise && (
          <button disabled={disabled} onClick={() => setEdit(last)}>
            <Pencil size={16} /> Автор гола · {last.team_id}
          </button>
        )}
        {revise && !!live.matches.length && (
          <button disabled={disabled} onClick={() => setEdit("new")}>
            Добавить пропущенный гол
          </button>
        )}
      </div>
      <details>
        <summary>
          Голы · {live.goals.filter((g) => !g.void).length}
          {revise ? " · исправить" : ""}
        </summary>
        {live.goals
          .slice()
          .reverse()
          .map((g) => (
            <div className="lv-person" key={g.id}>
              <span>
                Матч {g.match_id} · {goalText(g, labels)}
                <small>{g.added_later ? "Внесён позже" : "Тайм " + g.period + " · " + time(g.at)}</small>
              </span>
              {editable && !g.void && (
                <button disabled={disabled} onClick={() => setEdit(g)}>
                  {revise ? "Исправить" : "Автор и пас"}
                </button>
              )}
            </div>
          ))}
      </details>
      {!!subs.length && (
        <details>
          <summary>Замены · {subs.length}</summary>
          {subs.map((s, i) => (
            <p key={i}>
              Матч {s.match_id} · {s.team_id} · {time(s.at)}
              <br />
              {labels.get(s.outgoing_id) ?? "Игрок"} → {labels.get(s.incoming_id) ?? "Игрок"}
            </p>
          ))}
        </details>
      )}
      {!!live.corrections?.length && (
        <details>
          <summary>История исправлений · {live.corrections.length}</summary>
          {live.corrections.map((c, i) => (
            <p key={i}>
              <b>
                Матч {c.match_id} · {c.revision ? "Версия " + c.revision : "До подтверждения"}
              </b>{" "}
              · {new Date(c.at).toLocaleString("ru-RU")}
              <br />
              {c.before ? goalText(c.before, labels) : "Добавлен гол"} → {goalText(c.after, labels)}
              <br />
              {c.reason}
            </p>
          ))}
        </details>
      )}
      {edit && editable && (
        <Credits {...props} goal={edit === "new" ? undefined : edit} close={() => setEdit(null)} />
      )}
    </>
  );
}
