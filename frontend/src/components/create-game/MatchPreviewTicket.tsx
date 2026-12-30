import { Clock3, Users } from "lucide-react";
import {
  calculateMatchCost,
  gameKinds,
  isTraining,
  pluralizeRu,
  validateCreateGameForm,
} from "../../utils/createGame";
import type { ClubDetail, FieldLimits } from "../../types/domain";
import type { Draft } from "./draft";
import { LimeCard } from "../game/LimeCard";

export function MatchPreviewTicket({ draft, review }: { draft: Draft; review: () => void }) {
  const { totalRent, perPlayer } = calculateMatchCost(
    draft.hourlyRate,
    draft.durationMinutes,
    (!draft.flexible && draft.targetPlayers) || draft.maxPlayers,
  );
  const n = Number(draft.maxPlayers);
  return (
    <button type="button" className="cg-cost" onClick={review} aria-label="Проверить условия">
      <strong aria-live="polite">
        {!draft.hourlyRate.trim() || Number(draft.hourlyRate) < 0
          ? "Укажите ставку"
          : totalRent
            ? "≈ " + perPlayer.toLocaleString("ru-RU") + " ₴ с игрока"
            : "Бесплатно"}
      </strong>
      <small>
        {totalRent.toLocaleString("ru-RU")} ₴ всего ·{" "}
        {draft.flexible ? "Открытый набор" : n + " " + pluralizeRu(n, "место", "места", "мест")}
      </small>
    </button>
  );
}

export function GameReview({
  draft,
  club,
  limits,
}: {
  draft: Draft;
  club?: ClubDetail;
  limits: FieldLimits;
}) {
  const result = validateCreateGameForm(draft, limits);
  if (result.ok === false) return <p role="alert">{result.error}</p>;
  const payload = result.payload;
  const { totalRent, perPlayer } = calculateMatchCost(
    draft.hourlyRate,
    draft.durationMinutes,
    (!draft.flexible && draft.targetPlayers) || draft.maxPlayers,
  );
  return (
    <>
      <LimeCard
        game={{
          ...payload,
          status: payload.status ?? "registration_open",
          club_name: club?.name,
          club_logo_url: club?.logo_url,
          city: club?.city || payload.city,
          confirmed_count: 0,
          reserve_count: 0,
          price: 0,
          friends_allowed: !payload.friends_open_after_hours,
        }}
      />
      <div className="cg-review">
        <p>
          {club?.name || "От своего имени"} · {draft.isPublic ? "На поле города" : "По приглашению"}
        </p>
        <div>
          <Users />
          {!draft.teamFormat || isTraining(draft.kind)
            ? gameKinds[draft.kind ?? "match"]
            : draft.teamsCount + " × " + draft.playersPerTeam}
          {" · "}
          {draft.flexible
            ? "Нужно " + draft.maxPlayers
            : "Нужно " + (draft.targetPlayers || draft.maxPlayers) + ", мест " + draft.maxPlayers}
        </div>
        <div>
          <Clock3 />
          {draft.durationMinutes} мин · {totalRent.toLocaleString("ru-RU")} ₴
        </div>
        <p>
          {totalRent
            ? "При минимальном составе ≈ " +
              perPlayer +
              " ₴ с игрока. После встречи сумма зависит от числа участников."
            : "Без платы за аренду"}
        </p>
      </div>
    </>
  );
}
