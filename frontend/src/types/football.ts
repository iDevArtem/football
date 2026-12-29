export const ageGroups = ["<18", "18–24", "25–34", "35–44", "45+"] as const;

export const skills = {
  PAC: "Скорость",
  SHO: "Удар",
  PAS: "Пас",
  DRI: "Дриблинг",
  DEF: "Защита",
  PHY: "Физика",
};
export type Skill = keyof typeof skills;
export type Scores = Record<Skill, number>;
export const codes = Object.keys(skills) as Skill[];
export const levels = {
  beginner: "Начинающий",
  amateur: "Любитель",
  advanced: "Опытный",
  pro: "Профессионал",
};
export const sections = {
  profile: "Форматы и самооценка",
  stats: "Статистика",
  ratings: "Оценки игроков",
  achievements: "Достижения",
  history: "История матчей",
};
export type Section = keyof typeof sections;
export interface Preferences {
  level: keyof typeof levels | null;
  formats: number[];
  self_scores: Scores | null;
  age_group: string | null;
  inline_visibility: "hidden" | "name" | "profile";
  height_cm: number | null;
  weight_kg: number | null;
  visibility: Partial<Record<Section, string[]>>;
}
export interface Metrics {
  goals: number | null;
  assists: number | null;
  time_ms: number | null;
}
export interface Totals extends Metrics {
  matches: number;
  won: number;
  drawn: number;
  lost: number;
  timed_matches: number;
}
export interface Feedback {
  raters: number;
  scores: Scores | null;
}
export interface Meeting extends Partial<Totals> {
  feedback?: Feedback;
  game_id: string;
  title: string;
  start_at: string;
  revision: number;
  vote_until?: number;
  closed?: boolean;
  mvp?: boolean | null;
  games: (Partial<Metrics> & {
    match_id: number;
    team: string;
    against_team: string;
    score: number[];
    outcome: "won" | "drawn" | "lost";
  })[];
}
export const awards = {
  debut: "Первая встреча",
  win: "Первая победа",
  five: "Пять встреч",
  goal: "Первый гол",
  assist: "Первый ассист",
  mvp: "Игрок встречи",
};
export interface Football {
  settings?: Preferences;
  clubs?: { id: string; name: string }[];
  profile?: Pick<Preferences, "formats" | "level" | "self_scores">;
  stats?: Totals & { meetings: number };
  history?: Meeting[];
  ratings?: Feedback;
  achievements?: {
    code: keyof typeof awards;
    game_id?: string;
    title?: string;
    start_at?: string;
    revision?: number;
  }[];
}
export interface Voting {
  title: string;
  players: { id: string; name: string; position: number; self: boolean }[];
  session_id: string;
  deadline: number;
  server_now: number;
  closed: boolean;
  my_mvp?: string | null;
  rated?: string[];
  winners?: string[];
}
