import { useState, type FormEvent } from "react";
import { CreditCard } from "lucide-react";
import type { FieldLimits, GameSummary, StartPaymentRequest } from "../../types/domain";
import { calculateMatchCost } from "../../utils/createGame";
import { cardNumberError, initialExclusions, paymentReview } from "../../utils/payment";
import { ErrorState } from "../ui/Feedback";

export function PaymentStart({
  game,
  limits,
  loading,
  onStart,
}: {
  game: GameSummary;
  limits: FieldLimits;
  loading: boolean;
  onStart: (body: StartPaymentRequest) => void;
}) {
  const { live_summary: liveSummary } = game;
  const activeParticipants = (game.participants ?? []).filter(
    (p) => p.status === "confirmed" || p.status === "reserve",
  );
  const review = paymentReview(activeParticipants);
  const rosterKey = JSON.stringify(review);
  const [reviewedRoster, setReviewedRoster] = useState(rosterKey);
  const rosterChanged = reviewedRoster !== rosterKey;
  const defaultExclusions = () => initialExclusions(activeParticipants, liveSummary?.played);
  const [excludedIds, setExcludedIds] = useState(defaultExclusions);
  const [durationInput, setDurationInput] = useState(String(game.duration_minutes || 90));
  const [rateInput, setRateInput] = useState(game.price_pending ? "" : String(game.hourly_rate ?? 600));
  const [cardNumber, setCardNumber] = useState(game.payment_details?.card_number ?? "");
  const [cardRecipient, setCardRecipient] = useState(game.payment_details?.recipient ?? "");
  const [error, setError] = useState<string | null>(null);

  const parsedDuration = Number(durationInput);
  const isValidDuration =
    durationInput.trim() !== "" &&
    Number.isInteger(parsedDuration) &&
    parsedDuration >= limits.min_payment_minutes &&
    parsedDuration <= limits.max_payment_minutes;

  const parsedRate = Number(rateInput);
  const isValidRate =
    rateInput.trim() !== "" &&
    Number.isInteger(parsedRate) &&
    (!game.price_pending || parsedRate > 0) &&
    parsedRate >= limits.min_hourly_rate &&
    parsedRate <= limits.max_hourly_rate;

  const excludedSet = new Set(excludedIds);
  const playingCount = activeParticipants.filter((p) => !excludedSet.has(p.id)).length;

  const { totalRent: previewTotalCost, perPlayer: previewPerPlayer } = game.fixed_fee
    ? { totalRent: game.price * playingCount, perPlayer: game.price } : calculateMatchCost(
    parsedRate,
    parsedDuration,
    playingCount,
  );

  const toggleExcluded = (id: string) => {
    setExcludedIds((prev) => (prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]));
  };

  function submit(e: FormEvent) {
    e.preventDefault();
    if (loading || rosterChanged || !playingCount || !isValidDuration || !isValidRate) return;
    const cardError = cardNumberError(cardNumber, limits);
    setError(cardError);
    if (cardError) return;
    onStart({
      duration_minutes: parsedDuration,
      hourly_rate: parsedRate,
      card_number: cardNumber.trim(),
      card_recipient: cardRecipient.trim(),
      ...review,
      excluded_participant_ids: excludedIds,
    });
  }

  return (
    <form className="payment-start" onSubmit={submit}>
      {error && <ErrorState>{error}</ErrorState>}
      {game.payment_timing === "before" && <small>Предоплаты зачтутся автоматически. Переплата и взносы не игравших появятся в возвратах.</small>}
      <div className="grid2">
        <label className="field">
          Длительность, мин
          <input
            type="number"
            name="duration_minutes"
            min={limits.min_payment_minutes}
            max={limits.max_payment_minutes}
            step={1}
            value={durationInput}
            onChange={(e) => setDurationInput(e.target.value)}
            required
          />
        </label>

        {game.fixed_fee ? <p>{game.price} ₴ с игрока</p> : <label className="field">
          Аренда, ₴ / час
          <input
            type="number"
            name="hourly_rate"
            min={limits.min_hourly_rate}
            max={limits.max_hourly_rate}
            step={1}
            value={rateInput}
            onChange={(e) => setRateInput(e.target.value)}
            required
          />
        </label>}
      </div>

      <label className="field">
        Номер карты
        <input
          type="text"
          name="card_number"
          inputMode="numeric"
          maxLength={limits.max_card_length}
          placeholder="0000 0000 0000 0000"
          value={cardNumber}
          onChange={(e) => setCardNumber(e.target.value)}
        />
      </label>

      <label className="field">
        Получатель
        <input
          type="text"
          name="card_recipient"
          maxLength={limits.max_recipient_length}
          placeholder="Имя получателя"
          value={cardRecipient}
          onChange={(e) => setCardRecipient(e.target.value)}
        />
      </label>

      {rosterChanged ? (
        <div className="stack">
          <p role="alert">Состав изменился. Загрузите новый список и заново отметьте, кто не играл.</p>
          <button
            type="button"
            className="btn secondary"
            disabled={loading}
            onClick={() => {
              setExcludedIds(defaultExclusions());
              setReviewedRoster(rosterKey);
            }}
          >
            Обновить состав
          </button>
        </div>
      ) : activeParticipants.length === 0 ? (
        <p role="alert">В составе нет участников для сбора оплат.</p>
      ) : (
        <>
          <div className="stack">
            <span className="muted">Отметьте тех, кто не играл</span>
            <div className="brief stack">
              {activeParticipants.map((p) => (
                <label key={p.id} className="row">
                  <input
                    type="checkbox"
                    checked={excludedSet.has(p.id)}
                    disabled={loading}
                    onChange={() => toggleExcluded(p.id)}
                  />
                  <span>
                    {p.display_name}{" "}
                    <small className="muted">
                      ({p.status === "reserve" ? "резерв" : "основа"})
                      {liveSummary?.played?.includes(p.id)
                        ? p.status === "reserve"
                          ? " · играл из резерва"
                          : " · играл"
                        : liveSummary?.attendance?.[p.id] === "absent"
                          ? " · отсутствовал"
                          : liveSummary?.attendance?.[p.id] === "present"
                            ? " · пришёл, выход не записан"
                            : ""}
                    </small>
                  </span>
                </label>
              ))}
            </div>
          </div>

          <p className="muted">
            {!playingCount
              ? "Оставьте хотя бы одного игрока без отметки"
              : isValidDuration && isValidRate
                ? game.fixed_fee
                  ? `Сумма взносов ${previewTotalCost} ₴ · ${playingCount} чел. · ${previewPerPlayer} ₴ / чел.`
                  : `Аренда: ${previewTotalCost} ₴ · ${playingCount} чел. · ${previewPerPlayer} ₴ / чел. · Разница округления ${previewPerPlayer * playingCount - previewTotalCost} ₴`
                : "Проверьте длительность и ставку аренды"}
          </p>
        </>
      )}

      <button
        type="submit"
        className="btn primary"
        disabled={loading || !isValidDuration || !isValidRate || rosterChanged || !playingCount}
      >
        <CreditCard size={18} aria-hidden="true" />
        <span>{loading ? "Запуск..." : "Начать сбор оплат"}</span>
      </button>
    </form>
  );
}
