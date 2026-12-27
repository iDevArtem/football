import { Plus } from "lucide-react";
import { destinations, primary } from "./navigation";
import { primaryIcons, SceneLink } from "./SceneLink";
import "../../styles/overhead.css";
import "../../styles/navigation.css";

type Action = { label: string; onClick: () => void; disabled?: boolean };

export function DockLinks({
  city,
  demo,
}: {
  city?: string;
  demo?: { open: () => void; disabled?: boolean; count: string };
}) {
  return (
    <nav className="scene-links" aria-label="Игровая панель">
      {primary.map((id) => {
        const Icon = primaryIcons[id];
        const label = destinations[id][1];
        const content = (
          <>
            <Icon aria-hidden="true" />
            <span>{label}</span>
          </>
        );
        return id === "calls" && demo ? (
          <button
            key={id}
            type="button"
            onClick={demo.open}
            disabled={demo.disabled}
            aria-haspopup="dialog"
            aria-label={label + " · " + demo.count}
            title={label + " · " + demo.count}
          >
            {content}
          </button>
        ) : (
          <SceneLink key={id} id={id} city={city}>
            {content}
          </SceneLink>
        );
      })}
    </nav>
  );
}

export function GameDock({
  city,
  action,
  standalone,
}: {
  city?: string;
  action?: Action;
  standalone?: boolean;
}) {
  return (
    <div className={standalone ? "field-dock consoleDock" : "field-dock"}>
      <DockLinks city={city} />
      {action && (
        <button
          type="button"
          className="field-plus"
          aria-label={action.label}
          title={action.label}
          disabled={action.disabled}
          onClick={action.onClick}
        >
          <Plus size={26} aria-hidden="true" />
        </button>
      )}
    </div>
  );
}
