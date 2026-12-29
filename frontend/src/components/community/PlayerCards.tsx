import { PreviewCard } from "../ui/Presence";
import { useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarDays,
  Check,
  ChevronRight,
  Ellipsis,
  MapPin,
  Shield,
  UserPlus,
  UsersRound,
  Star,
} from "lucide-react";
import type { Contact, Me, Person } from "../../types/community";
import { levels } from "../../types/football";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { ModalSheet } from "../ui/ModalSheet";
import { closeLabel, connectionLabel, playerActions } from "./directory";
import { date, GameOffer, positions, Safety, type Run } from "./shared";

export type PlayerPanel = "invite" | "safety" | "remove" | "terms";
type Actions = { run: Run; busy: boolean; open: (panel: PlayerPanel) => void };
type CardProps = Actions & {
  me: Me;
  person: Person;
  contacts: Contact[];
  contact?: Contact;
  settings: () => void;
};
const path = (item: Contact) => "/contacts/" + encodeURIComponent(item.id);

function PlayerFace({ name, photo, large = false }: { name: string; photo?: string; large?: boolean }) {
  return (
    <PlayerAvatar
      name={name}
      avatarUrl={photo}
      size={large ? 74 : 50}
      className={large ? "directory-portrait" : "directory-face"}
    />
  );
}

function PositionMap({ position }: { position: string }) {
  const x = { GK: 13, DEF: 31, MID: 50, FWD: 76 }[position];
  if (!x) return null;
  return (
    <svg className="directory-pitch" viewBox="0 0 100 66" aria-hidden="true">
      <rect width="100" height="66" rx="12" fill="#197048" />
      <path fill="#237d52" d="M19 5h15v56H19zm31 0h16v56H50zm31 0h14v56H81z" />
      <g fill="none" stroke="#cef1d6" strokeWidth="1.4">
        <rect x="5" y="5" width="90" height="56" rx="4" />
        <path d="M50 5v56M5 19h13v28H5m90 0H82V19h13" />
        <circle cx="50" cy="33" r="9" />
      </g>
      <circle cx={x} cy="33" r="9" fill="#ffdf65" opacity=".35" />
      <circle cx={x} cy="33" r="5" fill="#ffe069" stroke="white" strokeWidth="2" />
    </svg>
  );
}

export function PlayerRow({
  person: p,
  contacts,
  chosen,
  select,
}: {
  person: Person;
  contacts: Contact[];
  chosen: boolean;
  select: () => void;
}) {
  const friend = contacts.find((c) => c.kind === "friend" && c.user === p.id);
  const follows = contacts.some((c) => c.kind === "follow" && !c.incoming && c.user === p.id);
  return (
    <button
      className="games-row directory-row"
      data-role={p.position}
      onClick={select}
      aria-pressed={chosen}
    >
      <PlayerFace name={p.alias} photo={p.avatar} />
      <span className="games-name">
        <b>{p.alias}</b>
        <small>{[p.looking_for_game && "Ищу игру", p.city, p.area].filter(Boolean).join(" · ")}</small>
      </span>
      <span className="games-count">
        <strong>{positions[p.position] || "Без позиции"}</strong>
        <small>
          {friend?.state === "active"
            ? "В друзьях"
            : friend
              ? "Запрос"
              : follows
                ? "Вы подписаны"
                : levels[p.level] || "Уровень не указан"}
        </small>
      </span>
      <ChevronRight size={18} />
    </button>
  );
}

export function ContactRow({
  contact: c,
  chosen,
  select,
}: {
  contact: Contact;
  chosen: boolean;
  select: () => void;
}) {
  const Icon =
    c.kind === "game"
      ? CalendarDays
      : c.kind === "club"
        ? Shield
        : c.kind === "follow"
          ? Star
          : UsersRound;
  return (
    <button className="games-row directory-row" onClick={select} aria-pressed={chosen}>
      <PlayerFace name={c.name} />
      <span className="games-name">
        <b>{c.name}</b>
        <small>{connectionLabel(c)}</small>
      </span>
      <Icon size={19} />
      <ChevronRight size={18} />
    </button>
  );
}

