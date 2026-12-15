import { useEffect, useState } from "react";
import { Crown, Footprints, MapPin } from "lucide-react";
import { resolveMediaUrl } from "../api/client";
import type { ClubRole, PositionCode, PreferredFoot } from "../types/domain";
import {
  Badge,
  FOOT_LABELS,
  PositionBadge,
  RoleBadge,
} from "./ui/Badges";
import { ClubCrest } from "./ui/ClubCrest";
import { getInitials } from "./ui/PlayerAvatar";

export interface PlayerShieldCardClub {
  id?: string | null;
  name: string;
  logoUrl?: string | null;
}

export interface PlayerShieldCardFoilMode {
  ovr: number;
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
  secondaryPositions = [],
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

  const secondary = (secondaryPositions ?? []).filter(
    (pos) => pos !== primaryPosition
  );
  const footShort = formatFootShort(preferredFoot);
  const footLabel =
    (preferredFoot && FOOT_LABELS[preferredFoot]) || "не указана";
  const effectiveRoles = roles && roles.length > 0 ? roles : ["player"];
  const isFoil = Boolean(foilMode);

  return (
    <div className={isFoil ? "pl-display pl-foil" : "pl-display"}>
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
                <strong>{foilMode.ovr}</strong>
                <small>OVR</small>
                <b>{primaryPosition || "MID"}</b>
              </>
            ) : (
              <strong>{primaryPosition || "—"}</strong>
            )}
            <span title={`Рабочая нога — ${footLabel}`}>
              <Footprints
                size={17}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />{" "}
              {footShort}
            </span>
            {club ? (
              <ClubCrest
                clubId={club.id}
                name={club.name}
                logoUrl={club.logoUrl}
                size={43}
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
            <h2 className={displayName.length > 20 ? "pl-long" : undefined}>
              {displayName}
            </h2>
            <div className="pl-home">
              <MapPin
                size={15}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />{" "}
              <span>{city?.trim() || "Город не указан"}</span>
            </div>
            <div className="pl-etch" />

            {foilMode ? (
              <div className="pl-cardstats">
                {foilMode.skills.map(([code, , score]) => (
                  <span key={code}>
                    <b>{score}</b> {code}
                  </span>
                ))}
              </div>
            ) : (
              <>
                <div className="pl-positions">
                  {secondary.length > 0 ? (
                    secondary.map((pos) => (
                      <PositionBadge key={pos} code={pos} />
                    ))
                  ) : (
                    <span>Без доп. позиций</span>
                  )}
                </div>
                <div className="pl-roles">
                  {club ? (
                    effectiveRoles.map((role) => (
                      <RoleBadge key={role} role={role} />
                    ))
                  ) : (
                    <Badge color="gray">Без клуба</Badge>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </article>
    </div>
  );
}
