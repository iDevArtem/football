import type { PositionCode } from "../../types/domain";

export interface DemoPlayer {
  id: number;
  name: string;
  pos: PositionCode;
  avatarUrl: string | null;
}

export const DEMO_CLUB = {
  name: "FC Импульс",
  city: "Кропивницкий",
} as const;

export const DEMO_SKILLS: [string, string, number][] = [
  ["PAC", "Скорость", 86],
  ["SHO", "Удар", 78],
  ["PAS", "Пас", 89],
  ["DRI", "Дриблинг", 87],
  ["DEF", "Защита", 76],
  ["PHY", "Физика", 85],
];

const DEMO_PLAYER_SPECS: ReadonlyArray<[string, PositionCode]> = [
  ["Артём Коваль", "MID"],
  ["Максим Бондарь", "GK"],
  ["Сергей Литвин", "FWD"],
  ["Даниэль Коста", "DEF"],
  ["Илья Мельник", "MID"],
  ["Денис Олейник", "DEF"],
  ["Роман Кравец", "GK"],
  ["Ярослав Шевчук", "FWD"],
  ["Никита Бойко", "MID"],
  ["Антон Громов", "DEF"],
  ["Иван Руденко", "FWD"],
  ["Виктор Ткач", "MID"],
  ["Влад Орлов", "MID"],
  ["Алексей Макар", "GK"],
  ["Марк Ким", "FWD"],
];

export const DEMO_PLAYERS: DemoPlayer[] = DEMO_PLAYER_SPECS.map(
  ([name, pos], index) => ({
    id: index,
    name,
    pos,
    avatarUrl: index < 9 ? `/assets/face${index}.webp` : null,
  })
);

export const DEMO_SEASON_STATS: ReadonlyArray<{ label: string; value: string }> =
  [
    { label: "Матчи", value: "28" },
    { label: "Голы", value: "9" },
    { label: "Пасы", value: "14" },
    { label: "MVP", value: "3" },
    { label: "Явка", value: "92%" },
  ];

export interface DemoLeagueRow {
  team: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  goals: string;
  points: number;
}

export const DEMO_LEAGUE_STANDINGS: ReadonlyArray<DemoLeagueRow> = [
  {
    team: "А",
    played: 3,
    won: 2,
    drawn: 1,
    lost: 0,
    goals: "8–4",
    points: 7,
  },
  {
    team: "Б",
    played: 3,
    won: 1,
    drawn: 1,
    lost: 1,
    goals: "5–6",
    points: 4,
  },
  {
    team: "В",
    played: 2,
    won: 0,
    drawn: 0,
    lost: 2,
    goals: "2–5",
    points: 0,
  },
];

export interface DemoLeagueEvent {
  minute: number;
  scorerIndex: number;
  assistIndex: number;
  score: string;
}

export const DEMO_LEAGUE_EVENTS: ReadonlyArray<DemoLeagueEvent> = [
  { minute: 3, scorerIndex: 2, assistIndex: 4, score: "1 : 0" },
  { minute: 11, scorerIndex: 5, assistIndex: 3, score: "1 : 1" },
  { minute: 15, scorerIndex: 4, assistIndex: 0, score: "2 : 1" },
  { minute: 24, scorerIndex: 7, assistIndex: 5, score: "2 : 2" },
  { minute: 28, scorerIndex: 2, assistIndex: 0, score: "3 : 2" },
];

export interface DemoEconomyOffer {
  id: string;
  name: string;
  service: string;
  price: string;
  avatarUrl: string | null;
  terms: string;
}

export const DEMO_ECONOMY_OFFERS: ReadonlyArray<DemoEconomyOffer> = [
  {
    id: "offer-coach-gk",
    name: "Максим Бондарь",
    service: "Тренировка вратарей",
    price: "450 ₴ / час",
    avatarUrl: "/assets/face1.webp",
    terms:
      "По договорённости в Кропивницком, по будням после 18:00. Бронирование и оплата пока недоступны.",
  },
  {
    id: "offer-rent-gk",
    name: "Иван Руденко",
    service: "Вратарь на матч",
    price: "300 ₴ / игра",
    avatarUrl: null,
    terms:
      "По договорённости в Кропивницком, по будням после 18:00. Бронирование и оплата пока недоступны.",
  },
];

export const DEMO_ECONOMY_TRANSACTIONS: ReadonlyArray<{
  id: string;
  title: string;
  amount: string;
  positive: boolean;
}> = [
  {
    id: "tx-contrib",
    title: "Взносы игроков",
    amount: "+3 300 ₴",
    positive: true,
  },
  {
    id: "tx-rent",
    title: "Аренда поля",
    amount: "−900 ₴",
    positive: false,
  },
];
