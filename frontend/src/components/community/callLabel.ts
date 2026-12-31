import { isTraining, paymentWhen } from "../../utils/createGame.ts";
import type { FieldEntry } from "../../types/community";

export const goals = {
  players: ["Игроков", "Игроков"],
  keeper: ["Вратаря", "Вратаря"],
  play: ["Возможность сыграть", "Сыграть в футбол"],
  team: ["Команду", "Команду"],
  organize: ["Партнёров для организации", "Организовать игру"],
  practice: ["Совместную тренировку", "Совместную тренировку"],
  help: ["Помощь на поле", "Помощь на поле"],
};

export function headline(d: { direction: string; intent: string; places: string | number }) {
  if (!Object.prototype.hasOwnProperty.call(goals, d.intent)) return "Игра";
  if (d.direction === "offer") {
    if (d.intent === "play") return "Давайте сыграем!";
    if (d.intent === "organize") return "Организую игру";
    if (d.intent === "practice") return "Тренируемся вместе!";
    return "Предлагаю " + goals[d.intent][1].toLowerCase();
  }
  if (d.intent === "players" && Number(d.places) === 1) return "Ищем игрока";
  if (d.intent === "play") return "Хочу сыграть!";
  if (d.intent === "organize") return "Собираем игру";
  if (d.intent === "practice") return "Ищу тренировку";
  return "Ищем " + goals[d.intent][0].toLowerCase();
}

export function callDescription(row: { description: string }, title: string) {
  const text = row.description.trim();
  return text === title || (/[!?]$/.test(title) && text.startsWith(title))
    ? text.slice(title.length).trim()
    : text;
}

export function callCost(row: FieldEntry) {
  if (row.price_pending) return "Цену уточним";
  if (row.direct && row.rate && row.target_players)
    return "≈ " + row.price + " ₴ с игрока · " + paymentWhen(row.kind, row.payment_timing);
  if (row.direct && row.rate) return row.rate + " ₴/ч на всех";
  if (!row.price) return "Бесплатно";
  if (row.searching && row.payer === "player") return "До " + row.price + " ₴ с игрока";
  return row.price + " ₴ " + (row.payer === "organizer" ? "от организатора" : "с игрока");
}

export function playingLabel(row: FieldEntry) {
  if (row.game_status !== "game_started") return;
  if (isTraining(row.kind)) return "Идёт тренировка";
  if (!row.live_active) return "Идёт игра";
  if (!row.playing || !row.live_score) return "LIVE";
  return "LIVE · " + row.live_score.join(":") + (row.live_minute ? " · " + row.live_minute + "′" : "");
}

export function availability(row: FieldEntry) {
  if (row.searching) return row.places === 1 ? "Ищу игру" : "Нужно мест · " + row.places;
  const playing = playingLabel(row);
  if (playing) return playing;
  if (["gathering_closed", "registration_closed"].includes(row.game_status)) return "Запись закрыта";
  if (row.direct && (!row.left || row.game_status === "full")) return "Состав набран · Резерв";
  if (row.direct && row.target_players) {
    const count = row.places - row.left;
    const need = row.target_players - count;
    return (need > 0 ? "Нужно ещё " + need : "Состав набран") + (row.left ? " · Уже " + count : " · Резерв");
  }
  if (!row.left) return "Набор закрыт";
  if (row.flexible_capacity) return "Открытый набор";
  return "Свободно " + row.left + " из " + row.places;
}
