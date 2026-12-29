import { PreviewCard } from "../ui/Presence";
import { Link } from "react-router-dom";
import { ChevronRight, Ellipsis, Goal, MapPin, Users } from "lucide-react";
import type { FieldEntry, Me } from "../../types/community";
import { levels } from "../../types/football";
import { callTime, callTitle, group } from "../field/players";
import { Portrait } from "../field/Footballer";
import { ModalSheet } from "../ui/ModalSheet";
import { availability, callCost, callDescription } from "./callLabel";
import { callStatus } from "./feed";
import { CallOptions, CallReplies, SuggestGame } from "./Calls";
import { date, positions, states, type Run } from "./shared";

type Item = { row: FieldEntry; now: number; team: number };
export type Details = "members" | "options";
type Props = Item & { me: Me; run: Run; busy: boolean };

function statusLabel(row: FieldEntry, { active, state, pending }: ReturnType<typeof callStatus>) {
  if (!active) return states[state];
  if (row.mine) return pending ? "Предложения · " + pending : row.searching ? "Мой поиск" : "Ваш клич";
  if (row.response && row.response !== "withdrawn")
    return (
      {
        pending: "Жду ответа",
        accepted: "Принят",
        joined: "Записан",
        rejected: "Отклонено",
        joining: "Запись…",
      }[row.response] || states[row.response]
    );
  if (row.searching) return "Ищут игру";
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
          {callCost(row)}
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
          {active ? row.searching ? row.places + " чел." : row.left + " из " + row.places : row.mine ? "Ваш клич" : states[response]}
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
  const price = callCost(row);
  const path = "/field/" + row.id + "/action/";
  const game = row.game_id;
  const field = "/?entry=" + row.id;
  const deadline = callTime(row.expires, undefined, now)
    .replace("Сегодня, ", "")
    .replace("Завтра, ", "завтра в ");
  const members = group(row).length;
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
  function mainAction() {
    if (game)
      return (
        <Link className="games-action" to={"/cabinet/games/" + game}>
          Открыть игру
        </Link>
      );
    if (canReply && row.searching && me.card) return <SuggestGame row={row} me={me} run={run} />;
    if (canReply)
      return (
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
          Отозвать предложение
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
          aria-label={row.mine ? "Участники и предложения" : "Участники клича"}
        >
          <Portrait team={team} index={0} />
          <span>{row.mine ? (row.searching ? "Мой поиск" : "Ваш клич") : row.name}</span>
          {row.mine && !row.direct ? (
            <b>{pending ? "Ждут · " + pending : "Предложения · " + (row.replies?.length ?? 0)}</b>
          ) : (
            <b>
              <Users size={16} />
              {members}
            </b>
          )}
          <ChevronRight size={16} />
        </button>
        <span>
          {state === "open" ? availability(row) : states[state]}
          <small>{active ? "До " + deadline : date(row.expires)}</small>
        </span>
      </div>
      {response && (
        <div className="calls-note" role="status">
          {states[response]}
        </div>
      )}
      {canReply && !me.card && <p>Чтобы предложить игру, заполните игровую карточку.</p>}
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
  const { withdraw } = callStatus(row, now);
  const members = group(row);
  const label = panel === "options" ? (row.searching ? "Поиск игры" : "Действия с кличем")
    : row.searching && row.mine ? "Предложения" : "Группа";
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
            {row.mine && !row.direct && (
              <>
                <h3>Предложения · {row.replies?.length || 0}</h3>
                {!row.replies?.length && <p>Предложений пока нет.</p>}
                <CallReplies row={row} run={run} />
              </>
            )}
          </>
        ) : (
          <>
            <b>{callTitle(row)}</b>
            <p>
              {date(row.start)} — {date(row.end)}
            </p>
            <small>До {date(row.expires)}</small>
            {withdraw && (
              <button
                className="games-secondary"
                onClick={() => void run("/field/" + row.id + "/action/withdraw")}
              >
                Отозвать предложение
              </button>
            )}
            <CallOptions row={row} run={run} />
          </>
        )}
      </fieldset>
    </ModalSheet>
  );
}
