import { useEffect, useState } from "react";
import { Crown, Footprints, MapPin } from "lucide-react";
import { resolveMediaUrl } from "../api/client";
import type { ClubRole, PositionCode, PreferredFoot } from "../types/domain";
import { Badge, FOOT_LABELS, RoleBadge } from "./ui/Badges";
import { ClubCrest } from "./ui/ClubCrest";
import { getInitials } from "./ui/PlayerAvatar";
import "../styles/players.css";

export interface PlayerShieldCardClub {
  id?: string | null;
  name: string;
  logoUrl?: string | null;
}

export interface PlayerShieldCardFoilMode {
  meetings: number;
  mvp?: boolean;
  skills: [string, string, number][];
}

export interface PlayerShieldCardProps {
  name: string;
  avatarUrl?: string | null;
  primaryPosition?: PositionCode | null;
  secondaryPositions?: PositionCode[] | null;
  preferredFoot?: PreferredFoot | null;
  city?: string | null;
  club?: PlayerShieldCardClub | null;
  roles?: (ClubRole | string)[] | null;
  foilMode?: PlayerShieldCardFoilMode | null;
}

const ROLE_LABELS_SHORT: Record<string, string> = {
  owner: "Владелец",
  manager: "Менеджер",
  captain: "Капитан",
  coach: "Тренер",
  player: "Игрок",
};

function formatFootShort(foot?: PreferredFoot | null): string {
  if (foot === "both") return "Л + П";
  if (foot === "left") return "Л";
  if (foot === "right") return "П";
  return "—";
}

export function PlayerShieldCard({
  name,
  avatarUrl,
  primaryPosition = null,
  preferredFoot = null,
  city = null,
  club = null,
  roles = null,
  foilMode = null,
}: PlayerShieldCardProps) {
  const displayName = name.trim() || "Игрок";
  const resolvedAvatarUrl = resolveMediaUrl(avatarUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedAvatarUrl]);

  const footShort = formatFootShort(preferredFoot);
  const footLabel =
    (preferredFoot && FOOT_LABELS[preferredFoot]) || "не указана";
  const effectiveRoles = roles && roles.length > 0 ? roles : ["player"];
  const isFoil = Boolean(foilMode);

  return (
    <div className={isFoil ? "pl-display pl-foil" : "pl-display pl-arena-card"}>
      <article
        className="pl-shield"
        aria-label={`Карточка игрока ${displayName}`}
      >
        <div className="pl-inside">
          {resolvedAvatarUrl && !imgError ? (
            <img
              alt=""
              className="pl-photo"
              src={resolvedAvatarUrl}
              onError={() => setImgError(true)}
            />
          ) : (
            <div className="pl-missing">
              <span>{getInitials(displayName)}</span>
            </div>
          )}

          <div className="pl-facets" />

          <div className="pl-rank">
            {foilMode ? (
              <>
                <strong>{foilMode.meetings}</strong>
                <small>Встречи</small>
                <b>{primaryPosition || "—"}</b>
                <span title={`Рабочая нога — ${footLabel}`}>
                  <Footprints
                    size={16}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />{" "}
                  {footShort}
                </span>
              </>
            ) : (
              <strong>{primaryPosition || "—"}</strong>
            )}

            {club ? (
              <ClubCrest
                clubId={club.id}
                name={club.name}
                logoUrl={club.logoUrl}
                size={38}
              />
            ) : null}
          </div>

          {foilMode?.mvp ? (
            <div className="pl-mvp">
              <Crown
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />{" "}
              MVP
            </div>
          ) : null}

          <div className="pl-cardname">
            <h2 className={displayName.length > 18 ? "pl-long" : undefined}>
              {displayName}
            </h2>
            <div className="pl-home">
              <MapPin
                size={13}
                strokeWidth={2}
                className="i"
                aria-hidden="true"
              />{" "}
              <span>{city?.trim() || "Город не указан"}</span>
            </div>

            {foilMode ? (
              <>
                <div className="pl-etch" />
                <div className="pl-cardstats">
                  {foilMode.skills.map(([code, , score]) => (
                    <span key={code}>
                      <b>{score.toLocaleString("ru-RU")}</b> {code}
                    </span>
                  ))}
                </div>
              </>
            ) : (
              <div className="pl-roles">
                {club ? (
                  effectiveRoles.map((role) => {
                    const isOwner = role === "owner";
                    const isPlayer = role === "player";
                    const label = ROLE_LABELS_SHORT[role] || role;
                    if (isOwner || isPlayer) {
                      return (
                        <span
                          key={role}
                          className={`pl-role-pill ${isOwner ? "is-owner" : "is-player"}`}
                        >
                          {isOwner ? (
                            <Crown size={12} strokeWidth={2.2} aria-hidden="true" />
                          ) : null}
                          <span>{label}</span>
                        </span>
                      );
                    }
                    return <RoleBadge key={role} role={role} />;
                  })
                ) : (
                  <Badge color="gray">Без клуба</Badge>
                )}
              </div>
            )}
          </div>
        </div>
      </article>
      {!isFoil ? <div className="pl-ring" aria-hidden="true" /> : null}
    </div>
  );
}
