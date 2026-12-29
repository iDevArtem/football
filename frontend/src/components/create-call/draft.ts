import type { FieldEntry, Me } from "../../types/community";
import { local } from "../../utils/localTime.ts";

export type Audience = Pick<Me, "wide" | "age_missing" | "clubs">;
export type CallPayload = Pick<
  FieldEntry,
  | "pitch"
  | "city"
  | "area"
  | "description"
  | "direction"
  | "intent"
  | "start"
  | "end"
  | "expires"
  | "payer"
  | "price"
  | "places"
> & {
  position: string | null;
  level: string | null;
  club: string | null;
};
export interface Draft {
  pitch?: NonNullable<FieldEntry["pitch"]> & { name: string; city: string };
  direction: "seek" | "offer";
  intent: string;
  position: string;
  places: string;
  description: string;
  city: string;
  area: string;
  day: string;
  time: string;
  end: string;
  expires: string;
  club: string;
  level: string;
  price: string;
  payer: "player" | "organizer";
}
export type Step = "target" | "schedule" | "terms";
export type Patch = (p: Partial<Draft>) => void;
const minute = 60000;
export const searchExamples: Readonly<Record<string, string>> = {
  play: "Хочу сыграть в футбол", team: "Ищу команду", practice: "Ищу тренировку",
};

export function newCall(city: string, area: string, now = Date.now(), demo = false): Draft {
  const start = new Date(now);
  start.setHours(demo ? 18 : 19, 0, 0, 0);
  if (demo || start.getTime() <= now) start.setDate(start.getDate() + 1);
  const [day, time] = local(+start).split("T");
  return {
    direction: "seek",
    intent: "players",
    position: "",
    places: demo ? "5" : "1",
    description: demo ? "Собираю ребят на футбол 3 на 3!" : "",
    city,
    area,
    day,
    time,
    end: local(+start + (demo ? 90 : 60) * minute),
    expires: local(+start),
    club: "",
    level: "",
    price: "0",
    payer: "player",
  };
}

export function startTime(d: Draft) {
  return new Date(d.day + "T" + d.time).getTime();
}

// Move the end and deadline with the start. Preserve the chosen offsets even across midnight.
export function reschedule(d: Draft, day: string, time: string): Partial<Draft> {
  const diff = Date.parse(day + "T" + time) - startTime(d);
  if (!Number.isFinite(diff)) {
    const next = Date.parse(day + "T" + time);
    return Number.isFinite(next)
      ? { day, time, end: local(next + 60 * minute), expires: local(next) }
      : { day, time };
  }
  return {
    day,
    time,
    end: local(Date.parse(d.end) + diff),
    expires: local(Date.parse(d.expires) + diff),
  };
}

function safeText(text: string) {
  // Same checks as safe_text in app/shared/contracts.py. The server validates again on publication.
  return !/@|https?[:/]|www\.|t\.me\/|(?:\d[\s.()+-]*){7}|\d{1,3}[.,]\d{4,}/i.test(text);
}
export function areaError(city: string, area: string) {
  if (!city.trim() || !area.trim()) return "Укажите город и район";
  if (city.trim().length > 64 || area.trim().length > 64)
    return "Город и район могут содержать до 64 символов каждый";
  if (!safeText(city) || !safeText(area)) return "Уберите контакты, ссылки и координаты";
}
function integer(value: string, min: number, max: number) {
  const n = Number(value);
  return value.trim() !== "" && Number.isInteger(n) && n >= min && n <= max;
}

export function callPayload(d: Draft): CallPayload {
  const start = startTime(d);
  return {
    ...(d.pitch && d.pitch.city.trim().toLowerCase() === d.city.trim().toLowerCase()
      ? { pitch: { venue: d.pitch.venue, space: d.pitch.space } }
      : {}),
    direction: d.direction,
    intent: d.intent,
    description: d.description.trim(),
    city: d.city.trim(),
    area: d.area.trim(),
    start,
    end: Date.parse(d.end),
    expires: Date.parse(d.expires),
    places: Number(d.places),
    position: d.position || null,
    level: d.level || null,
    price: Number(d.price),
    payer: d.payer,
    club: d.club || null,
  };
}

export function searchPayload({ direction, ...status }: CallPayload) {
  return status;
}

export function momentError(field: "end" | "expires", d: Draft, now = Date.now()) {
  const { start, end, expires } = callPayload(d);
  if (field === "end") {
    if (!Number.isFinite(end) || local(end) !== d.end || end <= start)
      return "Окончание должно быть позже начала";
    if (end > now + 90 * 86400000) return "Выберите окончание в пределах 90 дней";
  } else {
    if (!Number.isFinite(expires) || local(expires) !== d.expires || expires <= now)
      return "Укажите, до какого времени вы ищете игру";
    if (expires > end) return "Поиск должен завершиться до конца выбранного интервала";
  }
}

export function callError(step: Step, d: Draft, me: Audience, now = Date.now()): string | undefined {
  if (step === "target") {
    if (!integer(d.places, 1, 60)) return "Укажите от 1 до 60 мест";
    const text = d.description.trim();
    if (text.length < 2 || text.length > 280) return "Опишите условия в 2–280 символах";
    if (!safeText(text)) return "Уберите контакты, ссылки и координаты";
  }
  if (step === "schedule") {
    const where = areaError(d.city, d.area);
    if (where) return where;
    const start = startTime(d);
    if (!Number.isFinite(start) || local(start) !== d.day + "T" + d.time || start <= now)
      return "Выберите будущее время начала";
    return momentError("end", d, now) || momentError("expires", d, now);
  }
  if (step === "terms") {
    if (!me.wide && !d.club) return "Выберите клуб для публикации";
    if (d.club && !me.clubs.some((c) => c.id === d.club)) return "Выбранный клуб недоступен";
    if (!integer(d.price, 0, 100000)) return "Укажите целую сумму от 0 до 100 000 ₴ за игрока";
  }
}
