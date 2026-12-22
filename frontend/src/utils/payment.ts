import type { FieldLimits, GameParticipant, StartPaymentRequest } from "../types/domain";

export function cardNumberError(raw: string, limits: FieldLimits): string | null {
  if (!raw.trim()) return null;
  const digits = raw.replace(/[\s-]/g, "");
  if (!/^\d+$/.test(digits) || digits.length < limits.min_card_digits || digits.length > limits.max_card_digits) {
    return `Введите от ${limits.min_card_digits} до ${limits.max_card_digits} цифр номера карты`;
  }
  return null;
}

export function isPlaying(p: GameParticipant) {
  if (p.payment_status === "not_played") return false;
  return p.status === "confirmed" ||
    (p.status === "reserve" && (p.payment_status === "paid" || p.payment_status === "pending"));
}

export function paymentReview(participants: GameParticipant[]) {
  const expected_roster: StartPaymentRequest["expected_roster"] = {};
  const expected_not_played_ids: string[] = [];
  for (const p of participants) {
    if (p.status !== "confirmed" && p.status !== "reserve") continue;
    expected_roster[p.id] = p.status;
    if (p.payment_status === "not_played") expected_not_played_ids.push(p.id);
  }
  return { expected_roster, expected_not_played_ids };
}

export function initialExclusions(
  players: Pick<GameParticipant, "id" | "payment_status" | "status">[],
  played?: string[]
) {
  return players
    .filter((p) => p.payment_status === "not_played" ||
      (played?.length ? !played.includes(p.id) : p.status === "reserve"))
    .map((p) => p.id);
}

export function collectedMinor(
  players: Pick<GameParticipant, "payment_parts" | "payment_status" | "payment_method" | "payment_amount">[],
  method: "card" | "cash" | "other",
  fallbackPrice: number
) {
  return players.reduce((sum, p) => {
    if (p.payment_status === "not_played") return sum;
    if (p.payment_parts) return sum + p.payment_parts[method];
    return p.payment_status === "paid" && (p.payment_method || "other") === method
      ? sum + (p.payment_amount ?? fallbackPrice) * 100
      : sum;
  }, 0);
}
