// frontend/src/components/PaymentBox.tsx
import React, { useState } from "react";
import { CreditCard, Copy, Check, XCircle } from "lucide-react";
import { useTelegram } from "../hooks/useTelegram";
import { Participant } from "./RosterList";

interface PaymentBoxProps {
  pricePerPlayer: number;
  totalCost?: number | null;
  cardNumber?: string;
  recipient?: string;
  myStatus: "paid" | "not_played" | "unpaid" | "pending";
  myPaymentMethod?: "card" | "cash" | null;
  canPaySelf?: boolean;
  participants?: Participant[];
  onTogglePayment: (method: "card" | "cash") => Promise<void>;
  myFriends?: Participant[];
  onFriendTogglePayment?: (participantId: string, method: "card" | "cash") => Promise<void>;
}

function formatCollectedSummary(participants: Participant[], fallbackPrice: number): string {
  let cardTotal = 0;
  let cashTotal = 0;
  let otherTotal = 0;

  for (const p of participants) {
    if ((p.status === "confirmed" || p.status === "reserve") && p.payment_status === "paid") {
      const amount = p.payment_amount ?? fallbackPrice;
      if (p.payment_method === "card") {
        cardTotal += amount;
      } else if (p.payment_method === "cash") {
        cashTotal += amount;
      } else {
        otherTotal += amount;
      }
    }
  }

  const total = cardTotal + cashTotal + otherTotal;
  if (total === 0) return "0 грн";
  if (otherTotal === 0) {
    if (cardTotal > 0 && cashTotal > 0) {
      return `💳 ${cardTotal} + 💸 ${cashTotal} = ${total} грн`;
    }
    if (cardTotal > 0) return `💳 ${cardTotal} грн`;
    return `💸 ${cashTotal} грн`;
  }
  const parts: string[] = [];
  if (cardTotal > 0) parts.push(`💳 ${cardTotal}`);
  if (cashTotal > 0) parts.push(`💸 ${cashTotal}`);
  if (parts.length > 0) {
    parts.push(`✅ ${otherTotal}`);
    return `${parts.join(" + ")} = ${total} грн`;
  }
  return `${total} грн`;
}

