import { Plus, Shield } from "lucide-react";
import type { ClubSummary } from "../../types/domain";
import { ClubCrest } from "../ui/ClubCrest";
import { GameButton } from "./GameButton";

export interface SquadHeroProps {
  primaryClub: ClubSummary | null;
  onOpenClub: () => void;
  onCreateGame: () => void;
}

export function SquadHero({
  primaryClub,
  onOpenClub,
  onCreateGame,
}: SquadHeroProps) {
  return (
    <>
      <div className="gm-photo" aria-hidden="true">
        <img src="/assets/gold/team.webp" alt="" draggable={false} />
      </div>

      <button type="button" className="gm-club" onClick={onOpenClub}>
        {primaryClub ? (
          <ClubCrest
            clubId={primaryClub.id}
            name={primaryClub.name}
            logoUrl={primaryClub.logo_url}
            size={62}
          />
        ) : (
          <Shield
            size={44}
            strokeWidth={1.85}
            className="crest"
            aria-hidden="true"
          />
        )}
        <span>{primaryClub ? primaryClub.name : "Найти клуб"}</span>
      </button>

      <div className="gm-copy gm-slide-enter">
        <div className="gm-kicker">Клубный режим</div>
        <h1>
          Твоя<em>команда</em>
        </h1>
        <p>Собери состав и выходи на поле</p>
        <div className="gm-actions">
          <GameButton
            onClick={onOpenClub}
            icon={
              <Shield
                size={22}
                strokeWidth={2}
                className="i"
                aria-hidden="true"
              />
            }
          >
            {primaryClub ? "Мой клуб" : "Найти клуб"}
          </GameButton>

          <GameButton
            variant="ghost"
            onClick={onCreateGame}
            icon={
              <Plus size={23} strokeWidth={2} className="i" aria-hidden="true" />
            }
          >
            Создать игру
          </GameButton>
        </div>
      </div>
    </>
  );
}
