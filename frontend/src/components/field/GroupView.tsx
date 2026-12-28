import { Link } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  Clock3,
  Ellipsis,
  MapPin,
  Megaphone,
  Shirt,
  Users,
} from "lucide-react";
import type { Call } from "../../types/community";
import { levels } from "../../types/football";
import { positions, states, type Run } from "../community/shared";
import { availability, callCost } from "../community/callLabel";
import { accessHelp, CallAccess } from "../community/CallAccess";
import { ArenaDialog } from "../live/ArenaDialog";
import { Portrait } from "./Footballer";
import { Playground } from "./Playground";
import { callTime, callTitle, group } from "./players";
import { useCallMotion } from "./useCallMotion";
import "../live/live.css";
import "../live/arena.css";
import "./group.css";

interface Props {
  row: Call;
  team: number;
  paused: boolean;
  busy?: boolean;
  back: () => void;
  details: () => void;
  create?: () => void;
  preview?: () => void;
  respond: (name: "reply" | "withdraw" | "accept" | "reject", key?: string) => void;
  run?: Run;
  needsCard?: boolean;
  demo?: boolean;
  switching?: boolean;
}

function Primary({ row, busy, create, preview, respond, details, needsCard, switching, run }: Props) {
  if (preview)
    return (
      <button className="main-action" onClick={preview}>
        Открыть игру
      </button>
    );
  const game = row.game_id || row.public_game || (row.response === "joined" && row.offer?.id);
  if (game) return <Link to={"/cabinet/games/" + game}>Открыть игру</Link>;
  if (row.training) return <Link to={"/training?lesson=" + row.training}>Открыть тренировку</Link>;
  if (row.searching && row.mine) return <button className="main-action" onClick={details}>Предложения · {row.replies?.length ?? 0}</button>;
  if (row.searching && !needsCard && (!row.response || row.response === "withdrawn"))
    return <button className="main-action" onClick={details}>Предложить игру</button>;
  if (create)
    return (
      <button className="main-action" onClick={create}>
        Создать игру
      </button>
    );
  if (!row.mine && row.response === "accepted" && row.offer)
    return (
      <button className="main-action" onClick={details}>
        Условия записи в игру
      </button>
    );
  if (run && (row.join_blocker === "age" || row.join_blocker === "invites"))
    return <CallAccess key={row.join_blocker} reason={row.join_blocker} run={run} className="main-action" />;
  if (!row.mine && ["pending", "accepted"].includes(row.response))
    return (
      <button disabled={busy} onClick={() => respond("withdraw")}>
        Отозвать отклик
      </button>
    );
  if (
    !row.mine &&
    row.left > 0 &&
    row.state === "open" &&
    (!row.response || row.response === "withdrawn")
  )
    return (
      <button className="main-action" disabled={busy} onClick={() => respond("reply")}>
        {needsCard
          ? "Заполнить карточку для отклика"
          : switching
            ? "Перейти в эту группу"
            : "Откликнуться"}
      </button>
    );
  return <button onClick={details}>Подробнее о кличе</button>;
}

export function GroupView(props: Props) {
  const { row, team, back, paused, busy, details, respond, demo } = props;
  const members = group(row);
  const invitation = members[0].title;
  const long = invitation.length > 64;
  const location = [row.city, row.area, row.club].filter(Boolean).join(" · ");
  const queue = row.mine ? (row.replies ?? []).filter((r) => r.state === "pending") : [];
  const scene = useCallMotion(paused);
  return (
    <ArenaDialog back={back} label={long ? callTitle(row) : invitation}>
      <div className="group-stage" ref={scene}>
        <button className="group-back" onClick={back}>
          <ChevronLeft /> Все кличи
        </button>
        <div className="group-scene">
          <Playground rows={[row]} closeTeam={team} select={details} paused={paused} />
        </div>
        <section
          className="group-panel"
          data-owner={row.mine}
          aria-label={row.mine ? "Мой клич" : "Клич"}
        >
          <div className="group-body">
            <header>
              <Megaphone />
              {row.direct || row.searching ? callTitle(row) : row.mine ? "Мой клич" : "Клич"}
              {demo && <small>Демо</small>}
              <button onClick={details} aria-label="Подробности и действия" aria-haspopup="dialog">
                <Ellipsis />
              </button>
            </header>
            <h2 data-long={long}>{invitation}</h2>
            <div className="group-terms">
              <div>
                <Clock3 />
                {callTime(row.start, row.end)}
              </div>
              <div>
                <MapPin />
                {row.pitch && !demo ? (
                  <Link to={"/venues?" + new URLSearchParams({
                    map: "1", city: row.city, pin: row.pitch.venue, space: row.pitch.space, event: row.id,
                  })}>
                    {location} · На карте
                  </Link>
                ) : location}
              </div>
              <div>
                <Users />
                {availability(row)} · {callCost(row)}
              </div>
              {(row.position || row.level) && (
                <div>
                  <Shirt />
                  {[positions[row.position], levels[row.level]].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>
            {row.mine && !row.direct ? (
              <>
                <details className="group-members">
                  <summary>
                    <span>
                      {members.slice(0, 3).map((p, i) => (
                        <Portrait key={p.key} team={team} index={i} />
                      ))}
                    </span>
                    В группе · {members.length}
                    <ChevronRight />
                  </summary>
                  {members.map((p, i) => (
                    <div key={p.key}>
                      {p.name}
                      {!i && " · Автор"}
                    </div>
                  ))}
                </details>
                <h3 aria-live="polite">Отклики · {queue.length}</h3>
                {queue.map(({ name, key }, i) => (
                  <div className="group-request" key={key}>
                    <Portrait team={i % 2 ? 2 : 1} index={i} seated />
                    <b>{name}</b>
                    {row.searching ? <button onClick={details}>Посмотреть</button> : <button
                      disabled={busy || !row.left}
                      onClick={() => respond("accept", key)}
                      aria-label={"Принять · " + name}
                    >
                      Принять
                    </button>}
                    <button
                      disabled={busy}
                      onClick={() => respond("reject", key)}
                      aria-label={"Отклонить · " + name}
                    >
                      Отклонить
                    </button>
                  </div>
                ))}
                {!queue.length && <p>Новых откликов пока нет.</p>}
              </>
            ) : (
              <>
                <h3>{row.direct ? "На поле" : "Участники"} · {members.length}</h3>
                <div className="group-roster">
                  {members.map((p, i) => (
                    <div key={p.key}>
                      <Portrait team={team} index={i} />
                      <b>{p.name}</b>
                      {!i && <small>Автор</small>}
                    </div>
                  ))}
                </div>
                {demo && !row.response && <p>В демо автор сразу принимает отклик.</p>}
                {row.response && <strong role="status">{states[row.response]}</strong>}
                {row.join_blocker && <p>{accessHelp[row.join_blocker]}</p>}
                {!demo && row.response === "accepted" && !row.linked && (
                  <p>Ждём, когда организатор добавит игру. Запись нужно будет подтвердить отдельно.</p>
                )}
              </>
            )}
          </div>
          <footer>
            <Primary {...props} />
          </footer>
        </section>
      </div>
    </ArenaDialog>
  );
}
