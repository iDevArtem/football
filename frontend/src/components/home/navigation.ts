import { accountSection } from "../account/settings.ts";
import { communityTab } from "../community/feed.ts";
import { sectionOf } from "../training/catalog.ts";

export const destinations = {
  field: ["/", "Поле"],
  map: ["/venues?map=1", "Карта"],
  calls: ["/cabinet/community", "Список"],
  games: ["/games", "Поле списком"],
  training: ["/games?kind=training", "Тренировки"],
  live: ["/cabinet/live", "LIVE"],
  players: ["/cabinet/community?tab=players", "Игроки"],
  clubs: ["/clubs", "Клубы"],
  venues: ["/venues", "Площадки"],
  coaches: ["/training?tab=services&category=coaches", "Тренеры"],
  services: ["/training?tab=services", "Специалисты"],
  profile: ["/cabinet/profile", "Профиль"],
  inbox: ["/cabinet/notifications", "Уведомления"],
  schedule: ["/cabinet/schedule", "Моё расписание"],
  myGames: ["/cabinet/games", "Мои игры"],
  history: ["/cabinet/games/history", "История игр"],
  myClubs: ["/cabinet/clubs", "Мои клубы"],
  rating: ["/cabinet/profile?tab=rating", "Статистика"],
  awards: ["/cabinet/profile?tab=awards", "Награды"],
  finance: ["/cabinet/finance", "Финансы"],
  account: ["/cabinet/profile?tab=account", "Настройки аккаунта"],
  contacts: ["/cabinet/community?tab=contacts", "Друзья и подписки"],
  safety: ["/cabinet/community?tab=safety", "Блокировки и жалобы"],
  login: ["/login", "Войти"],
  register: ["/register", "Регистрация"],
} as const;

export const workDestinations = {
  desk: ["/cabinet/profile?tab=work", "Рабочие разделы"],
  orders: ["/training?tab=mine&work=1", "Занятия и заказы клиентов"],
  venues: ["/venues?list=manage&city=", "Управление объектами"],
  finance: ["/cabinet/finance?tab=work", "Расчёты с клиентами"],
  inbox: ["/cabinet/notifications?work=1", "Заявки клиентов"],
} as const;

export type Destination = keyof typeof destinations;

export function personalGamesPath(params?: URLSearchParams) {
  const filters = new URLSearchParams();
  for (const key of ["role", "match", "q", "city", "day", "free", "kind"]) {
    const value = params?.get(key);
    if (value) filters.set(key, value);
  }
  return destinations.myGames[0] + (filters.size ? "?" + filters : "");
}

export const primary = ["field", "calls", "map", "profile"] as const;
const local: Destination[] = ["field", "games", "training", "map", "calls", "players", "clubs", "venues", "coaches", "services"];

export function destinationPath(id: Destination, city?: string, demo = false) {
  const [path] = destinations[id];
  if (demo) {
    if (id === "field") return "/?mode=demo";
    if (id === "map") return "/?mode=demo&map=1";
    if (id === "calls") return "/?mode=demo&list=1";
    return path;
  }
  return city && local.includes(id)
    ? path + (path.includes("?") ? "&" : "?") + "city=" + encodeURIComponent(city)
    : path;
}

export function listPath(signedIn: boolean, city?: string, demo = false) {
  if (signedIn || demo) return destinationPath("calls", city, demo);
  return destinationPath("games", city) + (city ? "&" : "?") + "kind=all";
}

export function playersPath(city?: string) {
  return destinationPath("players", city);
}

export function destinationState(id: Destination, city: string, demo: boolean) {
  if (id === "map") return { mapSteps: 1 };
  if (!demo && !local.includes(id) && city) return { sceneCity: city };
  return null;
}

// Only the route and the tabs that own distinct screens participate. Filters,
// selected cards, map layers, invitation tokens, etc. stay on the current scene.
export function scenePath(pathname: string, search: string) {
  const path = pathname.replace(/\/$/, "") || "/";
  const params = new URLSearchParams(search);
  const tab = params.get("tab");
  if (path === "/" && params.get("mode") === "demo")
    return destinationPath(params.get("map") === "1" ? "map" : "field", undefined, true);
  if (path === "/games" && params.get("kind") === "training") return destinationPath("training");
  if (path === "/venues" && params.get("map") === "1") return destinationPath("map");
  if (path === "/venues" && params.get("list") === "manage") return workDestinations.venues[0];
  if (path === "/cabinet/finance" && tab === "work" && !params.get("club")) return workDestinations.finance[0];
  if (path === "/cabinet/notifications" && params.get("work") === "1") return workDestinations.inbox[0];
  if (path === "/cabinet/community") {
    const section = communityTab(params);
    return section === "calls" ? path : path + "?tab=" + section;
  }
  if (path === "/training") {
    const section = sectionOf(params);
    if (tab === "studio" || tab === "admin" || (section === "mine" && params.get("work") === "1"))
      return workDestinations.orders[0];
    return section === "mine" ? "/training?tab=mine" : destinationPath(section);
  }
  if (path === "/cabinet/profile") {
    if (tab === "coach" || tab === "work") return workDestinations.desk[0];
    if (accountSection(tab)) return destinationPath("account");
    if (tab === "rating" || tab === "awards") return destinationPath(tab);
  }
  return path;
}

// Switching tabs inside a board should not move the entire board.
export function transitionScene(scene: string) {
  if (scene === destinationPath("training")) return "/games";
  if (scene === "/cabinet/games" || scene === "/cabinet/games/history" || scene === "/cabinet/live") return "/games";
  if (scene === "/cabinet/community?tab=mine") return destinationPath("calls");
  if (scene === destinationPath("contacts") || scene === "/cabinet/community?tab=settings")
    return destinationPath("players");
  if (scene === destinationPath("rating") || scene === destinationPath("awards"))
    return destinationPath("profile");
  return scene;
}

export function sceneTitle(scene: string) {
  if (scene === "/?mode=demo") return "Поле · Демо";
  if (scene === "/?mode=demo&map=1") return "Карта · Демо";
  if (scene === "/cabinet/community?tab=new") return "Ищу игру";
  if (scene === "/cabinet/community?tab=mine") return "Мои игры и поиск";
  if (scene === "/cabinet/community?tab=settings") return "Карточка игрока";
  if (scene === "/training?tab=mine") return "Мои записи и заказы";
  return [...Object.values(destinations), ...Object.values(workDestinations)].find(([path]) => path === scene)?.[1];
}
