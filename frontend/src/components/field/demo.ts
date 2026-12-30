import type { CallPayload } from "../create-call/draft";
import type { FieldEntry } from "../../types/community";

import { defaultFieldCity } from "./players.ts";

export type DemoCall = FieldEntry;

export function demoCall(id: string, name: string, area: string, description: string, hour: number,
  places: number, members: string[] = [], waiting: string[] = []): DemoCall {
  const day = new Date();
  day.setDate(day.getDate() + 1);
  const start = day.setHours(hour, 0, 0, 0);
  return {
    id, name, mine: name === "Вы", city: defaultFieldCity, area, description, start,
    end: start + 90 * 60000, expires: start, places, left: places - members.length,
    direction: "seek", intent: "players", level: "", position: "", price: 0, payer: "player",
    state: "open", game_title: description, recruiting: id === "white",
    replies: [...members, ...waiting].map((name, i) => ({
      name, key: String(i), state: i < members.length ? "accepted" : "pending",
      keeper: (id === "blue" && name === "Коля") || (id === "white" && name === "Илья"),
    })),
  };
}

export function demoSearch(body: CallPayload): DemoCall {
  return {
    ...body, id: "my-search", mine: true, searching: true, name: "Вы", state: "open",
    left: body.places, club: undefined, level: body.level || "", position: body.position || "",
    replies: [
      { name: "Виктор", key: "blue", state: "pending", title: "Пенальти у набережной", game: "blue" },
      { name: "Сергей", key: "white", state: "pending", title: "Мини-футбол", game: "white" },
    ],
  };
}

export function demoCalls() {
  return [
    demoCall("yellow", "Вы", "Центр", "Сыграем 5×5? После работы в центре.", 19, 9,
      ["Дима", "Олег"], ["Артём", "Саша"]),
    demoCall("blue", "Виктор", "Ковалёвка", "Бьём пенальти? Встречаемся у набережной.", 10, 4, ["Коля"]),
    { ...demoCall("orange", "Лёша", "Новый", "Могу сыграть в защите после работы", 17, 1),
      searching: true, intent: "play", game_title: undefined, position: "DEF" },
    demoCall("white", "Сергей", "Балашовка", "Нужны двое! Играем в мини-футбол.", 20, 5, ["Макс", "Илья", "Никита"]),
  ];
}

export function replyInDemo(row: DemoCall, key?: string, reject = false): DemoCall {
  if (row.searching) {
    if (!row.mine) return { ...row, response: row.response === "pending" ? "withdrawn" : "pending" };
    if (!reject) return row;
    return { ...row, replies: row.replies.map(r => r.key === key ? { ...r, state: "rejected" } : r) };
  }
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
