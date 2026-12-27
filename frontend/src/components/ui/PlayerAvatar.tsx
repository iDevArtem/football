import { useEffect, useState } from "react";
import { resolveMediaUrl } from "../../api/client";

export function getInitials(name?: string | null): string {
  const parts = String(name || "")
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return "?";
  return parts
    .slice(0, 2)
    .map((part) => part[0])
    .join("")
    .toUpperCase();
}

export interface PlayerAvatarProps {
  name?: string | null;
  avatarUrl?: string | null;
  size?: number;
  className?: string;
}

export function PlayerAvatar({
  name,
  avatarUrl,
  size = 40,
  className = "",
}: PlayerAvatarProps) {
  const resolvedUrl = resolveMediaUrl(avatarUrl);
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [resolvedUrl]);

  return (
    <span
      className={className ? `ava ${className}` : "ava"}
      style={{
        width: size,
        height: size,
        fontSize: Math.max(12, size * 0.32),
      }}
      aria-hidden="true"
    >
      {resolvedUrl && !imgError ? (
        <img
          src={resolvedUrl}
          loading="lazy"
          decoding="async"
          alt=""
          onError={() => setImgError(true)}
        />
      ) : (
        getInitials(name)
      )}
    </span>
  );
}
