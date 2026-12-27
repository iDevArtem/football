import { PreviewCard } from "../ui/Presence";
import { Link } from "react-router-dom";
import { ChevronRight, Ellipsis, Goal, MapPin, Users } from "lucide-react";
import type { Call, Me } from "../../types/community";
import { levels } from "../../types/football";
import { canCreateFromCall } from "../../utils/createGame";
import { callTime, callTitle, group } from "../field/players";
import { Portrait } from "../field/Footballer";
import { ModalSheet } from "../ui/ModalSheet";
import { callDescription } from "./callLabel";
import { callStatus } from "./feed";
import { accessHelp, CallAccess } from "./CallAccess";
import { CallOptions, CallReplies } from "./Calls";
import { date, GameOffer, positions, states, type Run } from "./shared";

type Item = { row: Call; now: number; team: number };
export type Details = "members" | "options" | "offer";
type Props = Item & { me: Me; run: Run; busy: boolean };

function statusLabel(row: Call, { active, state, pending }: ReturnType<typeof callStatus>) {
  if (!active) return states[state];
  if (row.mine) return pending ? "Отклики · " + pending : "Ваш клич";
  if (row.response && row.response !== "withdrawn")
    return (
      {
        pending: "Жду ответа",
        accepted: "Принят",
        joined: "Записан",
        rejected: "Отклонён",
        joining: "Запись…",
      }[row.response] || states[row.response]
    );
  return state === "filled" ? "Мест нет" : "Свободно";
}

export function FeedRow({
  row,
  now,
  team,
  chosen,
  select,
  city,
}: Item & {
  chosen: boolean;
  select: () => void;
  city: string;
}) {
  const status = callStatus(row, now);
  const { active, pending, response } = status;
  return (
    <button className="games-row calls-row" aria-pressed={chosen} onClick={select}>
      <Portrait team={team} index={0} />
      <span className="games-name">
        <b>{callTitle(row)}</b>
        <small>
          {callTime(row.start, undefined, now)} · {city ? row.area : row.city}
        </small>
        <small>
          {row.mine ? "Вы" : row.name} ·{" "}
          {row.price
            ? row.price + " ₴" + (row.payer === "organizer" ? " от организатора" : "")
            : "Бесплатно"}
        </small>
      </span>
      <span
        className="games-count"
        data-tone={
          !active || row.response === "rejected"
            ? "closed"
            : pending || row.response === "pending"
              ? "reserve"
              : "open"
        }
      >
        <strong>{statusLabel(row, status)}</strong>
        <small>
          {active ? row.left + " из " + row.places : row.mine ? "Ваш клич" : states[response]}
        </small>
      </span>
      <ChevronRight size={17} />
    </button>
  );
}

