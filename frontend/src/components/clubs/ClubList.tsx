import { ChevronRight, Lock, UsersRound } from "lucide-react";
import type { ClubSummary } from "../../types/domain";
import { ALL_CLUB_ROLES, CLUB_ROLE_LABELS } from "../ui/Badges";
import { ClubCrest } from "../ui/ClubCrest";

export function ClubList({
  clubs,
  selected,
  pick,
}: {
  clubs: ClubSummary[];
  selected?: string;
  pick: (club: ClubSummary) => void;
}) {
  return (
    <>
      {clubs.map((club) => {
        const role = ALL_CLUB_ROLES.find((r) => club.my_roles.includes(r));
        const state = club.my_status;
        const status =
          state === "active"
            ? role
              ? CLUB_ROLE_LABELS[role]
              : "В клубе"
            : state === "pending"
              ? "Заявка"
              : state === "banned"
                ? "Нет доступа"
                : "Открыт набор";
        return (
          <button
            className="games-row club-row"
            key={club.id}
            aria-pressed={club.id === selected}
            onClick={() => pick(club)}
          >
            <ClubCrest clubId={club.id} name={club.name} logoUrl={club.logo_url} size={48} />
            <span className="games-name">
              <b>{club.name}</b>
              <small>
                {club.visibility === "private" && <Lock aria-label="Закрытый клуб" size={13} />}{" "}
                {club.city || "Без города"}
              </small>
            </span>
            <span
              className="games-count"
              data-tone={state === "pending" ? "reserve" : state === "banned" ? "closed" : "open"}
            >
              <strong>{status}</strong>
              <small>
                <UsersRound size={14} aria-label="Участников" /> {club.members_count ?? 0}
              </small>
            </span>
            <ChevronRight size={17} />
          </button>
        );
      })}
    </>
  );
}
