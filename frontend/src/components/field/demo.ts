import type { CallPayload } from "../create-call/draft";
import type { FieldEntry } from "../../types/community";

import { defaultFieldCity } from "./players.ts";

export interface DemoCall extends FieldEntry {
  linked: boolean;
  match?: { title: string; field: string };
}

export function demoCall(id: string, name: string, area: string, description: string, hour: number,
  places: number, members: string[] = [], waiting: string[] = []): DemoCall {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  const start = day.setHours(hour, 0, 0, 0);
  return {
    id, name, mine: name === "Вы", city: defaultFieldCity, area, description, start,
    end: start + 90 * 60000, expires: start, places, left: places - members.length,
    direction: "seek", intent: "players", level: "", position: "", price: 0, payer: "player",
    state: "open", linked: false,
    replies: [...members, ...waiting].map((name, i) => ({
      name, key: String(i), state: i < members.length ? "accepted" : "pending",
      keeper: (id === "blue" && name === "Коля") || (id === "white" && name === "Илья"),
    })),
  };
}

export function publishDemoCall(body: CallPayload, count: number): DemoCall {
  const waiting = count === 4 ? ["Вадим", "Паша"] : ["Ваня", "Антон"];
  const row = demoCall("new" + count, "Вы", body.area, body.description, 18, body.places, [], waiting);
  return {
    ...row, ...body, club: undefined, level: body.level || "", position: body.position || "",
  };
}

export function demoCalls() {
  return [
    demoCall("yellow", "Вы", "Центр", "Сыграем 5×5? После работы в центре.", 19, 9,
      ["Дима", "Олег"], ["Артём", "Саша"]),
    demoCall("blue", "Виктор", "Ковалёвка", "Бьём пенальти? Встречаемся у набережной.", 10, 4, ["Коля"]),
    demoCall("orange", "Лёша", "Новый", "Кто на игру? Собираемся в парке. Можно новичкам!", 17, 5),
    demoCall("white", "Сергей", "Балашовка", "Нужны двое! Играем в мини-футбол.", 20, 5, ["Макс", "Илья", "Никита"]),
  ];
}

export function replyInDemo(row: DemoCall, key?: string, reject = false): DemoCall {
  if (row.mine) {
    if ((!row.left && !reject) || !row.replies.some(r => r.key === key && r.state === "pending")) return row;
    const replies = row.replies.map(r => r.key === key ? { ...r, state: reject ? "rejected" : "accepted" } : r);
    if (reject) return { ...row, replies };
    return { ...row, replies, left: row.left - 1, state: row.left === 1 ? "filled" : "open" };
  }
  const leave = row.response === "accepted";
  if (!leave && !row.left) return row;
  const left = row.left + (leave ? 1 : -1);
  const replies = leave ? row.replies.filter(r => r.key !== "me")
    : [{ name: "Вы", key: "me", state: "accepted" }, ...row.replies];
  return { ...row, replies, left, state: left ? "open" : "filled", response: leave ? undefined : "accepted" };
}
