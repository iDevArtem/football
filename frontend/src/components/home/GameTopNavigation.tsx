import { type ReactNode, type ComponentType, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate } from "react-router-dom";
import { ArrowRight, Bell, Check, ChevronDown, BriefcaseBusiness, LogIn, MapPin, LayoutGrid, Shield, GraduationCap, Dumbbell, Radio, UserPlus, Users, type LucideProps } from "lucide-react";
import type { User } from "../../types/domain";
import { ModalSheet } from "../ui/ModalSheet";
import { destinations, primary, type Destination } from "./navigation";
import { primaryIcons, SceneLink } from "./SceneLink";
import "../../styles/navigation.css";

type MenuItem = [Destination, ComponentType<LucideProps>];
const scenes: MenuItem[] = [
  ["field", primaryIcons.field], ["games", primaryIcons.games], ["live", Radio], ["players", Users], ["clubs", Shield],
];
const extra: MenuItem[] = [
  ["venues", MapPin], ["training", Dumbbell], ["coaches", GraduationCap], ["services", BriefcaseBusiness],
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
  const entries: MenuItem[] = [];
  if (compact || withoutDock) {
    for (const id of primary) if (!scenes.some(([scene]) => scene === id)) entries.push([id, primaryIcons[id]]);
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
            <div className="switcher-scenes">
              {scenes.map(([id, Icon]) => (
                <SceneLink key={id} id={id} city={city} close={close} className={"switcher-" + id}>
                  {id === "field" && (
                    <span className="switcher-pitch" aria-hidden="true">
                      <span><b>Сыграем 5×5?</b><i /><i /><i /></span>
                      <span><b>Нужны двое!</b><i /><i /><i /></span>
                    </span>
                  )}
                  <span><Icon aria-hidden="true" />{destinations[id][1]}</span>
                  {id === "field" && <ArrowRight className="switcher-arrow" aria-hidden="true" />}
                  <Check className="switcher-check" size={16} aria-hidden="true" />
                </SceneLink>
              ))}
            </div>
            {!!entries.length && (
              <div className="switcher-links switcher-shortcuts">
                {entries.map(([id, Icon]) => (
                  <SceneLink key={id} id={id} city={city} close={close}>
                    <Icon size={19} aria-hidden="true" />{destinations[id][1]}
                  </SceneLink>
                ))}
              </div>
            )}
            <details className="switcher-more" onToggle={({ currentTarget }) => {
              if (currentTarget.open) currentTarget.scrollIntoView({ block: "nearest" });
            }}>
              <summary>Ещё <ChevronDown size={16} /></summary>
              <div className="switcher-links">
                {extra.map(([id, Icon]) => (
                  <SceneLink key={id} id={id} city={city} close={close}>
                    <Icon size={17} aria-hidden="true" />{destinations[id][1]}
                  </SceneLink>
                ))}
              </div>
            </details>
            {catalogExtra && <div className="switcher-extra" onClick={close}>{catalogExtra}</div>}
          </nav>
        </ModalSheet>, document.body,
      )}
    </>
  );
}
