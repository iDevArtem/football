import { Fragment, useState } from "react";
import { createPortal } from "react-dom";
import { useNavigate, useSearchParams } from "react-router-dom";
import { CalendarPlus, Megaphone, Plus } from "lucide-react";
import { ModalSheet } from "../ui/ModalSheet";
import { destinations, primary } from "./navigation";
import { primaryIcons, SceneLink } from "./SceneLink";
import "../../styles/overhead.css";
import "../../styles/navigation.css";

type Action = { label: string; onClick: () => void; disabled?: boolean };

export function DockLinks({ city, action, call }: { city?: string; action?: Action; call?: Action }) {
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const demoCall = params.get("mode") === "demo" && call;
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  const createCall = () => navigate(
    "/cabinet/community?tab=new" + (city ? "&city=" + encodeURIComponent(city) : ""),
    { state: { fromCommunity: true } },
  );
  return (
    <>
      <nav className="scene-links" aria-label="Игровая панель">
        {primary.map((id) => {
          const Icon = primaryIcons[id];
          return (
            <Fragment key={id}>
              {id === "map" && (action || call) && (
                <button type="button" className="dock-create" aria-label={demoCall ? call.label : "Создать"} aria-haspopup="dialog"
                  disabled={!!demoCall && call.disabled} aria-expanded={demoCall ? undefined : open}
                  onClick={demoCall ? call.onClick : () => setOpen(true)}>
                  <Plus size={26} />
                </button>
              )}
              <SceneLink id={id} city={city}>
                <Icon aria-hidden="true" />
                <span>{destinations[id][1]}</span>
              </SceneLink>
            </Fragment>
          );
        })}
      </nav>
      {createPortal(
        <ModalSheet open={open} className="game-switcher" title="Создать" onClose={close}>
          <div className="switcher-body">
            <div className="switcher-links">
              <button type="button" disabled={action?.disabled}
                onClick={() => { close(); action ? action.onClick() : navigate("/games/new", { state: { city } }); }}>
                <CalendarPlus size={20} />{action?.label || "Создать игру"}
              </button>
              <button type="button" disabled={call?.disabled}
                onClick={() => { close(); call ? call.onClick() : createCall(); }}>
                <Megaphone size={20} />Ищу игру
              </button>
            </div>
          </div>
        </ModalSheet>, document.body,
      )}
    </>
  );
}

export function GameDock({ standalone, ...props }: Parameters<typeof DockLinks>[0] & { standalone?: boolean }) {
  return <div className={standalone ? "field-dock consoleDock" : "field-dock"}><DockLinks {...props} /></div>;
}
