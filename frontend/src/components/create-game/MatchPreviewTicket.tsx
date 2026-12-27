import { CalendarDays, Clock3, MapPin, Users } from "lucide-react";
import { calculateMatchCost, formatPreviewDate, pluralizeRu } from "../../utils/createGame";
import { endLabel, type Draft } from "./draft";

export function MatchPreviewTicket({ draft, review }: { draft: Draft; review: () => void }) {
  const { totalRent, perPlayer } = calculateMatchCost(
    draft.hourlyRate,
    draft.durationMinutes,
    draft.maxPlayers,
  );
  const n = Number(draft.maxPlayers);
  return (
    <button type="button" className="cg-cost" onClick={review} aria-label="Проверить параметры игры">
      <strong aria-live="polite">
        {!draft.hourlyRate.trim() || Number(draft.hourlyRate) < 0
          ? "Укажите ставку"
          : totalRent
            ? "≈ " + perPlayer.toLocaleString("ru-RU") + " ₴ с игрока"
            : "Бесплатно"}
      </strong>
      <small>
        {totalRent.toLocaleString("ru-RU")} ₴ за игру · {n} {pluralizeRu(n, "место", "места", "мест")}
      </small>
    </button>
  );
}

export function GameReview({ draft, clubName }: { draft: Draft; clubName?: string }) {
  const { totalRent, perPlayer } = calculateMatchCost(
    draft.hourlyRate,
    draft.durationMinutes,
    draft.maxPlayers,
  );
  return (
    <div className="cg-review">
      <b>{draft.title}</b>
      <p>
        {clubName || "От своего имени"} · {draft.isPublic ? "Открытая игра" : "Закрытая игра"}
      </p>
      <div>
        <MapPin />
        {[draft.city, draft.venue].filter(Boolean).join(" · ") || "Поле по умолчанию"}
      </div>
      <div>
        <CalendarDays />
        {formatPreviewDate(draft.date)} · {draft.time}–{endLabel(draft)}
      </div>
      <div>
        <Users />
        {draft.teamsCount} × {draft.playersPerTeam} · В основе до {draft.maxPlayers}
      </div>
      <div>
        <Clock3 />
        {draft.durationMinutes} мин · {totalRent.toLocaleString("ru-RU")} ₴
      </div>
      <p>
        {totalRent
          ? "При полной основе ≈ " +
            perPlayer +
            " ₴ с игрока. После встречи сумма зависит от числа игравших."
          : "Без платы за аренду"}
      </p>
    </div>
  );
}
