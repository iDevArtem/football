import type { ReactNode } from "react";
import type { ClubRole, PositionCode, PreferredFoot } from "../../types/domain";

export type BadgeColor =
  | "green"
  | "lime"
  | "gold"
  | "red"
  | "purple"
  | "blue"
  | "gray";

export const POSITION_LABELS: Record<PositionCode, string> = {
  GK: "Вратарь",
  DEF: "Защита",
  MID: "Полузащита",
  FWD: "Нападение",
};

const POSITION_COLORS: Record<PositionCode, BadgeColor> = {
  GK: "gold",
  DEF: "blue",
  MID: "green",
  FWD: "red",
};

export const ALL_CLUB_ROLES: ClubRole[] = [
  "owner",
  "manager",
  "coach",
  "player",
];

export const CLUB_ROLE_LABELS: Record<ClubRole, string> = {
  owner: "Владелец",
  manager: "Менеджер",
  coach: "Тренер",
  player: "Игрок",
};

export const FOOT_LABELS: Record<PreferredFoot, string> = {
  right: "Правая",
  left: "Левая",
  both: "Обе",
};

type ExtendedRole = ClubRole | "super" | "coorg";

const ROLE_INFO: Record<ExtendedRole, [string, BadgeColor]> = {
  owner: ["Владелец", "gold"],
  manager: ["Менеджер", "blue"],
  coach: ["Тренер", "purple"],
  player: ["Игрок", "green"],
  super: ["Суперадмин", "red"],
  coorg: ["Соорганизатор", "blue"],
};

export const GAME_STATE_MAP: Record<
  string,
  { label: string; color: BadgeColor; index: number }
> = {
  gathering: { label: "Сбор игроков", color: "green", index: 0 },
  gathering_closed: { label: "Сбор приостановлен", color: "gray", index: 3 },
  registration_open: { label: "Запись открыта", color: "green", index: 0 },
  friends_allowed: { label: "Можно с друзьями", color: "lime", index: 1 },
  full: { label: "Состав набран", color: "gold", index: 2 },
  registration_closed: { label: "Запись закрыта", color: "gray", index: 3 },
  game_started: { label: "Матч идёт", color: "red", index: 4 },
  finished: { label: "Игра завершена", color: "blue", index: 5 },
  payment_collection: { label: "Сбор оплат", color: "blue", index: 6 },
  closed: { label: "В архиве", color: "gray", index: 7 },
  cancelled: { label: "Игра отменена", color: "red", index: 8 },
};

export interface BadgeProps {
  color?: BadgeColor;
  className?: string;
  title?: string;
  children: ReactNode;
}

export function Badge({
  color = "gray",
  className = "",
  title,
  children,
}: BadgeProps) {
  return (
    <span
      className={className ? `badge ${color} ${className}` : `badge ${color}`}
      title={title}
    >
      {children}
    </span>
  );
}

export function PositionBadge({ code }: { code?: PositionCode | null }) {
  if (!code || !POSITION_COLORS[code]) {
    return <Badge color="gray">—</Badge>;
  }
  return (
    <Badge color={POSITION_COLORS[code]} title={POSITION_LABELS[code]}>
      {code}
    </Badge>
  );
}

export function RoleBadge({ role }: { role: ExtendedRole | string }) {
  const info = ROLE_INFO[role as ExtendedRole];
  if (!info) {
    return <Badge color="gray">{role}</Badge>;
  }
  return <Badge color={info[1]}>{info[0]}</Badge>;
}

export interface GameStateBadgeProps {
  status: string;
  label?: string | null;
}

export function GameStateBadge({ status, label }: GameStateBadgeProps) {
  const state = GAME_STATE_MAP[status];
  const color = state?.color ?? "gray";
  const text = label || state?.label || status;
  const isLive = status === "game_started";

  return (
    <span className={`state ${color}${isLive ? " live" : ""}`}>
      {text}
    </span>
  );
}
