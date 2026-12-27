import type { ReactNode } from "react";
import { Link } from "react-router-dom";
import { CalendarDays, Megaphone, ShieldCheck } from "lucide-react";
import { BoardFrame } from "./home/BoardFrame";
import { tabs, type Tab } from "./community/feed";
import "../styles/boardForms.css";
import "../styles/profile-arena.css";

interface CommunityProps {
  tab: Tab;
  go: (tab: Tab) => void;
  limited?: boolean;
  canCreate: boolean;
  children: ReactNode;
}

export function ProfileArenaLayout({ tab, go, limited, canCreate, children }: CommunityProps) {
  return (
    <BoardFrame
      className="community-page"
      location={
        <button className="call-location" onClick={() => go("calls")}>
          <Megaphone size={20} /> Кличи
        </button>
      }
      shortcut={
        <Link className="games-history" to="/games" aria-label="К списку игр">
          <CalendarDays size={20} />
        </Link>
      }
      action={canCreate ? { label: "Создать клич", onClick: () => go("new") } : undefined}
    >
      <section className="games-board" aria-label="Сообщество">
        <header className="games-heading">
          <h1>{tabs[tab]}</h1>
          {tab === "safety" && <ShieldCheck size={28} aria-hidden="true" />}
        </header>
        <div className="games-list" tabIndex={0}>
          <nav aria-label="Сообщество">
            {(Object.keys(tabs) as Tab[])
              .filter((t) => t !== "new" && t !== tab && (!limited || t === "safety" || t === "settings"))
              .map((t) => (
                <button key={t} onClick={() => go(t)}>
                  {tabs[t]}
                </button>
              ))}
          </nav>
          <div className="board-form fb">{children}</div>
        </div>
      </section>
    </BoardFrame>
  );
}
