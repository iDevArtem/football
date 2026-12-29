import type { ReactNode } from "react";
import { useLocation } from "react-router-dom";
import { useAuth } from "../../hooks/useAuth";
import { WorkNavigation, type WorkSection } from "./WorkNavigation";
import { GameDock } from "./GameBottomNavigation";
import { GameTopNavigation } from "./GameTopNavigation";
import "../../styles/overhead.css";
import "../../styles/games.css";

export interface BoardProps {
  work?: WorkSection;
  city?: string;
  scene?: "my" | "results";
  location?: ReactNode;
  action?: { label: string; onClick: () => void };
  children: ReactNode;
}

export function BoardFrame({
  className,
  work,
  scene,
  city,
  location,
  shortcut,
  action,
  children,
}: BoardProps & { className: string; shortcut: ReactNode }) {
  const { user } = useAuth();
  const { key } = useLocation();
  return (
    <main className={"overhead games-page " + className} data-scene={scene} data-work={work}>
      <div className="games-park" aria-hidden="true" />
      {work ? <WorkNavigation section={work} /> : (
        <>
          <GameTopNavigation key={key} user={user} city={city} />
          {location}
          {shortcut}
          <GameDock city={city} action={action} />
        </>
      )}
      {children}
    </main>
  );
}
