import type { Notice } from "../../types/inbox";

export const tabs = { all: "Все", invites: "Приглашения", requests: "Заявки", sent: "Отправленные" };
export type Tab = keyof typeof tabs;
export const tabFor = (key: string | null): Tab =>
  (Object.keys(tabs) as Tab[]).find((k) => k === key) ?? "all";

export function heading(row: Notice) {
  const sent = row.group === "sent";
  switch (row.kind) {
    case "game":
      return sent ? "Приглашение отправлено" : "Приглашение на игру";
    case "club":
      return sent ? "Приглашение в клуб отправлено" : "Приглашение в клуб";
    case "friend":
      return row.group === "updates" ? "Теперь вы друзья" : sent ? "Запрос отправлен" : "Запрос в друзья";
    case "membership":
      return row.state === "pending"
        ? sent
          ? "Заявка отправлена"
          : "Заявка в клуб"
        : row.state === "active"
          ? "Вас приняли в клуб"
          : "Заявка отклонена";
    case "reply":
      return row.searching ? "Вам предложили игру" : "Отклик на клич";
    case "call":
      return row.state === "accepted"
        ? "Ваш отклик принят"
        : row.state === "rejected"
          ? "Отклик отклонён"
          : "Вы откликнулись";
    case "match":
      if (row.state === "cancelled") return "Игра отменена";
      if (row.place_changed) return row.state === "reserve" ? "Вы в резерве" : "Вы в основном составе";
      if (row.previous_start) return "Игра перенесена";
      return row.state === "reserve" ? "Вы в резерве" : "Скоро игра";
    case "lesson":
      return "Приглашение на тренировку";
    case "order":
      return row.state === "requested"
        ? "Заявка на услугу"
        : row.state === "held"
          ? "Подтвердите заказ"
          : "Подтвердите выполнение";
    case "booking":
      return row.state === "cancel" ? "Запрос отмены брони" : "Заявка на аренду";
  }
}

export function description(row: Notice) {
  switch (row.kind) {
    case "game":
      return row.name + " · " + row.game.title;
    case "club":
      return row.name + " · " + row.club_name;
    case "friend":
      return row.name;
    case "membership":
      return row.group === "requests" ? row.name + " · " + row.title : row.title;
    case "lesson":
    case "reply":
    case "call":
      return row.name + " · " + row.title;
    case "match":
    case "booking":
    case "order":
      return row.title;
  }
}

export const topics = { people: "Игроки", clubs: "Клубы", calls: "Кличи", games: "Игры", services: "Записи и заказы" };

export function matchesTopic(row: Notice, topic: string | null, club?: string | null) {
  if (club && (row.kind !== "membership" || row.club !== club)) return false;
  switch (topic) {
    case "people": return ["friend", "club", "game"].includes(row.kind);
    case "clubs": return row.kind === "membership" || row.kind === "club";
    case "calls": return row.kind === "reply" || row.kind === "call";
    case "games": return row.kind === "match" || row.kind === "game";
    case "services": return ["order", "lesson", "booking"].includes(row.kind);
    default: return true;
  }
}

export function inTab(row: Notice, tab: Tab, unread: boolean, search: string) {
  if (tab === "all" ? row.group === "sent" : row.group !== tab) return false;
  if (unread && row.read) return false;
  const text = search.trim().toLowerCase();
  return !text || (heading(row) + " " + description(row)).toLowerCase().includes(text);
}

export function dateLabel(time: number, now: number) {
  if (!time) return "Ранее";
  const day = new Date(time),
    today = new Date(now);
  if (day.toDateString() === today.toDateString()) return "Сегодня";
  today.setDate(today.getDate() - 1);
  if (day.toDateString() === today.toDateString()) return "Вчера";
  return day.toLocaleDateString("ru-RU", { day: "numeric", month: "long" });
}

