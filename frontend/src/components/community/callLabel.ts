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
  if (!Object.prototype.hasOwnProperty.call(goals, d.intent)) return "Клич";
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
