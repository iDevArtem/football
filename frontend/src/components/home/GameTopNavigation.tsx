import { type ReactNode, type ComponentType, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { Bell, BriefcaseBusiness, LogIn, MapPin, LayoutGrid, Shield, UserPlus, Users, type LucideProps } from "lucide-react";
import type { User } from "../../types/domain";
import { ModalSheet } from "../ui/ModalSheet";
import { destinations, primary, type Destination } from "./navigation";
import { primaryIcons, SceneLink } from "./SceneLink";
import "../../styles/navigation.css";

const catalog: [Destination, ComponentType<LucideProps>][] = [
  ["players", Users], ["clubs", Shield], ["venues", MapPin], ["services", BriefcaseBusiness],
];

interface MenuProps {
  user: User | null;
  city?: string;
  catalogExtra?: ReactNode;
  compact?: boolean;
  withoutDock?: boolean;
  switchView?: ReactNode;
}

export function GameTopNavigation({ user, city, catalogExtra, compact, withoutDock, switchView }: MenuProps) {
  const [open, setOpen] = useState(false);
  const navigate = useNavigate();
  const close = () => setOpen(false);
  const trigger = (
    <button type="button" className={compact ? "city-circle" : undefined} aria-label="Каталоги"
      aria-haspopup="dialog" aria-expanded={open} onClick={() => setOpen(true)}>
      <LayoutGrid aria-hidden="true" />
    </button>
  );
  const entries = [...catalog];
  if (compact || withoutDock) {
    for (const id of primary) entries.push([id, primaryIcons[id]]);
    if (user) entries.push(["inbox", Bell]);
  }
  if (!user) entries.push(["login", LogIn], ["register", UserPlus]);

  return (
    <>
      {compact ? trigger : (
        <header className="game-top">
          <div className="game-menu">{trigger}</div>
          <div className="game-menu">
            {switchView ?? (!withoutDock && (user
              ? <button type="button" aria-label="Уведомления" onClick={() => navigate("/cabinet/notifications")}><Bell /></button>
              : <button type="button" aria-label="Войти" onClick={() => navigate("/login")}><LogIn /></button>))}
          </div>
        </header>
      )}
      {createPortal(
        <ModalSheet open={open} className="game-switcher" title="Разделы" onClose={close}>
          <nav className="switcher-body" aria-label="Разделы">
            <div className="switcher-links">
              {entries.map(([id, Icon]) => (
                <SceneLink key={id} id={id} city={city} close={close}>
                  <Icon size={20} aria-hidden="true" />
                  {destinations[id][1]}
                </SceneLink>
              ))}
            </div>
            {catalogExtra && <div className="switcher-extra" onClick={close}>{catalogExtra}</div>}
          </nav>
        </ModalSheet>, document.body,
      )}
    </>
  );
}
