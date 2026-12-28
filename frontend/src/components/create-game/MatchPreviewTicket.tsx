import { CalendarDays, Clock3, MapPin, Users } from "lucide-react";
import { calculateMatchCost, gameKinds, isTraining, paymentWhen, formatPreviewDate, pluralizeRu } from "../../utils/createGame";
import { endLabel, type Draft } from "./draft";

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
        {totalRent.toLocaleString("ru-RU")} ₴ всего · {draft.flexible ? "Открытый набор" : n + " " + pluralizeRu(n, "место", "места", "мест")}
      </small>
    </button>
  );
}

export function GameReview({ draft, clubName }: { draft: Draft; clubName?: string }) {
  const { totalRent, perPlayer } = calculateMatchCost(
    draft.hourlyRate,
    draft.durationMinutes,
    (!draft.flexible && draft.targetPlayers) || draft.maxPlayers,
  );
  return (
    <div className="cg-review">
      <b>{draft.title}</b>
      {isTraining(draft.kind) && draft.coach && <p>Тренер · {draft.coach}</p>}
      {isTraining(draft.kind) && draft.program && <p>{draft.program}</p>}
      <p>
        {clubName || "От своего имени"} · {draft.isPublic ? "В общей афише" : "По приглашению"}
      </p>
      <div>
        <MapPin />
        {[draft.city, draft.venue || "Поле уточняется"].filter(Boolean).join(" · ") || "Поле по умолчанию"}
      </div>
      <div>
        <CalendarDays />
        {formatPreviewDate(draft.date)} · {draft.time}–{endLabel(draft)}
      </div>
      <div>
        <Users />
        {!draft.teamFormat || isTraining(draft.kind) ? gameKinds[draft.kind ?? "match"] : draft.teamsCount + " × " + draft.playersPerTeam}
        {" · "}{draft.flexible ? "Нужно " + draft.maxPlayers : "Нужно " + (draft.targetPlayers || draft.maxPlayers) + ", мест " + draft.maxPlayers}
      </div>
      <div>
        <Clock3 />
        {draft.durationMinutes} мин · {totalRent.toLocaleString("ru-RU")} ₴
      </div>
      {!!totalRent && <b>Оплата {paymentWhen(draft.kind, draft.paymentTiming)}</b>}
      <p>
        {totalRent
          ? "При минимальном составе ≈ " +
            perPlayer +
            " ₴ с игрока. После встречи сумма зависит от числа участников."
          : "Без платы за аренду"}
      </p>
    </div>
  );
}
