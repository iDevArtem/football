import { LoadingState } from "../ui/Feedback";
import { Link } from "react-router-dom";
import { lazy, Suspense } from "react";
import { createPortal } from "react-dom";
import type { CallFormProps } from "../create-call/CreateCall";
import { Clock3, MapPin } from "lucide-react";
import type { Me, Call } from "../../types/community";
import { levels } from "../../types/football";
import { callStatus } from "./feed";
import { accessHelp, CallAccess } from "./CallAccess";
import { canCreateFromCall } from "../../utils/createGame";
import { GameLink, GameOffer, Safety, date, intents, positions, states, type Run } from "./shared";

const CreateCall = lazy(() => import("../create-call/CreateCall"));

export function CallForm(props: CallFormProps) {
  return createPortal(
    <Suspense fallback={<div className="scene-loading"><LoadingState>Открываем клич…</LoadingState></div>}>
      <CreateCall {...props} />
    </Suspense>,
    document.body,
  );
}

interface Props {
  row: Call;
  run: Run;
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
          <small>{states[!active && r.state === "pending" ? "unanswered" : r.state]}</small>
          {active && r.state === "pending" && (
            <div className="cm-row">
              <button
                className="btn primary"
                aria-label={"Принять · " + r.name}
                disabled={!row.left || row.state !== "open"}
                onClick={() => action("accept", r.key)}
              >
                Принять
              </button>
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
      {!row.linked && (
        <Link to={"/training?tab=new&call=" + row.id} state={{ call: row }}>
          Создать тренировку из клича
        </Link>
      )}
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
        <small>{active ? "Мест · " + row.left + " из " + row.places : states[state]}</small>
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
          row.price
            ? row.price + " ₴ · платит " + (row.payer === "player" ? "игрок" : "организатор")
            : "Бесплатно",
        ]
          .filter(Boolean)
          .join(" · ")}
      </b>
      <small>
        {row.mine ? "Ваш клич" : row.name} · до {date(row.expires)}
      </small>
      <b>
        На поле · {1 + row.places - row.left} из {row.places + 1}
      </b>
      <div className="cm-row">
        <b>{row.mine ? "Вы" : row.name}</b>
        <small>Автор · На поле</small>
      </div>
      {row.training && <Link to={"/training?lesson=" + row.training}>Открыть тренировку</Link>}
      {row.mine ? (
        <>
          {row.game_id && <GameLink id={row.game_id} />}
          <CallReplies row={row} run={run} />
          {active && canCreateFromCall(row, me) && (
            <Link to={"/games/new?call=" + row.id}>Создать игру из клича</Link>
          )}
          <CallOptions row={row} run={run} />
        </>
      ) : (
        <>
          {response && <b>{states[response]}</b>}
          {me.card && canReply && (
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
