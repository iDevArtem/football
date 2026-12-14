// frontend/src/utils/clubRoles.ts
import type { ClubRole } from "../types/domain";

export const ALL_CLUB_ROLES: ClubRole[] = ["owner", "manager", "coach", "player"];

export const CLUB_ROLE_LABELS: Record<ClubRole, string> = {
  owner: "Владелец",
  manager: "Менеджер",
  coach: "Тренер",
  player: "Игрок",
};

export const CLUB_ROLE_BADGE_CLASSES: Record<ClubRole, string> = {
  owner: "bg-amber-500/15 text-amber-300 border border-amber-500/30",
  manager: "bg-sky-500/15 text-sky-300 border border-sky-500/30",
  coach: "bg-purple-500/15 text-purple-300 border border-purple-500/30",
  player: "bg-emerald-500/15 text-emerald-300 border border-emerald-500/30",
};
