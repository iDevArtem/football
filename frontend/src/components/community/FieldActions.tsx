import { Link } from "react-router-dom";
import type { Me, FieldEntry } from "../../types/community";
import { callStatus } from "./feed";
import { Safety, date, states, type Run } from "./shared";

interface Props {
  row: FieldEntry;
  run: Run;
}

function InvitePlayer({ row, me, run }: Props & { me: Me }) {
  const games = me.games.filter(g => g.public);
  if (!games.length) return (
    <>
      <p>Пригласить можно в свою открытую игру. Сделайте игру открытой или создайте новую.</p>
      <Link className="btn primary" to="/games/new" state={{ city: row.city }}>Создать игру</Link>
    </>
  );
  return (
    <>
      <small>Выберите игру, чтобы отправить приглашение. Игрок сам подтвердит запись.</small>
      {games.map(g => (
        <button className="btn secondary" key={g.id}
          onClick={() => void run("/field/" + row.id + "/action/reply", { suggestion: g.id })}>
          {g.title} · {date(g.start)}{g.reserve ? " · Резерв" : ""}
        </button>
      ))}
    </>
  );
}

function Invitations({ row, run }: Props) {
  const { active } = callStatus(row, Date.now());
  const reject = (key: string) => void run("/field/" + row.id + "/action/reject", { key });
  return (
    <>
      {row.replies?.map((r) => (
        <div className="fb cm-offer" key={r.key}>
          <b>
            {r.name}
          </b>
          {r.game && <Link className="btn primary" to={"/cabinet/games/" + r.game}>{r.title}{r.start ? " · " + date(r.start) : ""}</Link>}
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

export function FieldActions({ row, run, me }: Props & { me: Me }) {
  const { active, canReply, withdraw } = callStatus(row, Date.now());
  if (!active) return <p>Игра или поиск больше недоступны.</p>;
  if (!row.mine) return (
    <>
      {row.searching && me.card && canReply && <InvitePlayer row={row} me={me} run={run} />}
      {withdraw && (
        <button className="btn secondary" onClick={() => void run("/field/" + row.id + "/action/withdraw")}>
          Отозвать приглашение
        </button>
      )}
      <Safety run={run} target={{ entry: row.id }} />
    </>
  );
  return (
    <>
      {row.searching && (
        <>
          <b>Статус «Ищу игру» до {date(row.expires)}</b>
          <Invitations row={row} run={run} />
        </>
      )}
      <details>
        <summary>{row.searching ? "Завершить поиск" : "Снять клич"}</summary>
        <small>{row.searching ? "Статус и приглашения исчезнут с поля." : row.is_public ? "Игра останется на поле." : "Игра останется в расписании клуба."}</small>
        <button className="btn secondary" onClick={() => void run("/field/" + row.id + "/action/cancel")}>
          {row.searching ? "Выключить поиск" : "Снять клич"}
        </button>
      </details>
    </>
  );
}