export function destination(row: Notice): [string, string] | null {
  const id = encodeURIComponent(row.target);
  switch (row.kind) {
    case "lesson":
      return ["К тренировке", "/training?tab=mine&player=1&lesson=" + id];
    case "booking":
      return ["Открыть бронь", "/venues/" + encodeURIComponent(row.venue) + "?tab=bookings&work=1&booking=" + id];
    case "order":
      return ["Открыть заказ", "/training?tab=mine&" + (row.state === "requested" ? "work" : "player") + "=1&order=" + id];
    case "match":
      return ["Открыть игру", "/cabinet/games/" + id];
    case "membership":
      return row.state === "rejected"
        ? null
        : row.group === "sent"
          ? ["К клубам", "/clubs"]
          : ["К клубу", "/cabinet/clubs/" + encodeURIComponent(row.club)];
    case "friend":
      return row.group === "updates" ? ["Мои друзья", "/cabinet/community?tab=contacts&view=friends"] : null;
    case "call":
      if (row.state === "accepted" && row.training)
        return ["К тренировке", "/training?tab=mine&lesson=" + encodeURIComponent(row.training)];
      if (row.state === "accepted" && row.public_game && !row.game)
        return ["К игре", "/cabinet/games/" + encodeURIComponent(row.public_game)];
      if (row.state === "rejected") return ["Найти другой клич", "/cabinet/community"];
      return ["Открыть клич", "/?call=" + id];
    case "reply":
      return ["Открыть клич", "/?call=" + id];
    default:
      return null;
  }
}

export interface Decision {
  path: string;
  label: string;
  message: string;
  body?: object;
  method?: "DELETE";
}
export function decisions(row: Notice): { yes?: Decision; no?: Decision } {
  const sent = row.group === "sent";
  const id = encodeURIComponent(row.target);
  const withdraw = sent ? "Отозвать" : "Отклонить";
  const message = sent ? "Заявка отозвана" : "Заявка отклонена";
  if (row.kind === "membership" && row.state === "pending") {
    const path = "/clubs/" + encodeURIComponent(row.club);
    const query = "?pending_at=" + row.at;
    if (sent)
      return {
        no: { path: path + "/join-request" + query, label: "Отозвать заявку", method: "DELETE", message },
      };
    if (row.group !== "requests") return {};
    const request = path + "/requests/" + id;
    return {
      yes: { path: request + "/approve" + query, label: "Принять в клуб", message: "Игрок принят в клуб" },
      no: { path: request + "/reject" + query, label: withdraw, message },
    };
  }
  if (row.kind === "reply" && row.group === "requests") {
    const path = "/community/calls/" + id + "/action/",
      body = { key: row.key };
    return {
      yes: row.available
        ? { path: path + "accept", label: "Принять отклик", message: "Отклик принят", body }
        : undefined,
      no: { path: path + "reject", label: withdraw, message: "Отклик отклонён", body },
    };
  }
  if (row.kind === "call" && row.state === "pending" && sent) {
    return {
      no: {
        path: "/community/calls/" + id + "/action/withdraw",
        body: { key: row.key },
        label: "Отозвать отклик",
        message: "Отклик отозван",
      },
    };
  }
  if ((row.kind === "friend" || row.kind === "club" || row.kind === "game") && row.group !== "updates") {
    const path = "/community/contacts/" + id + "/",
      body = { pending_at: row.at };
    const friend = row.kind === "friend";
    return {
      yes:
        sent || row.kind === "game"
          ? undefined
          : {
              path: path + "accept",
              body,
              label: friend ? "Добавить в друзья" : "Вступить в клуб",
              message: friend ? "Теперь вы друзья" : "Вы вступили в клуб",
            },
      no: {
        path: path + "close",
        label: withdraw,
        body,
        message: friend
          ? sent
            ? "Запрос отозван"
            : "Запрос отклонён"
          : sent
            ? "Приглашение отозвано"
            : "Приглашение отклонено",
      },
    };
  }
  return {};
}

export function gameDecision(row: Notice) {
  if (row.kind === "game" && row.group === "invites")
    return {
      offer: row.game,
      path: "/community/contacts/" + encodeURIComponent(row.target) + "/accept",
      body: { pending_at: row.at },
    };
  if (row.kind === "call" && row.state === "accepted" && row.game)
    return {
      offer: row.game,
      path: "/community/calls/" + encodeURIComponent(row.target) + "/action/join",
      body: { key: row.key },
    };
  return null;
}
