import { awards, type Football, type Meeting } from "../../types/football.ts";
export const tabs = { player: "Профиль", rating: "Статистика", skills: "Рейтинг", awards: "Награды" };
export type ProfileTab = keyof typeof tabs;
export type Award = keyof typeof awards;
export const milestones: Record<Award, string> = {
  debut: "Сыграть первую встречу",
  win: "Победить в мини-матче",
  five: "Сыграть пять встреч",
  goal: "Забить первый гол",
  assist: "Сделать голевую передачу",
  mvp: "Стать MVP встречи",
};
export const medalCodes = Object.keys(milestones) as Award[];

// Each section can be shared with a different set of clubs. Never infer one from another.
export function availableTabs(data: Football | undefined, own: boolean) {
  const visible: ProfileTab[] = ["player"];
  if (data?.stats || data?.history) visible.push("rating");
  if (data?.ratings || (own ? data?.settings : data?.profile)?.self_scores) visible.push("skills");
  if (data?.achievements) visible.push("awards");
  return visible;
}
export function currentTab(value: string | null, options: ProfileTab[]): ProfileTab {
  return options.find((k) => k === value) ?? "player";
}
export function medalList(data: Football, own: boolean) {
  if (!data.achievements) return [];
  return medalCodes.flatMap((code) => {
    const source = data.achievements.find((a) => a.code === code);
    if (!source && !own) return [];
    return [{ code, earned: !!source, source: own ? source : undefined }];
  });
}
export function recentResults(history: Meeting[]) {
  return history
    .flatMap((row) =>
      row.games
        .slice()
        .reverse()
        .map((game) => ({ row, game })),
    )
    .slice(0, 5);
}
export function activeVotes(history: Meeting[], now: number) {
  return history.filter((row) => row.closed === false && row.vote_until > now);
}
export function fieldTime(ms?: number | null) {
  if (ms == null) return "—";
  if (ms > 0 && ms < 1000) return "<1 с";
  const sec = Math.floor(ms / 1000);
  return sec < 60 ? sec + " с" : Math.floor(sec / 60) + " мин" + (sec % 60 ? " " + (sec % 60) + " с" : "");
}
