import { useEffect, useState } from "react";
import { resolveMediaUrl } from "../../api/client";
import { getInitials } from "./PlayerAvatar";

export const CLUB_TONES = [
  "#ffce48",
  "#ae94ff",
  "#ffaf47",
  "#75dbff",
  "#fa7284",
  "#a1caff",
] as const;

export function getClubColor(seed: string): string {
  if (!seed) return CLUB_TONES[0];
  let hash = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    hash ^= seed.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return CLUB_TONES[(hash >>> 0) % CLUB_TONES.length];
}

export interface ClubCrestProps {
  clubId?: string | null;
  name: string;
  logoUrl?: string | null;
  size?: number;
  className?: string;
}

export function ClubCrest({
  clubId,
  name,
  logoUrl,
  size = 48,
  className = "",
}: ClubCrestProps) {
  const resolvedUrl = resolveMediaUrl(logoUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedUrl]);

  const classes = className ? `crest ${className}` : "crest";

  if (resolvedUrl && !imgError) {
    return (
      <img
        className={classes}
        width={size}
        height={size}
        src={resolvedUrl}
        loading="lazy"
        decoding="async"
        alt=""
        style={{ objectFit: "contain" }}
        onError={() => setImgError(true)}
      />
    );
  }

  const color = getClubColor(clubId || name);

  return (
    <svg
      width={size}
      height={size}
      className={classes}
      aria-hidden="true"
      viewBox="0 0 60 66"
      style={{ color }}
    >
      <path
        d="M30 2 56 10 54 37 Q53 51 30 63 7 51 6 37L4 10Z"
        fill="#120b24"
        stroke="currentColor"
        strokeWidth="2.5"
      />
      <path
        d="M30 7 51 14 49 36 Q48 49 30 57 12 48 11 36L9 14Z"
        fill="currentColor"
        opacity=".18"
      />
      <text
        fill="currentColor"
        fontFamily="Oswald,sans-serif"
        fontWeight="700"
        fontSize="24"
        x="30"
        y="41"
        textAnchor="middle"
      >
        {getInitials(name)}
      </text>
    </svg>
  );
}
