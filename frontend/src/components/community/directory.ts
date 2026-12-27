import type { Contact, Me, Person } from "../../types/community";
import { playerFilters, searchQuery, type Tab } from "./feed.ts";

export const sections = {
  players: "Поиск",
  friends: "Друзья",
  following: "Подписки",
  requests: "Заявки",
};
export type Section = keyof typeof sections;
export const directoryFields = ["q", ...playerFilters];

export function playerQuery(params: URLSearchParams, now: number) {
  return searchQuery(params, now, directoryFields);
}

export function contactLists(items: Contact[], now: number) {
  const requests = items.filter((c) => c.state === "pending" && Date.parse(c.expires) > now);
  const incoming = requests.filter((c) => c.incoming);
  const follows = items.filter((c) => c.state === "active" && c.kind === "follow");
  return {
    incoming: incoming.length,
    requests: [...incoming, ...requests.filter((c) => !c.incoming)],
    friends: items.filter((c) => c.state === "active" && c.kind === "friend"),
    following: [...follows.filter((c) => !c.incoming), ...follows.filter((c) => c.incoming)],
  };
}

export function directorySection(
  tab: Tab,
  view: string | null,
  lists: ReturnType<typeof contactLists>,
): Section {
  if (tab !== "contacts") return "players";
  if (view === "friends" || view === "following" || view === "requests") return view;
  if (lists.requests.length) return "requests";
  return lists.friends.length || !lists.following.length ? "friends" : "following";
}

export function connectionLabel(item: Contact) {
  if (item.kind === "follow") return item.incoming ? "Подписчик" : "Вы подписаны";
  if (item.kind === "friend") return item.state === "active" ? "В друзьях" : "Запрос в друзья";
  if (item.kind === "club") return "В клуб «" + item.club_name + "»";
  return item.game?.title || "Приглашение на игру";
}

export function closeLabel(item: Contact) {
  if (item.state === "pending") return item.incoming ? "Отклонить" : "Отозвать";
  if (item.kind === "friend") return "Убрать из друзей";
  return item.incoming ? "Удалить подписчика" : "Отписаться";
}

// A contact can exist without a visible directory entry. Only use grants from the current card.
export function playerActions(me: Me, p: Person, contacts: Contact[]) {
  const own = contacts.filter((c) => c.user === p.id);
  const sent = own.filter((c) => !c.incoming && c.state === "pending");
  const friend = own.find((c) => c.kind === "friend");
  const follow = own.find((c) => c.kind === "follow" && !c.incoming && c.state === "active");
  const enabled = !!me.card && !me.limited;
  const social = enabled && me.card.scope !== "hidden" && p.social;
  const invite = enabled && p.can_invite;
  const games = invite
    ? me.games.filter((g) => p.invite_games?.includes(g.id) && !sent.some((c) => c.game?.id === g.id))
    : [];
  const clubs = invite
    ? me.clubs.filter(
        (c) => c.manage && p.invite_clubs?.includes(c.id) && !sent.some((r) => r.club_id === c.id),
      )
    : [];
  return {
    friend,
    follow,
    canFriend: social && p.can_invite && !friend,
    canFollow: social && !follow,
    games,
    clubs,
    sent,
  };
}