export function PlayerPreview({
  me,
  person: p,
  contacts,
  contact,
  run,
  busy,
  open,
  settings,
}: CardProps) {
  const { friend, follow, canFriend, canFollow, games, clubs, sent } = playerActions(me, p, contacts);
  const invite = games.length + clubs.length > 0;
  const send = (kind: "friend" | "follow") => void run("/contacts", { kind, target: p.id });
  const existing = friend || follow;
  return (
    <PreviewCard className="games-preview directory-preview" data-role={p.position}>
      <div className="games-meta">
        <span>{contact ? connectionLabel(contact) : "Карточка игрока"}</span>
        <button aria-label="Действия с игроком" aria-haspopup="dialog" onClick={() => open("safety")}>
          <Ellipsis size={22} />
        </button>
      </div>
      <div className="directory-bio">
        <PlayerFace name={p.alias} photo={p.avatar} large />
        <div>
          <h2>{p.alias}</h2>
          {p.looking_for_game && <Link to={"/?entry=" + p.looking_for_game}>Ищу игру · Предложить игру</Link>}
          <p>
            <MapPin size={16} />
            {[p.city, p.area].filter(Boolean).join(" · ")}
          </p>
          <strong>
            {[positions[p.position], levels[p.level]].filter(Boolean).join(" · ") ||
              "Позиция и уровень не указаны"}
          </strong>
        </div>
        <PositionMap position={p.position} />
      </div>
      {me.card && (
        <div className="directory-ties">
          {friend && contact?.kind !== "friend" && (
            <button onClick={() => open("safety")}>
              {friend.state === "active" ? (
                <>
                  <Check size={16} />
                  Друзья
                </>
              ) : friend.incoming ? (
                "Входящий запрос"
              ) : (
                "Запрос отправлен"
              )}
            </button>
          )}
          {follow && !(contact?.kind === "follow" && !contact.incoming) && (
            <button onClick={() => open("safety")}>
              <Star size={16} />
              Вы подписаны
            </button>
          )}
          {sent.some((c) => c.kind !== "friend") && (
            <Link to="/cabinet/notifications?tab=sent&topic=people">Приглашение отправлено</Link>
          )}
        </div>
      )}
      {!me.card && <p>Заполните игровую карточку, чтобы приглашать игроков.</p>}
      {me.card && !invite && !sent.some((c) => c.kind !== "friend") && !contact && (
        <p>
          {p.can_invite ? "Нет доступных игр или клубов для приглашения." : "Приглашения недоступны."}
        </p>
      )}
      {me.card?.scope === "hidden" && <p>Для дружбы и подписок нужна взаимная видимость карточек.</p>}
      <div className="games-buttons directory-actions">
        {!me.card && (
          <button className="games-action" onClick={settings}>
            Заполнить карточку
          </button>
        )}
        {invite && (
          <button className="games-action" aria-haspopup="dialog" onClick={() => open("invite")}>
            Пригласить
          </button>
        )}
        {canFriend && (
          <button
            className={invite ? "games-secondary" : "games-action"}
            disabled={busy}
            onClick={() => send("friend")}
          >
            <UserPlus size={18} />В друзья
          </button>
        )}
        {friend?.state === "pending" && friend.incoming && (
          <button
            className="games-secondary"
            disabled={busy}
            onClick={() => void run(path(friend) + "/accept")}
          >
            Принять дружбу
          </button>
        )}
        {canFollow && (
          <button
            className="games-secondary directory-star"
            disabled={busy}
            onClick={() => send("follow")}
            aria-label="Подписаться"
            title="Подписаться"
          >
            <Star size={20} />
            {!canFriend && <span>Подписаться</span>}
          </button>
        )}
        {me.card?.scope === "hidden" && (
          <button className="games-secondary" onClick={settings}>
            Видимость
          </button>
        )}
        {contact && !invite && !canFriend && !canFollow && (
          <button className="games-secondary" onClick={() => open("remove")}>
            {closeLabel(contact)}
          </button>
        )}
        {!contact && existing && !invite && !canFollow && !canFriend && (
          <button className="games-secondary" onClick={() => open("safety")}>
            Управление
          </button>
        )}
      </div>
    </PreviewCard>
  );
}

export function ContactPreview({ contact: c, run, busy, open }: Actions & { contact: Contact }) {
  const pending = c.state === "pending";
  const game = c.game;
  return (
    <PreviewCard className="games-preview directory-preview">
      <div className="games-meta">
        <span>
          {pending ? (c.incoming ? "Входящая заявка" : "Исходящая заявка") : connectionLabel(c)}
        </span>
        <button onClick={() => open("safety")} aria-label="Действия с игроком" aria-haspopup="dialog">
          <Ellipsis size={22} />
        </button>
      </div>
      <div className="directory-bio">
        <PlayerFace name={c.name} large />
        <div>
          <h2>{c.name}</h2>
          <strong>{connectionLabel(c)}</strong>
        </div>
      </div>
      {game && (
        <p>
          {date(game.start)} · {game.duration} мин · {game.area}
        </p>
      )}
      {pending && <p>Действует до {date(c.expires)}</p>}
      <div className="games-buttons">
        {pending &&
          c.incoming &&
          (game ? (
            <button className="games-action" onClick={() => open("terms")}>
              Условия игры
            </button>
          ) : (
            (c.kind === "friend" || c.kind === "club") && (
              <button
                className="games-action"
                disabled={busy}
                onClick={() => void run(path(c) + "/accept")}
              >
                {c.kind === "club" ? "Вступить в клуб" : "Принять дружбу"}
              </button>
            )
          ))}
        <button className="games-secondary" onClick={() => open("remove")}>
          {closeLabel(c)}
        </button>
      </div>
    </PreviewCard>
  );
}

