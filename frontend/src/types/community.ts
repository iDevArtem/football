export interface Slot {
  start: number;
  end: number;
}
export interface Card {
  alias: string;
  city: string;
  area: string;
  scope: "hidden" | "clubs" | "city";
  position: string | null;
  level: string | null;
  invites: boolean;
  alerts: boolean;
  call_alerts: boolean;
  photo: boolean;
  available: Slot[];
  exceptions: Slot[];
}
export interface Person extends Pick<Card, "alias" | "city" | "area" | "level" | "position"> {
  id: string;
  avatar?: string;
  can_invite: boolean;
  invite_games: string[];
  invite_clubs: string[];
  social: boolean;
}
export interface Offer {
  id: string;
  title: string;
  start: number;
  duration: number;
  capacity: number;
  price: number;
  rate: number;
  area: string;
  version: string;
  reserve: boolean;
  club?: string;
  public?: boolean;
}
export interface Me {
  card: Card | null;
  wide: boolean;
  age_missing?: boolean;
  limited: boolean;
  city: string;
  blocked: string[];
  clubs: { id: string; name: string; manage: boolean }[];
  games: Offer[];
}
export interface Call extends Slot {
  searching?: boolean;
  direct?: boolean;
  kind?: import("./domain").GameKind;
  author_playing?: boolean;
  playing?: boolean;
  rate?: number;
  flexible_capacity?: boolean;
  target_players?: number;
  payment_timing?: "before" | "after";
  pitch?: { venue: string; space: string };
  id: string;
  name: string;
  mine: boolean;
  state: string;
  club?: string;
  response?: string;
  linked: boolean;
  training?: string;
  club_id?: string;
  city: string;
  area: string;
  description: string;
  expires: number;
  level: string;
  position: string;
  places: number;
  left: number;
  intent: string;
  direction: string;
  price: number;
  payer: string;
  game_id?: string;
  offer?: Offer;
  join_blocker?: "age" | "club" | "invites" | "unavailable";
  public_game?: string;
  keeper?: boolean;
  my_keeper?: boolean;
  replies?: { game?: string; title?: string; key: string; name: string; state: string; keeper?: boolean }[];
}
export interface Contact {
  id: string;
  name: string;
  user: string;
  state: string;
  kind: string;
  incoming: boolean;
  club_name?: string;
  club_id?: string;
  game?: Offer;
  expires: string;
}
export interface Report {
  id: string;
  at: string;
  state: string;
  admin: boolean;
  mine: boolean;
  decision?: string;
  until?: string;
  reason?: string;
  snapshot?: Record<string, string | number>;
  assigned?: boolean;
  can_take?: boolean;
  appeal?: string;
  can_appeal: boolean;
  call?: boolean;
  message?: boolean;
}
export interface Squad {
  id: string;
  title: string;
  home: string;
  players: string[];
  coaches: string[];
  version: number;
  since: Record<string, string>;
}
export interface Calendar {
  manage: boolean;
  people: { id: string; name: string; coach: boolean }[];
  teams: Squad[];
  games: {
    id: string;
    title: string;
    team?: string;
    start: number;
    status: string;
    matches: number;
    goals: number;
  }[];
  seasons: (Slot & { title: string })[];
  series: { id: string; title: string; next: string; remaining: number }[];
}
