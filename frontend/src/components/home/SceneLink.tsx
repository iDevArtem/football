import type { ReactNode } from "react";
import { Link, useLocation } from "react-router-dom";
import { List, Map, CircleUserRound } from "lucide-react";
import { entryLink, isEntryPath } from "../entry/entry";
import { useAuth } from "../../hooks/useAuth";
import { ALL_CITIES, useCityFilter } from "../../hooks/useCityFilter";
import { destinationPath, destinationState, destinations, listPath, scenePath, type Destination } from "./navigation";

export function PitchIcon() {
  return (
    <svg
      width="24"
      height="24"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      aria-hidden="true"
    >
      <rect x="1.5" y="4" width="21" height="16" rx="3" />
      <path d="M12 4v16M2 9h3v6H2m20-6h-3v6h3" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  );
}

export const primaryIcons = { field: PitchIcon, map: Map, profile: CircleUserRound, calls: List };

export function SceneLink({
  id,
  city,
  children,
  className,
  close,
}: {
  id: Destination;
  city?: string;
  children: ReactNode;
  className?: string;
  close?: () => void;
}) {
  const { pathname, search, state } = useLocation();
  const { user } = useAuth();
  const { selectedCity } = useCityFilter();
  const params = new URLSearchParams(search);
  const source =
    typeof state?.sceneCity === "string" ? state.sceneCity : (city ?? params.get("city") ?? selectedCity);
  const currentCity = source === ALL_CITIES ? "" : source;
  const demo = pathname === "/" && params.get("mode") === "demo";
  const to =
    (id === "login" || id === "register") && isEntryPath(pathname)
      ? entryLink(destinations[id][0], params.get("next"))
      : id === "calls" ? listPath(!!user, currentCity, demo) : destinationPath(id, currentCity, demo);
  const scene = scenePath(pathname, search);
  const insideYard = id === "field" && !demo && ["entry", "park", "match", "pitch"].some(k => params.has(k));
  const current = id === "calls" && !user && !demo
    ? scene === "/games" && params.get("kind") === "all" && !params.get("tab")
    : !insideYard && scene === destinationPath(id, undefined, demo);
  const personal = ["/cabinet/schedule", "/cabinet/games", "/cabinet/games/history"].includes(scene);
  const parent = (id === "field" && !personal &&
    (pathname.startsWith("/cabinet/games/") || pathname.startsWith("/cabinet/live")))
    || (id === "calls" && (scene === "/games" || scene === "/cabinet/community?tab=mine"))
    || (id === "map" && pathname.startsWith("/venues"))
    || (id === "profile" && (personal || pathname.startsWith("/cabinet/profile")));
  return (
    <Link
      to={to}
      state={destinationState(id, currentCity, demo)}
      className={className}
      aria-label={destinations[id][1]}
      title={destinations[id][1]}
      aria-current={current ? "page" : parent ? "location" : undefined}
      onClick={(event) => {
        if (event.metaKey || event.ctrlKey || event.shiftKey || event.altKey || event.button !== 0) return;
        if (current) event.preventDefault();
        close?.();
      }}
    >
      {children}
    </Link>
  );
}
