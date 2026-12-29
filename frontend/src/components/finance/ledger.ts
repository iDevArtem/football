import type { Amounts, Book, Collection, Dashboard, Fee, Line, Operation } from "../../types/finance";

export const tabs = { personal: "Мои", games: "Сбор оплаты", work: "Услуги", clubs: "Кассы" };
export type Tab = keyof typeof tabs;
export const filters = { all: "Все", debt: "Долги", refund_due: "Возвраты", settled: "Закрыто" };
export type Filter = keyof typeof filters;
export const titles = {
  personal: "Мои платежи",
  games: "Сборы за игры",
  work: "Площадки и услуги",
  clubs: "Мои взносы",
};
export const categories = {
  booking: "Аренда",
  lesson: "Тренировка",
  order: "Услуга",
  archive: "Архивный платёж",
  fee: "Взнос",
  game: "Игра",
};
export const states: Record<string, string> = {
  held: "Резерв",
  cancelled: "Отменено",
  confirmed: "Подтверждено",
  performed: "На проверке",
  completed: "Завершено",
  finished: "Завершено",
  disputed: "Спор · расчёт приостановлен",
  open: "Идёт набор",
  expired: "Срок истёк",
  archived: "Архив",
  running: "Идёт занятие",
};
export type Club = Dashboard["clubs"][number];
type Item = { key: string; title: string; at: number; bill: Amounts; caption: string } & (
  | { type: "game"; game: Collection; rows: Line[]; incomplete: boolean }
  | { type: "fee"; club: Club; fee: Fee }
  | { type: "service"; op: Operation }
);
export type Activity = Item;
export function financeTab(params: URLSearchParams, data: Dashboard): Tab {
  if (params.get("club")) return "clubs";
  const tab = params.get("tab");
  if (tab === "personal" || tab === "games" || tab === "work" || tab === "clubs") return tab;
  return data.games.some((g) => g.id === params.get("game") && g.manager) ? "games" : "personal";
}
export function feeSummary(f: Fee): Amounts {
  const amount = f.cancelled ? 0 : f.amount;
  return {
    amount,
    net: f.net,
    returned: 0,
    debt: Math.max(0, amount - f.net),
    refund_due: Math.max(0, f.net - amount),
  };
}
export function totals(rows: Amounts[]): Amounts {
  const result = { amount: 0, net: 0, debt: 0, refund_due: 0, returned: 0 };
  for (const x of rows) {
    result.amount += x.amount;
    result.net += x.net;
    result.debt += x.debt;
    result.refund_due += x.refund_due;
    result.returned += x.returned;
  }
  return result;
}
export function activity(data: Dashboard, tab: Tab, clubId?: string | null): Item[] {
  const items: Item[] = [];
  const personal = tab === "personal";
  if (personal || tab === "games") {
    for (const game of data.games) {
      const rows = personal ? game.lines.filter((x) => x.mine) : game.lines;
      if (personal ? !rows.length : !game.manager) continue;
      items.push({
        type: "game",
        key: "game:" + game.id,
        game,
        rows,
        incomplete: !personal && !!game.missing,
        bill: totals(rows),
        title: game.title,
        at: game.at,
        caption: game.provisional ? "Предоплата" : game.state === "cancelled" ? "Матч отменён" : personal
          ? rows.length > 1
            ? "Записей · " + rows.length
            : "Игра"
          : game.state === "closed"
            ? "Сбор закрыт"
            : "Идёт сбор",
      });
    }
  }
  if (personal || tab === "work") {
    for (const op of data.operations) {
      if (personal ? !op.mine : !op.manager) continue;
      items.push({
        type: "service",
        op,
        key: [op.kind, op.id, op.entry].join(":"),
        title: op.title,
        at: op.at,
        bill: op,
        caption: !personal && op.entry ? categories[op.kind] + " · № " + op.entry : categories[op.kind],
      });
    }
  }
  if (personal || tab === "clubs") {
    for (const club of data.clubs) {
      if (clubId && club.id !== clubId) continue;
      for (const fee of club.fees) {
        items.push({
          type: "fee",
          club,
          fee,
          key: "fee:" + club.id + ":" + fee.id,
          title: fee.note,
          at: fee.at,
          bill: feeSummary(fee),
          caption: "Взнос · " + club.name,
        });
      }
    }
  }
  return items.sort((a, b) => b.at - a.at);
}
export function isFrozen(item: Item) {
  return item.type === "service" && item.op.state === "disputed";
}
export function matches(item: Item, filter: Filter, text = "") {
  const q = text.trim().toLowerCase();
  if (
    q &&
    ![item.title, item.caption, ...(item.type === "game" ? item.rows.map((x) => x.name) : [])].some((t) =>
      t.toLowerCase().includes(q),
    )
  )
    return false;
  if (filter === "all") return true;
  if (isFrozen(item)) return false;
  if (filter === "settled")
    return !(item.type === "game" && item.game.provisional) && !item.bill.debt && !item.bill.refund_due && !(item.type === "game" && item.incomplete);
  return item.bill[filter] > 0;
}
export function payable(game: Collection, line: Line) {
  return game.state === "payment_collection" && line.mine && line.included && line.debt > 0;
}
export function clubTools(book: Book) {
  const rights = book.rights;
  return {
    full: rights.includes("read"),
    create: rights.includes("create"),
    reconcile: rights.includes("reconcile"),
    access: book.owner,
  };
}
export function serviceRoute(op: Operation, work?: boolean) {
  const mode = work === undefined ? "" : work ? "&work=1" : "&player=1";
  if (op.venue) return "/venues/" + encodeURIComponent(op.venue) + "?tab=bookings" + mode
    + (mode ? "&booking=" + encodeURIComponent(op.id) : "");
  const p = new URLSearchParams({ tab: "mine" });
  if (op.kind === "archive") return null;
  if (op.kind === "order" || op.kind === "lesson") p.set(op.kind, op.id);
  return "/training?" + p + mode;
}
