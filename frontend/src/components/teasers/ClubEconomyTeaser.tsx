import { useState, type CSSProperties } from "react";
import type { ClubDetail } from "../../types/domain";
import { Badge } from "../ui/Badges";
import { ClubCrest } from "../ui/ClubCrest";
import { ModalSheet } from "../ui/ModalSheet";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import {
  DEMO_CLUB,
  DEMO_ECONOMY_OFFERS,
  DEMO_ECONOMY_TRANSACTIONS,
  type DemoEconomyOffer,
} from "./demoData";

export interface ClubEconomyTeaserProps {
  club?: ClubDetail | null;
}

export function ClubEconomyTeaser({ club = null }: ClubEconomyTeaserProps) {
  const [activeOffer, setActiveOffer] = useState<DemoEconomyOffer | null>(null);

  const heroStyle = {
    "--pic": `url(${new URL("../../../assets/pitch0.webp", import.meta.url).href})`,
  } as CSSProperties;

  const clubName = club?.name || DEMO_CLUB.name;

  return (
    <div className="cl-stack">
      <div className="row between wrap">
        <h2>Клубная касса</h2>
        <Badge color="gold">Демо</Badge>
      </div>

      <p className="muted">
        Демонстрация будущего этапа. Баланс клуба, услуги специалистов и
        операции показаны на тестовых данных.
      </p>

      <div className="gamehero" style={heroStyle}>
        <div className="row">
          <ClubCrest
            clubId={club?.id ?? "demo-club-0"}
            name={clubName}
            logoUrl={club?.logo_url}
            size={48}
          />
          <span>{clubName}</span>
        </div>
        <strong className="time">2 400 ₴</strong>
        <span>Остаток в кассе · декабрь</span>
      </div>

      <div className="grid2">
        {DEMO_ECONOMY_OFFERS.map((offer) => (
          <div key={offer.id} className="panel stack">
            <div className="row">
              <PlayerAvatar
                name={offer.name}
                avatarUrl={offer.avatarUrl}
                size={60}
              />
              <h3>{offer.name}</h3>
            </div>
            <span>{offer.service}</span>
            <b className="lime">{offer.price}</b>
            <button
              type="button"
              className="btn secondary"
              onClick={() => setActiveOffer(offer)}
            >
              Условия
            </button>
          </div>
        ))}
      </div>

      <div className="panel stack">
        <h2>Операции</h2>
        {DEMO_ECONOMY_TRANSACTIONS.map((tx) => (
          <div key={tx.id} className="row between">
            <span>{tx.title}</span>
            <b className={tx.positive ? "green" : undefined}>{tx.amount}</b>
          </div>
        ))}
      </div>

      <ModalSheet
        open={Boolean(activeOffer)}
        onClose={() => setActiveOffer(null)}
        title="Условия"
      >
        {activeOffer ? (
          <>
            <p className="muted">
              <b>{activeOffer.name}</b> · {activeOffer.service} ({activeOffer.price})
            </p>
            <p>{activeOffer.terms}</p>
            <button
              type="button"
              className="btn primary"
              onClick={() => setActiveOffer(null)}
            >
              Понятно
            </button>
          </>
        ) : null}
      </ModalSheet>
    </div>
  );
}
