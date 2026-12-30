import { Fragment, useState } from "react";
import { createPortal } from "react-dom";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarPlus, UserRoundSearch, Plus } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useGameData } from "../../hooks/useGameData";
import type { GameSummary } from "../../types/domain";
import { personalLiveGame } from "./field";
import { ModalSheet } from "../ui/ModalSheet";
import { destinations, primary } from "./navigation";
import { primaryIcons, SceneLink } from "./SceneLink";
import "../../styles/overhead.css";
import "../../styles/navigation.css";

type Action = { label: string; onClick: () => void; disabled?: boolean };

interface DockProps {
  city?: string;
  action?: Action;
  call?: Action;
  // The field and schedule already watch the viewer's games.
  playing?: GameSummary | null;
}

export function PlayActions({ city, action, call, close }: Omit<DockProps, "playing"> & { close?: () => void }) {
  const navigate = useNavigate();
  const createCall = () => navigate(
    "/cabinet/community?tab=new" + (city ? "&city=" + encodeURIComponent(city) : ""),
    { state: { fromCommunity: true } },
  );
  return (
    <div className="switcher-links">
      <button type="button" disabled={action?.disabled}
        onClick={() => { close?.(); action ? action.onClick() : navigate("/games/new", { state: { city } }); }}>
        <CalendarPlus size={20} />{action?.label || "Создать игру"}
      </button>
      <button type="button" disabled={call?.disabled}
        onClick={() => { close?.(); call ? call.onClick() : createCall(); }}>
        <UserRoundSearch size={20} />{call?.label || "Ищу игру"}
      </button>
    </div>
  );
}

export function DockLinks({ city, action, call, playing }: DockProps) {
  const { user } = useAuth();
  const { pathname } = useLocation();
  const [params] = useSearchParams();
  const demoCall = pathname === "/" && params.get("mode") === "demo" && call;
  const watch = user && (action || call) && !demoCall && playing === undefined;
  const personal = useGameData<GameSummary[]>(watch ? "/games/my?started_only=true" : null);
  const live = watch && !personal.stale ? personalLiveGame(personal.data ?? [], user.id) : playing;
  const gamePath = live && "/cabinet/games/" + live.id;
  const livePath = live && "/cabinet/live/" + live.id;
  const target = pathname === gamePath && live?.live_active ? livePath : gamePath;
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  return (
    <>
      <nav className="scene-links" aria-label="Игровая панель">
        {primary.map((id) => {
          const Icon = primaryIcons[id];
          return (
            <Fragment key={id}>
              {id === "map" && (action || call) && (live && pathname !== target ? (
                <Link className="dock-create dock-live" to={target} state={{ fromSchedule: true }}
                  aria-label={"LIVE · " + live.title} title={live.title}>
                  LIVE
                </Link>
              ) : (
                <button type="button" className="dock-create" aria-label={demoCall ? call.label : "Играть"} aria-haspopup="dialog"
                  disabled={!!demoCall && call.disabled} aria-expanded={demoCall ? undefined : open}
                  onClick={demoCall ? call.onClick : () => setOpen(true)}>
                  <Plus size={26} />
                </button>
              ))}
              <SceneLink id={id} city={city}>
                <Icon aria-hidden="true" />
                <span>{destinations[id][1]}</span>
              </SceneLink>
            </Fragment>
          );
        })}
      </nav>
      {createPortal(
        <ModalSheet open={open} className="game-switcher" title="Играть" onClose={close}>
          <div className="switcher-body">
            <PlayActions city={city} action={action} call={call} close={close} />
          </div>
        </ModalSheet>, document.body,
      )}
    </>
  );
}

export function GameDock({ standalone, ...props }: DockProps & { standalone?: boolean }) {
  return <div className={standalone ? "field-dock consoleDock" : "field-dock"}><DockLinks {...props} /></div>;
}