export function PaymentBox({
  pricePerPlayer,
  totalCost,
  cardNumber,
  recipient,
  myStatus,
  myPaymentMethod,
  canPaySelf = true,
  participants = [],
  onTogglePayment,
  myFriends = [],
  onFriendTogglePayment,
}: PaymentBoxProps) {
  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingFriendId, setLoadingFriendId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const { hapticNotification } = useTelegram();

  const collectedSummary = formatCollectedSummary(participants, pricePerPlayer);
  const isCardActive = myStatus === "paid" && myPaymentMethod === "card";
  const isCashActive = myStatus === "paid" && myPaymentMethod === "cash";

  const handleCopy = async () => {
    if (!cardNumber) return;
    setErrorMsg(null);
    try {
      await navigator.clipboard.writeText(cardNumber.replace(/\s+/g, ""));
      setCopied(true);
      hapticNotification("success");
      setTimeout(() => setCopied(false), 2000);
    } catch {
      hapticNotification("error");
      setErrorMsg("Не удалось скопировать номер карты. Скопируйте вручную.");
    }
  };

  const handleToggle = async (method: "card" | "cash") => {
    setLoading(true);
    setErrorMsg(null);
    try {
      await onTogglePayment(method);
      hapticNotification("success");
    } catch (err: any) {
      hapticNotification("error");
      setErrorMsg(err?.message || "Не удалось обновить статус оплаты");
    } finally {
      setLoading(false);
    }
  };

  const handleFriendToggle = async (participantId: string, method: "card" | "cash") => {
    if (!onFriendTogglePayment) return;
    setLoadingFriendId(participantId);
    setErrorMsg(null);
    try {
      await onFriendTogglePayment(participantId, method);
      hapticNotification("success");
    } catch (err: any) {
      hapticNotification("error");
      setErrorMsg(err?.message || "Не удалось обновить оплату друга");
    } finally {
      setLoadingFriendId(null);
    }
  };

  return (
    <div className="bg-gradient-to-br from-slate-900 to-slate-800 rounded-3xl p-5 border border-emerald-500/30 shadow-xl relative overflow-hidden">
      <div className="absolute top-0 right-0 w-32 h-32 bg-emerald-500/5 rounded-full blur-2xl pointer-events-none" />

      <div className="flex items-center justify-between mb-4">
        <div className="flex items-center gap-2.5">
          <div className="p-2 rounded-xl bg-emerald-500/10 text-emerald-400">
            <CreditCard className="w-5 h-5" />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white">Оплата за аренду</h4>
            <p className="text-[11px] text-slate-400">
              {totalCost ? `Общая аренда поля: ${totalCost} грн` : "Сбор открыт"}
            </p>
            <p className="text-[11px] text-emerald-400 font-semibold mt-0.5">
              💰 Собрано: {collectedSummary}
            </p>
          </div>
        </div>
        <div className="text-right">
          <span className="text-xl font-extrabold text-emerald-400">{pricePerPlayer} ₴</span>
          <span className="text-[10px] text-slate-400 block">с человека</span>
        </div>
      </div>

      {errorMsg && (
        <div className="mb-4 p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
          {errorMsg}
        </div>
      )}

      {/* Card Info */}
      {cardNumber && (
        <div className="bg-slate-950/60 rounded-2xl p-3 border border-slate-800 mb-4 flex items-center justify-between">
          <div>
            <p className="text-[10px] text-slate-400 uppercase tracking-wider font-semibold">
              Банковская карта · {pricePerPlayer} грн с игрока
            </p>
            <p className="text-sm font-mono font-bold text-slate-200 tracking-wider">{cardNumber}</p>
            {recipient && <p className="text-[11px] text-slate-400 mt-0.5">{recipient}</p>}
          </div>
          <button
            onClick={handleCopy}
            className="p-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 hover:text-white transition flex items-center gap-1.5 text-xs font-medium"
          >
            {copied ? (
              <>
                <Check className="w-4 h-4 text-emerald-400" />
                <span className="text-emerald-400">Скопировано</span>
              </>
            ) : (
              <>
                <Copy className="w-4 h-4" />
                <span>Копия</span>
              </>
            )}
          </button>
        </div>
      )}

      {/* Action Buttons for User */}
      {!canPaySelf ? (
        <div className="py-2.5 px-4 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-400 text-xs text-center flex items-center justify-center gap-1.5">
          <XCircle className="w-4 h-4 text-slate-500" />
          <span>Вы не участвуете в этом матче (оплата не требуется)</span>
        </div>
      ) : myStatus === "not_played" ? (
        <div className="py-2.5 px-4 rounded-xl bg-slate-800/80 border border-slate-700 text-slate-400 text-xs text-center flex items-center justify-center gap-1.5">
          <XCircle className="w-4 h-4 text-slate-500" />
          <span>Вы отмечены организатором как «Не играл» (оплата не требуется)</span>
        </div>
      ) : (
        <div className="space-y-2">
          <div className="grid grid-cols-2 gap-2.5">
            <button
              onClick={() => handleToggle("card")}
              disabled={loading}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 active:scale-95 ${
                isCardActive
                  ? "bg-emerald-500/20 text-emerald-300 border-2 border-emerald-400 shadow-lg shadow-emerald-500/10"
                  : "bg-emerald-500 hover:bg-emerald-400 text-white shadow-lg shadow-emerald-500/20"
              }`}
            >
              {isCardActive ? "✅ 💳 Карта" : "💳 Карта"}
            </button>
            <button
              onClick={() => handleToggle("cash")}
              disabled={loading}
              className={`py-2.5 px-3 rounded-xl text-xs font-bold transition flex items-center justify-center gap-1.5 active:scale-95 ${
                isCashActive
                  ? "bg-emerald-500/20 text-emerald-300 border-2 border-emerald-400 shadow-lg shadow-emerald-500/10"
                  : "bg-slate-800 hover:bg-slate-700 text-slate-100 border border-slate-700"
              }`}
            >
              {isCashActive ? "✅ 💸 Наличка" : "💸 Наличка"}
            </button>
          </div>
          <p className="text-[11px] text-slate-400 text-center">
            Повторное нажатие отменяет отметку
          </p>
        </div>
      )}

      {/* Friend Payments Section */}
      {myFriends && myFriends.length > 0 && (
        <div className="mt-5 pt-4 border-t border-slate-800 space-y-3">
          <div className="flex items-center justify-between">
            <h5 className="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <span>👥</span> Ваши приглашенные друзья
            </h5>
            <span className="text-[10px] text-slate-400">
              {myFriends.filter((f) => f.payment_status === "paid").length}/{myFriends.length} оплачено
            </span>
          </div>

          <div className="space-y-2">
            {myFriends.map((friend) => {
              const friendCardActive = friend.payment_status === "paid" && friend.payment_method === "card";
              const friendCashActive = friend.payment_status === "paid" && friend.payment_method === "cash";
              const friendBusy = loadingFriendId === friend.id;
              const friendAmount = friend.payment_amount ?? pricePerPlayer;
              const friendBadgeLabel =
                friend.payment_status === "paid"
                  ? `${friend.payment_method === "cash" ? "💸" : friend.payment_method === "card" ? "💳" : "✅"} ${friendAmount} грн`
                  : friend.payment_status === "not_played"
                  ? "Не играл"
                  : "Ожидает";

              return (
                <div
                  key={friend.id}
                  className="bg-slate-950/50 rounded-2xl p-3 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5"
                >
                  <div className="flex items-center gap-2 overflow-hidden">
                    <span className="w-2 h-2 rounded-full bg-indigo-400 shrink-0" />
                    <span className="text-xs font-semibold text-slate-200 truncate">
                      {friend.display_name}
                    </span>
                    <span
                      className={`text-[9px] px-1.5 py-0.5 rounded font-medium ${
                        friend.payment_status === "paid"
                          ? "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20"
                          : friend.payment_status === "not_played"
                          ? "bg-slate-800 text-slate-400"
                          : "bg-amber-500/10 text-amber-400 border border-amber-500/20"
                      }`}
                    >
                      {friendBadgeLabel}
                    </span>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-auto">
                    {friend.payment_status === "not_played" ? (
                      <span className="text-[11px] text-slate-500 italic px-2">Не играл</span>
                    ) : (
                      <>
                        <button
                          onClick={() => handleFriendToggle(friend.id, "card")}
                          disabled={friendBusy}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition active:scale-95 ${
                            friendCardActive
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400"
                              : "bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                          }`}
                        >
                          {friendCardActive ? "✅ 💳 Карта" : "💳 Карта"}
                        </button>
                        <button
                          onClick={() => handleFriendToggle(friend.id, "cash")}
                          disabled={friendBusy}
                          className={`px-2.5 py-1.5 rounded-xl text-[11px] font-bold transition active:scale-95 ${
                            friendCashActive
                              ? "bg-emerald-500/20 text-emerald-300 border border-emerald-400"
                              : "bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700"
                          }`}
                        >
                          {friendCashActive ? "✅ 💸 Наличка" : "💸 Наличка"}
                        </button>
                      </>
                    )}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
