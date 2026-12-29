import { Link } from "react-router-dom";
import { Clock3, MapPin } from "lucide-react";
import type { Me, Call } from "../../types/community";
import { levels } from "../../types/football";
import { availability, callCost } from "./callLabel";
import { callStatus } from "./feed";
import { accessHelp, CallAccess } from "./CallAccess";
import { canCreateFromCall } from "../../utils/createGame";
import { GameLink, GameOffer, Safety, date, intents, positions, states, type Run } from "./shared";

interface Props {
  row: Call;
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
          onClick={() => void run("/calls/" + row.id + "/action/reply", { suggestion: g.id })}>
          {g.title} · {date(g.start)}{g.reserve ? " · Резерв" : ""}
        </button>
      ))}
    </details>
  );
}

export function CallReplies({ row, run }: Props) {
  const { active } = callStatus(row, Date.now());
  const action = (name: "accept" | "reject", key: string) =>
    void run("/calls/" + row.id + "/action/" + name, { key });
  return (
    <>
      {row.replies?.map((r, i) => (
        <div className="fb cm-offer" key={r.key}>
          <b>
            {r.name} · №{i + 2}
          </b>
          {r.game && <Link className="btn primary" to={"/cabinet/games/" + r.game}>К игре · {r.title}</Link>}
          {row.searching && !r.game && <small>Игра больше недоступна</small>}
          <small>{states[!active && r.state === "pending" ? "unanswered" : r.state]}</small>
          {active && r.state === "pending" && (
            <div className="cm-row">
              {!row.searching && <button
                className="btn primary"
                aria-label={"Принять · " + r.name}
                disabled={!row.left || row.state !== "open"}
                onClick={() => action("accept", r.key)}
              >
                Принять
              </button>}
              <button
                className="btn secondary"
                aria-label={"Отклонить · " + r.name}
                onClick={() => action("reject", r.key)}
              >
                Отклонить
              </button>
            </div>
          )}
          <Safety run={run} target={{ call: row.id, reply: r.key }} />
        </div>
      ))}
    </>
  );
}

export function CallOptions({ row, run }: Props) {
  if (!row.mine) return <Safety run={run} target={{ call: row.id }} />;
  if (!callStatus(row, Date.now()).active) return null;
  return (
    <>
      <details>
        <summary>Снять клич</summary>
        <small>Связанная игра останется в расписании.</small>
        <button
          className="btn secondary"
          onClick={() => void run("/calls/" + row.id + "/action/cancel")}
        >
          Подтвердить снятие
        </button>
      </details>
    </>
  );
}

export function CallItem({ row, run, me }: Props & { me: Me }) {
  const path = "/calls/" + row.id;
  const { active, state, canReply, withdraw, response } = callStatus(row, Date.now());
  return (
    <article className="fb-panel">
      <div className="cm-row">
        <span className="cm-badge">
          {row.direction === "seek" ? "Ищу" : "Предлагаю"} · {intents[row.intent]}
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
        {row.mine ? "Ваш клич" : row.name} · до {date(row.expires)}
      </small>
      <b>
        {row.direct ? "В основе · " + (row.places - row.left) + " из " + row.places
          : row.searching ? "Ищут игру · " + row.places : "На поле · " + (1 + row.places - row.left) + " из " + (row.places + 1)}
      </b>
      <div className="cm-row">
        <b>{row.mine ? "Вы" : row.name}</b>
        <small>Автор · На поле</small>
      </div>
      {row.training && <Link to={"/training?lesson=" + row.training}>Открыть тренировку</Link>}
      {row.mine ? (
        <>
          {row.game_id && <GameLink id={row.game_id} />}
          {!row.direct && <CallReplies row={row} run={run} />}
          {active && canCreateFromCall(row, me) && (
            <Link to={"/games/new?call=" + row.id + (row.intent === "practice" ? "&kind=training" : "")}>
              {row.intent === "practice" ? "Создать тренировку" : "Создать игру"}
            </Link>
          )}
          <CallOptions row={row} run={run} />
        </>
      ) : (
        <>
          {response && <b>{states[response]}</b>}
          {row.direct && row.game_id && <GameLink id={row.game_id} />}
          {me.card && canReply && (row.searching ? <SuggestGame row={row} me={me} run={run} /> :
            <button className="fb-action" onClick={() => void run(path + "/action/reply")}>
              Откликнуться
            </button>
          )}
          {active && row.response === "accepted" && row.offer && (
            <GameOffer game={row.offer} path={path + "/action/join"} run={run} />
          )}
          {active && row.join_blocker && (
            <>
              <small>{accessHelp[row.join_blocker]}</small>
              <CallAccess reason={row.join_blocker} run={run} className="fb-action" />
            </>
          )}
          {active && row.response === "accepted" && !row.linked && (
            <small>Ждём, когда организатор добавит игру. Запись нужно будет подтвердить отдельно.</small>
          )}
          {row.public_game && <GameLink id={row.public_game} />}
          {row.response === "joined" && row.offer && <GameLink id={row.offer.id} />}
          {withdraw && (
            <button className="btn secondary" onClick={() => void run(path + "/action/withdraw")}>
              Отозвать отклик
            </button>
          )}
          <CallOptions row={row} run={run} />
        </>
      )}
    </article>
  );
}
