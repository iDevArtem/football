import { Link } from "react-router-dom";
import { Clock3, MapPin } from "lucide-react";
import type { Me, FieldEntry } from "../../types/community";
import { levels } from "../../types/football";
import { availability, callCost } from "./callLabel";
import { callStatus } from "./feed";
import { GameLink, Safety, date, intents, positions, states, type Run } from "./shared";

interface Props {
  row: FieldEntry;
  run: Run;
}

export function SuggestGame({ row, me, run }: Props & { me: Me }) {
  const games = me.games.filter(g => g.public);
  if (!games.length) return <Link to="/games/new">Создать открытую игру</Link>;
  return (
    <details>
      <summary>Предложить игру</summary>
      {games.map(g => (
        <button className="btn secondary" key={g.id}
          onClick={() => void run("/field/" + row.id + "/action/reply", { suggestion: g.id })}>
          {g.title} · {date(g.start)}{g.reserve ? " · Резерв" : ""}
        </button>
      ))}
    </details>
  );
}

export function CallReplies({ row, run }: Props) {
  const { active } = callStatus(row, Date.now());
  const reject = (key: string) => void run("/field/" + row.id + "/action/reject", { key });
  return (
    <>
      {row.replies?.map((r) => (
        <div className="fb cm-offer" key={r.key}>
          <b>
            {r.name}
          </b>
          {r.game && <Link className="btn primary" to={"/cabinet/games/" + r.game}>К игре · {r.title}</Link>}
          {row.searching && r.state === "pending" && !r.game && <small>Игра больше недоступна</small>}
          <small>{states[!active && r.state === "pending" ? "unanswered" : r.state]}</small>
          {active && r.state === "pending" && (
            <div className="cm-row">
              <button
                className="btn secondary"
                aria-label={"Отклонить · " + r.name}
                onClick={() => reject(r.key)}
              >
                Отклонить
              </button>
            </div>
          )}
          <Safety run={run} target={{ entry: row.id, reply: r.key }} />
        </div>
      ))}
    </>
  );
}

export function CallOptions({ row, run }: Props) {
  if (!row.mine) return <Safety run={run} target={{ entry: row.id }} />;
  if (!callStatus(row, Date.now()).active) return null;
  return (
    <>
      <details>
        <summary>{row.searching ? "Завершить поиск" : "Снять клич"}</summary>
        <small>{row.searching ? "Статус и предложения исчезнут с поля." : "Игра останется в расписании."}</small>
        <button
          className="btn secondary"
          onClick={() => void run("/field/" + row.id + "/action/cancel")}
        >
          {row.searching ? "Выключить поиск" : "Подтвердить снятие"}
        </button>
      </details>
    </>
  );
}

export function CallItem({ row, run, me }: Props & { me: Me }) {
  const path = "/field/" + row.id;
  const { active, state, canReply, withdraw, response } = callStatus(row, Date.now());
  return (
    <article className="fb-panel">
      <div className="cm-row">
        <span className="cm-badge">
          {row.direct ? "Набор" : "Ищу"} · {intents[row.intent]}
        </span>
        <small>{active ? availability(row) : states[state]}</small>
      </div>
      <h2>{row.description}</h2>
      <small>
        <MapPin size={16} />
        {row.city} · {row.area}
        {row.club && " · " + row.club}
      </small>
      <small>
        <Clock3 size={16} />
        {date(row.start)} — {date(row.end)}
      </small>
      <b>
        {[
          positions[row.position],
          levels[row.level],
          callCost(row),
        ]
          .filter(Boolean)
          .join(" · ")}
      </b>
      <small>
        {row.mine ? (row.searching ? "Мой поиск" : "Ваш клич") : row.name} · до {date(row.expires)}
      </small>
      <b>
        {row.direct ? "В основе · " + (row.places - row.left) + " из " + row.places
          : "Ищут игру · " + row.places}
      </b>
      <div className="cm-row">
        <b>{row.mine ? "Вы" : row.name}</b>
        <small>Автор · На поле</small>
      </div>
      {row.mine ? (
        <>
          {row.game_id && <GameLink id={row.game_id} />}
          {!row.direct && <CallReplies row={row} run={run} />}
          <CallOptions row={row} run={run} />
        </>
      ) : (
        <>
          {response && <b>{states[response]}</b>}
          {row.direct && row.game_id && <GameLink id={row.game_id} />}
          {me.card && canReply && row.searching && <SuggestGame row={row} me={me} run={run} />}
          {withdraw && (
            <button className="btn secondary" onClick={() => void run(path + "/action/withdraw")}>
              Отозвать предложение
            </button>
          )}
          <CallOptions row={row} run={run} />
        </>
      )}
    </article>
  );
}
