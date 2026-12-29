import type { GameSummary } from "../../types/domain";
import type { Category, Rental } from "../../types/training";
import { isTraining } from "../../utils/createGame.ts";
import { parseUtcDate } from "../../utils/dates.ts";
import { coachCategories } from "../training/catalog.ts";
import { beforeStartStatuses, gathering } from "../game/lobby.ts";
import { myEntry } from "./field.ts";
import { getMatchVenue } from "./homeUtils.ts";

type Slot = { id: string; title: string; start: number; end: number };
type Status = "requested" | "held" | "confirmed";
type Booking = Slot & { kind: "booking"; state: Status; venue: string; game?: string; cancel_requested: boolean };
export type Appointment = Booking | Slot & (
  | { kind: "lesson"; state: "open" | "running"; entry: "main" | "reserve" }
  | { kind: "order"; state: Status | "disputed"; category: Category; rental?: Rental }
);
type LinkInfo = { label: string; to: string };
type AgendaEvent = Slot & LinkInfo & { detail: string; bookings: LinkInfo[] };
const states = { requested: "Заявка", held: "Ожидает подтверждения", confirmed: "Подтверждено", disputed: "Спор" };

export function agenda(games: GameSummary[], dates: Appointment[], uid: string, now: number) {
  const events = new Map<string, AgendaEvent>();
  const rentals = new Map<string, AgendaEvent>();
  for (const game of games) {
    const entry = myEntry(game, uid);
    if (!entry && game.created_by !== uid && !game.co_organizers?.includes(uid)) continue;
    const start = parseUtcDate(game.start_at)?.getTime();
    if (start == null) continue;
    const end = start + game.duration_minutes * 60000;
    const running = game.status === "game_started";
    if (!running && (end <= now || !beforeStartStatuses.includes(game.status))) continue;
    const role = !entry ? "Организую" : entry.status === "reserve" ? "Резерв" : "В составе";
    events.set("game:" + game.id, {
      id: game.id, start, end, title: game.title, bookings: [],
      label: isTraining(game.kind) ? "Тренировка" : "Игра",
      detail: (gathering(game) ? "Сбор игроков · " : "") + (running ? "Идёт" : role) + " · " + getMatchVenue(game),
      to: "/cabinet/games/" + encodeURIComponent(game.id),
    });
  }
  for (const row of dates) {
    if (row.kind === "booking" || row.end <= now) continue;
    const lesson = row.kind === "lesson";
    const event: AgendaEvent = {
      ...row, bookings: [], to: "/training?tab=mine&player=1&" + row.kind + "=" + encodeURIComponent(row.id),
      label: lesson ? "Занятие" : coachCategories.includes(row.category) ? "Занятие с тренером" : "Услуга",
      detail: lesson ? row.state === "running" ? "Идёт" : row.entry === "reserve" ? "Резерв" : "В группе"
        : row.state === "held" ? "Подтвердите заказ" : states[row.state],
    };
    events.set(row.kind + ":" + row.id, event);
    if (!lesson && row.rental) rentals.set(row.rental.venue + ":" + row.rental.booking, event);
  }
  for (const row of dates) {
    if (row.kind !== "booking" || row.end <= now) continue;
    const key = row.venue + ":" + row.id;
    const parent = row.game ? events.get("game:" + row.game) : rentals.get(key);
    const to = "/venues/" + encodeURIComponent(row.venue) + "?tab=bookings&player=1&booking=" + encodeURIComponent(row.id);
    const detail = row.cancel_requested ? "Запрошена отмена" : row.state === "held" ? "Ожидает предоплаты" : states[row.state];
    if (parent && row.start === parent.start && row.end === parent.end) {
      parent.bookings.push({ label: row.title + " · " + detail, to });
    } else {
      events.set("booking:" + key, { ...row, label: "Бронь поля", detail, to, bookings: [] });
    }
  }
  return [...events.values()].sort((a, b) => a.start - b.start || a.end - b.end);
}
