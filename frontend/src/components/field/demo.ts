import type { Call } from "../../types/community";

import { defaultFieldCity } from "./players.ts";

export interface DemoCall extends Call {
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
    })),
  };
}

export function demoCalls() {
  return [
    demoCall("yellow", "Вы", "Центр", "Играем 5 на 5 после работы. Кто с нами?", 19, 9,
      ["Дима", "Олег"], ["Артём", "Саша"]),
    demoCall("blue", "Виктор", "Ковалёвка", "Потренируем удары по воротам у набережной?", 10, 4, ["Коля"]),
    demoCall("orange", "Лёша", "Новый", "Хочу погонять мяч в парке. Можно новичкам!", 17, 5),
    demoCall("white", "Сергей", "Балашовка", "Ищем ещё двоих на мини-футбол", 20, 5, ["Макс", "Илья", "Никита"]),
  ];
}

export function replyInDemo(row: DemoCall, key?: string): DemoCall {
  if (row.mine) {
    if (!row.left || !row.replies.some(r => r.key === key && r.state === "pending")) return row;
    const replies = row.replies.map(r => r.key === key ? { ...r, state: "accepted" } : r);
    return { ...row, replies, left: row.left - 1, state: row.left === 1 ? "filled" : "open" };
  }
  const leave = row.response === "accepted";
  if (!leave && !row.left) return row;
  const left = row.left + (leave ? 1 : -1);
  const replies = leave ? row.replies.filter(r => r.key !== "me")
    : [{ name: "Вы", key: "me", state: "accepted" }, ...row.replies];
  return { ...row, replies, left, state: left ? "open" : "filled", response: leave ? undefined : "accepted" };
}