export function FeedPreview({
  row,
  team,
  now,
  me,
  run,
  busy,
  open,
}: Props & { open: (panel: Details) => void }) {
  const { active, state, pending, canReply, withdraw, response } = callStatus(row, now);
  const title = callTitle(row);
  const description = callDescription(row, title);
  const area = [row.city, row.area, row.club].filter(Boolean).join(" · ");
  const role = [positions[row.position], levels[row.level]].filter(Boolean).join(" · ");
  const price = row.price
    ? row.price + " ₴ " + (row.payer === "organizer" ? "от организатора" : "с игрока")
    : "Бесплатно";
  const path = "/calls/" + row.id + "/action/";
  const game = row.game_id || row.public_game || (row.response === "joined" && row.offer?.id);
  const offer = active && row.response === "accepted" && row.offer;
  const field = "/?call=" + row.id;
  const deadline = callTime(row.expires, undefined, now)
    .replace("Сегодня, ", "")
    .replace("Завтра, ", "завтра в ");
  const members = 1 + row.places - row.left;
  const map =
    row.pitch &&
    "/venues?" +
      new URLSearchParams({
        map: "1",
        city: row.city,
        pin: row.pitch.venue,
        space: row.pitch.space,
        event: row.id,
      });
  const canCreate = active && canCreateFromCall(row, me, now);
  function mainAction() {
    if (game)
      return (
        <Link className="games-action" to={"/cabinet/games/" + game}>
          Открыть игру
        </Link>
      );
    if (row.training)
      return (
        <Link className="games-action" to={"/training?lesson=" + row.training}>
          Тренировка
        </Link>
      );
    if (canCreate)
      return (
        <Link className="games-action" to={"/games/new?call=" + row.id}>
          Создать игру
        </Link>
      );
    if (offer)
      return (
        <button className="games-action" aria-haspopup="dialog" onClick={() => open("offer")}>
          Условия записи
        </button>
      );
    if (canReply)
      return me.card ? (
        <button className="games-action" disabled={busy} onClick={() => void run(path + "reply")}>
          Откликнуться
        </button>
      ) : (
        <Link
          className="games-action"
          to="/cabinet/community?tab=settings"
          state={{ returnToFeed: true }}
        >
          Заполнить карточку
        </Link>
      );
    if (withdraw)
      return (
        <button className="games-secondary" disabled={busy} onClick={() => void run(path + "withdraw")}>
          Отозвать отклик
        </button>
      );
    return null;
  }
  const primary = mainAction();
  return (
    <PreviewCard className="games-preview calls-preview">
      <div className="games-meta">
        <span>{callTime(row.start, row.end, now)}</span>
        {(!row.mine || active) && (
          <button aria-label="Действия с кличем" aria-haspopup="dialog" onClick={() => open("options")}>
            <Ellipsis size={21} />
          </button>
        )}
      </div>
      <h2>{title}</h2>
      {description && <p className="calls-description">{description}</p>}
      <p>
        <MapPin size={16} />
        {map ? <Link to={map}>{area} · На карте</Link> : area}
      </p>
      <p>{[role, price].filter(Boolean).join(" · ")}</p>
      <div className="calls-summary">
        <button
          aria-haspopup="dialog"
          onClick={() => open("members")}
          aria-label={row.mine ? "Участники и отклики" : "Участники клича"}
        >
          <Portrait team={team} index={0} />
          <span>{row.mine ? "Ваш клич" : row.name}</span>
          {row.mine ? (
            <b>{pending ? "Ждут · " + pending : "Отклики · " + (row.replies?.length ?? 0)}</b>
          ) : (
            <b>
              <Users size={16} />
              {members}
            </b>
          )}
          <ChevronRight size={16} />
        </button>
        <span>
          {state === "open" ? "Свободно " + row.left + " из " + row.places : states[state]}
          <small>{active ? "До " + deadline : date(row.expires)}</small>
        </span>
      </div>
      {response && (
        <div className="calls-note" role="status">
          {states[response]}
        </div>
      )}
      {active && row.join_blocker && (
        <>
          <p>{accessHelp[row.join_blocker]}</p>
          <CallAccess reason={row.join_blocker} run={run} className="games-action" />
        </>
      )}
      {active && row.response === "accepted" && !row.linked && (
        <p>Ждём, когда организатор добавит игру. Запись нужно будет подтвердить отдельно.</p>
      )}
      {canReply && !me.card && <p>Для отклика нужна игровая карточка.</p>}
      {(primary || active) && (
        <div className="games-buttons">
          {primary}
          {active && (
            <Link className={primary ? "games-secondary" : "games-action"} to={field}>
              <Goal size={19} />
              На поле
            </Link>
          )}
        </div>
      )}
    </PreviewCard>
  );
}

export function CallDetailSheet({
  row,
  team,
  now,
  run,
  busy,
  panel,
  close,
}: Omit<Props, "me"> & { panel: Details; close: () => void }) {
  const { active, withdraw } = callStatus(row, now);
  const members = group(row);
  const label =
    panel === "options"
      ? "Действия с кличем"
      : panel === "offer"
        ? "Запись на игру"
        : row.mine
          ? "Группа и отклики"
          : "Группа";
  return (
    <ModalSheet open onClose={close} title={label} className="games-sheet calls-sheet">
      <fieldset disabled={busy}>
        {panel === "members" ? (
          <>
            <h3>В группе · {members.length}</h3>
            <div className="calls-members">
              {members.map((m, i) => (
                <div key={m.key}>
                  <Portrait team={team} index={i} />
                  <span>{m.name}</span>
                  {i === 0 && <small>Автор</small>}
                </div>
              ))}
            </div>
            {row.mine && (
              <>
                <h3>Отклики · {row.replies?.length || 0}</h3>
                {!row.replies?.length && <p>Откликов пока нет.</p>}
                <CallReplies row={row} run={run} />
              </>
            )}
          </>
        ) : panel === "offer" ? (
          active && row.response === "accepted" && row.offer ? (
            <>
              <p>Отклик принят. Чтобы попасть в состав или резерв, подтвердите условия игры.</p>
              <GameOffer game={row.offer} path={"/calls/" + row.id + "/action/join"} run={run} />
            </>
          ) : (
            <p>{row.response === "joined" ? states.joined : "Условия клича изменились"}</p>
          )
        ) : (
          <>
            <b>{callTitle(row)}</b>
            <p>
              {date(row.start)} — {date(row.end)}
            </p>
            <small>Срок клича · {date(row.expires)}</small>
            {withdraw && (
              <button
                className="games-secondary"
                onClick={() => void run("/calls/" + row.id + "/action/withdraw")}
              >
                Отозвать отклик
              </button>
            )}
            <CallOptions row={row} run={run} />
          </>
        )}
      </fieldset>
    </ModalSheet>
  );
}
