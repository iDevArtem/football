import { useEffect, useRef, useState, type MouseEvent } from "react";
import { resolveMediaUrl } from "../../api/client";
import type { ClubSummary, User } from "../../types/domain";
import { ClubCrest } from "../ui/ClubCrest";
import { getInitials } from "../ui/PlayerAvatar";
import { supportsFinePointerHover } from "./homeUtils";

export interface PlayerCollectibleCardProps {
  user: User | null;
  primaryClub: ClubSummary | null;
  onClick: () => void;
}

export function PlayerCollectibleCard({
  user,
  primaryClub,
  onClick,
}: PlayerCollectibleCardProps) {
  const cardRef = useRef<HTMLButtonElement>(null);
  const isGuest = !user;

  const displayName = isGuest
    ? "Твой профиль"
    : (user.display_name || user.first_name || "Игрок").trim();

  const resolvedAvatarUrl = !isGuest ? resolveMediaUrl(user.avatar_url) : null;
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedAvatarUrl]);

  const primaryPosition = !isGuest
    ? user.player_profile?.primary_position ?? null
    : null;

  const secondaryPositions = !isGuest
    ? (user.player_profile?.secondary_positions ?? []).filter(
        (pos) => pos !== primaryPosition
      )
    : [];

  const handleMouseMove = (e: MouseEvent<HTMLButtonElement>) => {
    if (!supportsFinePointerHover()) return;
    const el = cardRef.current;
    if (!el) return;

    const rect = el.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / rect.width;
    const ny = (e.clientY - rect.top) / rect.height;

    const rotY = (nx - 0.5) * 11;
    const rotX = (0.5 - ny) * 9;
    const shiftX = (nx - 0.5) * 7;
    const shiftY = (ny - 0.5) * 6;

    el.style.setProperty("--rx", `${rotX.toFixed(2)}deg`);
    el.style.setProperty("--ry", `${rotY.toFixed(2)}deg`);
    el.style.setProperty("--px", `${shiftX.toFixed(2)}px`);
    el.style.setProperty("--py", `${shiftY.toFixed(2)}px`);
    el.style.setProperty("--gx", `${(nx * 100).toFixed(1)}%`);
    el.style.setProperty("--gy", `${(ny * 100).toFixed(1)}%`);
  };

  const handleMouseLeave = () => {
    const el = cardRef.current;
    if (!el) return;
    el.style.setProperty("--rx", "0deg");
    el.style.setProperty("--ry", "0deg");
    el.style.setProperty("--px", "0px");
    el.style.setProperty("--py", "0px");
  };

  const isLongName = displayName.length > 16;

  return (
    <button
      ref={cardRef}
      type="button"
      className="gm-card"
      onClick={onClick}
      onMouseMove={handleMouseMove}
      onMouseLeave={handleMouseLeave}
      aria-label={isGuest ? "Войти в профиль" : `Профиль · ${displayName}`}
    >
      <span className="gm-trail" aria-hidden="true" />
      <span className="gm-shield">
        <span className="gm-shape" aria-hidden="true" />
        <span className="gm-card-glare" aria-hidden="true" />

        {isGuest ? (
          <img
            className="gm-portrait"
            src="/assets/gold/captain.webp"
            alt=""
            draggable={false}
          />
        ) : resolvedAvatarUrl && !imgError ? (
          <img
            className="gm-portrait-photo"
            src={resolvedAvatarUrl}
            alt=""
            draggable={false}
            onError={() => setImgError(true)}
          />
        ) : (
          <span className="gm-portrait-empty" aria-hidden="true">
            {getInitials(displayName)}
          </span>
        )}

        <span className="gm-rank">
          {isGuest ? "5×5" : primaryPosition || "—"}
          {!isGuest && primaryClub ? (
            <ClubCrest
              clubId={primaryClub.id}
              name={primaryClub.name}
              logoUrl={primaryClub.logo_url}
              size={52}
            />
          ) : null}
        </span>

        <span className="gm-plate">
          <strong className={isLongName ? "gm-plate-long" : undefined}>
            {displayName}
          </strong>
          {secondaryPositions.length > 0 ? (
            <span>
              {secondaryPositions.slice(0, 3).map((pos) => (
                <b key={pos} data-pos={pos}>
                  {pos}
                </b>
              ))}
            </span>
          ) : null}
        </span>
      </span>
    </button>
  );
}
