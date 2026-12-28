import type { ClubRole } from "../../types/domain";
import { ALL_CLUB_ROLES, CLUB_ROLE_LABELS } from "../ui/Badges";
import { privileged } from "./clubs";

export function ClubRoles({ roles, change, owner, busy }: {
  roles: ClubRole[];
  change: (roles: ClubRole[]) => void;
  owner: boolean;
  busy: boolean;
}) {
  return (
    <div>
      <h3>Роли в клубе</h3>
      <div className="cl-fieldset">
        {ALL_CLUB_ROLES.map((role) => (
          <label key={role} className="cl-check">
            <input
              type="checkbox"
              checked={roles.includes(role)}
              disabled={busy || (!owner && privileged(role))}
              onChange={() => change(roles.includes(role) ? roles.filter((r) => r !== role) : [...roles, role])}
            />
            <span>{CLUB_ROLE_LABELS[role]}</span>
          </label>
        ))}
      </div>
    </div>
  );
}
