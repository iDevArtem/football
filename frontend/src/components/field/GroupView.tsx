import { Link } from "react-router-dom";
import {
  ChevronLeft,
  ChevronRight,
  Clock3,
  Ellipsis,
  MapPin,
  UserRoundSearch,
  CalendarDays,
  Shirt,
  Users,
} from "lucide-react";
import type { FieldEntry } from "../../types/community";
import { levels } from "../../types/football";
import { positions, states } from "../community/shared";
import { availability, callCost } from "../community/callLabel";
import { ArenaDialog } from "../live/ArenaDialog";
import { Portrait } from "./Footballer";
import { Playground } from "./Playground";
import { callTime, callTitle, group } from "./players";
import { useCallMotion } from "./useCallMotion";
import "../live/live.css";
import "../live/arena.css";
import "./group.css";

interface Props {
  row: FieldEntry;
  team: number;
  paused: boolean;
  busy?: boolean;
  back: () => void;
  details: () => void;
  preview?: () => void;
  openDemoGame?: (game: string) => void;
  respond: (name: "reply" | "withdraw" | "accept" | "reject", key?: string) => void;
  needsCard?: boolean;
  demo?: boolean;
  switching?: boolean;
}

function Primary({ row, busy, preview, respond, details, needsCard, switching }: Props) {
  if (preview)
    return (
      <button className="main-action" onClick={preview}>
        Открыть игру
      </button>
    );
  if (row.game_id) return <Link to={"/cabinet/games/" + row.game_id} state={{ fromSchedule: true }}>Открыть игру</Link>;
  if (row.searching) {
    if (row.mine) return <button className="main-action" onClick={details}>Управлять поиском</button>;
    if (row.response === "pending")
      return <button disabled={busy} onClick={() => respond("withdraw")}>Отозвать приглашение</button>;
    if (row.response === "rejected") return <button onClick={details}>Подробнее</button>;
    return (
      <button className="main-action" disabled={busy} onClick={needsCard ? () => respond("reply") : details}>
        {needsCard ? "Заполнить карточку игрока" : "Пригласить в игру"}
      </button>
    );
  }
  if (!row.mine && ["pending", "accepted"].includes(row.response))
    return (
      <button disabled={busy} onClick={() => respond("withdraw")}>
        Отменить запись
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
          ? "Заполнить карточку игрока"
          : switching
            ? "Перейти в эту группу"
            : "Записаться"}
      </button>
    );
  return <button onClick={details}>Подробнее об игре</button>;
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
          <ChevronLeft /> На поле
        </button>
        <div className="group-scene">
          <Playground rows={[row]} closeTeam={team} select={details} paused={paused} />
        </div>
        <section
          className="group-panel"
          data-owner={row.mine}
          aria-label={row.searching ? "Поиск игры" : "Игра"}
        >
          <div className="group-body">
            <header>
              {row.searching ? <UserRoundSearch /> : <CalendarDays />}
              {row.searching ? (row.mine ? "Мой поиск" : row.name) : callTitle(row)}
              {demo && <small>Демо</small>}
              {members[0].playingLabel && <mark data-started>{members[0].playingLabel}</mark>}
              {row.recruiting && <mark>Нужны игроки</mark>}
              {(!row.direct || row.has_call) && (
                <button onClick={details} aria-label="Подробности и действия" aria-haspopup="dialog">
                  <Ellipsis />
                </button>
              )}
            </header>
            <h2 data-long={long}>{invitation}</h2>
            {row.description && (row.game_title || row.searching) && row.description !== invitation && <p>{row.description}</p>}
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
                {members[0].playingLabel ? "Игроков · " + (row.places - row.left)
                  : row.searching && row.places === 1 ? "Один игрок" : availability(row)} · {callCost(row)}
              </div>
              {(row.position || row.level) && (
                <div>
                  <Shirt />
                  {[positions[row.position], levels[row.level]].filter(Boolean).join(" · ")}
                </div>
              )}
            </div>
            {row.searching ? (
              row.mine ? (
                <>
                  <h3>Приглашения · {queue.length}</h3>
                  {!queue.length && <p>Вы на поле. Организаторы могут пригласить вас в игру.</p>}
                  {queue.map(({ key, name, game, title, start }) => (
                    <div className="group-request" key={key}>
                      {!game ? <b>Игра недоступна</b> : demo
                        ? <button onClick={() => props.openDemoGame?.(game)}>{title}</button>
                        : <Link to={"/cabinet/games/" + game}>{title} · {name}{start && <small>{callTime(start)}</small>}</Link>}
                      <button disabled={busy} onClick={() => respond("reject", key)} aria-label={"Отклонить · " + name}>
                        Отклонить
                      </button>
                    </div>
                  ))}
                </>
              ) : (
                <p role="status">{row.response === "pending" ? "Приглашение отправлено"
                  : row.response === "rejected" ? "Игрок отклонил приглашение" : "Игрок сам подтвердит запись в игру."}</p>
              )
            ) : row.mine && !row.direct ? (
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
                <h3 aria-live="polite">Заявки · {queue.length}</h3>
                {queue.map(({ name, key }, i) => (
                  <div className="group-request" key={key}>
                    <Portrait team={i % 2 ? 2 : 1} index={i} seated />
                    <b>{name}</b>
                    <button
                      disabled={busy || !row.left}
                      onClick={() => respond("accept", key)}
                      aria-label={"Принять · " + name}
                    >
                      Принять
                    </button>
                    <button
                      disabled={busy}
                      onClick={() => respond("reject", key)}
                      aria-label={"Отклонить · " + name}
                    >
                      Отклонить
                    </button>
                  </div>
                ))}
                {!queue.length && <p>Новых заявок пока нет.</p>}
              </>
            ) : (
              <>
                <h3>{row.direct ? "В основе · " + (row.places - row.left) : "Участники · " + members.length}</h3>
                <div className="group-roster">
                  {members.map((p, i) => (
                    <div key={p.key}>
                      <Portrait team={team} index={i} />
                      <b>{p.name}</b>
                      {!i && p.name !== "Организатор" && <small>{row.direct ? "Организатор" : "Автор"}</small>}
                    </div>
                  ))}
                </div>
                {demo && !row.response && <p>В демо запись подтверждается сразу.</p>}
                {row.response && <strong role="status">{row.response === "accepted" ? "Вы в игре" : states[row.response]}</strong>}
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
