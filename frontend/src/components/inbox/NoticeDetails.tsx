import { useState } from "react";
import { Link } from "react-router-dom";
import {
  CalendarDays,
  Clock3,
  Dumbbell,
  Goal,
  Handshake,
  Megaphone,
  MessageCircle,
  Shield,
  MapPin,
  UserPlus,
  UsersRound,
} from "lucide-react";
import { ModalSheet } from "../ui/ModalSheet";
import { GameOffer, date } from "../community/shared";
import type { Notice } from "../../types/inbox";
import { type Decision, decisions, destination, gameDecision, heading } from "./notices";

const icons = {
  game: Goal,
  club: Shield,
  friend: UserPlus,
  reply: MessageCircle,
  call: Megaphone,
  match: CalendarDays,
  lesson: Dumbbell,
  order: Handshake,
  booking: MapPin,
  membership: UsersRound,
};
export function SymbolBadge({ kind }: { kind: Notice["kind"] }) {
  const Icon = icons[kind];
  return (
    <span className="ib-symbol" data-kind={kind}>
      <Icon size={23} strokeWidth={2.15} />
    </span>
  );
}

function context(row: Notice) {
  switch (row.kind) {
    case "game":
      return row.group === "sent"
        ? "Вы пригласили игрока на встречу."
        : "Проверьте условия перед записью на игру.";
    case "club":
      return row.group === "sent"
        ? "Вы пригласили игрока в клуб."
        : "После принятия приглашения вы станете игроком клуба.";
    case "friend":
      return row.group === "updates"
        ? "Запрос в друзья принят."
        : row.group === "sent"
          ? "Ждём ответа игрока."
          : "Игрок хочет добавить вас в друзья.";
    case "membership":
      return row.group === "requests"
        ? "Игрок хочет вступить в ваш клуб."
        : row.state === "pending"
          ? "Ваша заявка ждёт решения клуба."
          : row.state === "active"
            ? "Теперь вы в составе клуба."
            : "Клуб отклонил заявку на вступление.";
    case "reply":
      if (row.searching) return "Откройте клич, чтобы посмотреть предложение и условия записи.";
      return row.available
        ? "Принятый отклик займёт место в группе. Запись на игру игрок подтверждает отдельно."
        : "Свободных мест в группе пока нет.";
    case "call":
      return row.state === "pending"
        ? "Ждём ответа автора клича."
        : row.state === "rejected"
          ? "Автор клича отклонил ваш отклик."
          : row.game || row.public_game || row.training
            ? "Автор принял ваш отклик. Проверьте условия перед записью."
            : "Автор принял ваш отклик. Следите за группой на поле.";
    case "match":
      if (row.state === "cancelled") return "Организатор отменил матч. Приезжать на игру не нужно.";
      return [
        row.previous_start && `Игру перенесли с ${date(row.previous_start)} на ${date(row.start)}.`,
        !row.previous_start && !row.place_changed && "До начала меньше суток.",
        row.state === "reserve" ? "Вы пока в резерве." : "Вы в основном составе.",
      ].filter(Boolean).join(" ");
    case "booking":
      return row.state === "cancel"
        ? "Клиент просит отменить бронь. Проверьте условия в журнале."
        : "Клиент ждёт вашего решения. Проверьте время и условия аренды.";
    case "order":
      return row.state === "requested"
        ? "Заказчик ждёт ответа. Условия и действия доступны в заказе."
        : row.state === "held"
          ? "Исполнитель принял заявку. Подтвердите заказ до окончания резерва."
          : "Исполнитель отметил заказ выполненным. Проверьте результат.";
    case "lesson":
      return "Проверьте условия и выберите способ записи на тренировку.";
  }
}

interface Props {
  row?: Notice;
  close: () => void;
  run: (decision: Decision) => Promise<boolean>;
  busy: boolean;
  error: string;
}

export function NoticeDetails({ row, close, run, busy, error }: Props) {
  const [confirm, ask] = useState(false);
  if (!row)
    return (
      <ModalSheet open onClose={close} title="Событие недоступно" className="games-sheet ib-sheet">
        <p role="status">Условия изменились или срок действия истёк. Проверьте список уведомлений.</p>
        <button className="games-action" onClick={close}>
          К списку
        </button>
      </ModalSheet>
    );
  const next = destination(row);
  const join = gameDecision(row);
  const { yes, no } = decisions(row);
  const call = row.kind === "call" || row.kind === "reply";
  const title = row.kind === "club" ? row.club_name : row.kind === "game" ? row.game.title : row.title;
  const start = row.kind === "game" ? row.game.start : row.start;
  const name = row.kind === "membership" && row.group !== "requests" ? undefined : row.name;
  return (
    <ModalSheet open className="games-sheet ib-sheet board-form" title={heading(row)} onClose={close}>
      <fieldset disabled={busy} className="fb ib-details">
        <div className="ib-preview">
          <SymbolBadge kind={row.kind} />
          <div>
            <b>{name || title}</b>
            {name && title && (!join || call || confirm) && <span>{title}</span>}
            {start && (!join || call || confirm) && (
              <small>
                <CalendarDays size={15} />
                {date(start)}
              </small>
            )}
            {call && (
              <small>
                {row.city} · {row.area}
                {row.price > 0
                  ? " · " + row.price + " ₴ · платит " + (row.payer === "player" ? "игрок" : "организатор")
                  : ""}
              </small>
            )}
          </div>
        </div>
        {error && <p role="alert">{error}</p>}
        {confirm && no ? (
          <>
            <strong>{row.group === "sent" ? "Отозвать запрос?" : "Подтвердите отказ"}</strong>
            <button className="ib-danger" onClick={() => void run(no)}>
              {no.label}
            </button>
            <button className="games-secondary" onClick={() => ask(false)}>
              Вернуться
            </button>
          </>
        ) : (
          <>
            <p>{context(row)}</p>
            {row.expires && (
              <small className="ib-expiry">
                <Clock3 size={17} />
                До {date(row.expires)}
              </small>
            )}
            {join && (
              <GameOffer
                game={join.offer}
                path={join.path}
                run={(path, body) =>
                  run({
                    path,
                    body: { ...body, ...join.body },
                    message: "Запись подтверждена",
                    label: "Подтвердить запись",
                  })
                }
              />
            )}
            {yes && (
              <button className="games-action" onClick={() => void run(yes)}>
                {yes.label}
              </button>
            )}
            {next && (
              <Link className={yes || join ? "games-secondary" : "games-action"} to={next[1]}>
                {next[0]}
              </Link>
            )}
            {no && (
              <button className="ib-decline" onClick={() => ask(true)}>
                {no.label}
              </button>
            )}
          </>
        )}
      </fieldset>
    </ModalSheet>
  );
}