function Invitations({
  me,
  person,
  contacts,
  run,
}: Pick<CardProps, "me" | "person" | "contacts" | "run">) {
  const { games, clubs } = playerActions(me, person, contacts);
  const [subject, setSubject] = useState("");
  const game = games.find((g) => subject === "game:" + g.id);
  const club = clubs.find((c) => subject === "club:" + c.id);
  return (
    <>
      <b>{person.alias}</b>
      {games.length > 0 && (
        <>
          <h3>На игру</h3>
          {games.map((g) => (
            <button
              className="directory-choice"
              key={g.id}
              aria-pressed={game === g}
              onClick={() => setSubject("game:" + g.id)}
            >
              <CalendarDays />
              <span>
                {g.title}
                <small>
                  {date(g.start)} · {g.reserve ? "Резерв" : g.area}
                </small>
              </span>
              {game === g && <Check />}
            </button>
          ))}
        </>
      )}
      {clubs.length > 0 && (
        <>
          <h3>В клуб</h3>
          {clubs.map((c) => (
            <button
              className="directory-choice"
              key={c.id}
              aria-pressed={club === c}
              onClick={() => setSubject("club:" + c.id)}
            >
              <Shield />
              <span>{c.name}</span>
              {club === c && <Check />}
            </button>
          ))}
        </>
      )}
      {!clubs.length && !games.length ? (
        <p>Нет доступных приглашений</p>
      ) : (
        <button
          className="games-action"
          disabled={!game && !club}
          onClick={() =>
            void run("/contacts", {
              kind: game ? "game" : "club",
              target: person.id,
              subject: (game || club).id,
            })
          }
        >
          Отправить приглашение
        </button>
      )}
    </>
  );
}

export function PlayerSheet({
  panel,
  close,
  contact: c,
  person,
  contacts,
  me,
  run,
  busy,
}: Omit<CardProps, "open" | "settings" | "person"> & {
  person?: Person;
  panel: PlayerPanel;
  close: () => void;
}) {
  const title = {
    invite: "Пригласить",
    safety: "Действия с игроком",
    remove: "Подтверждение",
    terms: "Условия игры",
  }[panel];
  const links = person ? playerActions(me, person, contacts) : null;
  const removable = [links?.friend, links?.follow, c?.kind === "follow" && c.incoming ? c : null].filter(
    Boolean,
  );
  return (
    <ModalSheet open onClose={close} title={title} className="games-sheet calls-sheet directory-sheet">
      <fieldset disabled={busy}>
        {panel === "invite" && person && (
          <Invitations me={me} contacts={contacts} run={run} person={person} />
        )}
        {panel === "terms" && c?.game && c.incoming && (
          <GameOffer game={c.game} path={path(c) + "/accept"} run={run} />
        )}
        {panel === "remove" && c && (
          <>
            <b>{c.name}</b>
            <p>{connectionLabel(c)}</p>
            {c.state === "pending" && <p>После закрытия повторное приглашение возможно через сутки.</p>}
            <button className="games-action" onClick={() => void run(path(c) + "/close")}>
              {closeLabel(c)}
            </button>
            <button className="games-secondary" onClick={close}>
              Назад
            </button>
          </>
        )}
        {panel === "safety" && (
          <>
            <b>{person?.alias || c.name}</b>
            {removable.map((link) => (
              <details key={link.id}>
                <summary>
                  {closeLabel(link)}
                  {link.kind === "friend" && link.state === "pending" && " запрос в друзья"}
                </summary>
                <p>Повторный запрос или подписка будут доступны через сутки.</p>
                <button className="btn secondary" onClick={() => void run(path(link) + "/close")}>
                  Подтвердить
                </button>
              </details>
            ))}
            <Safety run={run} target={{ user: person?.id || c.user }} />
          </>
        )}
      </fieldset>
    </ModalSheet>
  );
}
