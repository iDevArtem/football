// frontend/src/components/PaymentBox.tsx
import { useState } from "react";
import { Banknote, Check, Copy, CreditCard } from "lucide-react";
import { useTelegram } from "../hooks/useTelegram";
import type { GameParticipant } from "../types/domain";
import { copyToClipboard } from "../utils/clipboard";
import { Badge } from "./ui/Badges";
import { MatchMeter } from "./ui/MatchMeter";
import { useToast } from "./ui/ToastContext";

export interface PaymentBoxProps {
  gameStatus: string;
  pricePerPlayer: number;
  totalCost?: number | null;
  cardNumber?: string;
  recipient?: string;
  myStatus: "paid" | "not_played" | "unpaid" | "pending";
  myPaymentMethod?: "card" | "cash" | null;
  canPaySelf?: boolean;
  participants?: GameParticipant[];
  onTogglePayment: (method: "card" | "cash") => Promise<void>;
  myFriends?: GameParticipant[];
  onFriendTogglePayment?: (
    participantId: string,
    method: "card" | "cash"
  ) => Promise<void>;
}

export function PaymentBox({
  gameStatus,
  pricePerPlayer,
  totalCost,
  cardNumber,
  recipient,
  myStatus,
  myPaymentMethod,
  canPaySelf = false,
  participants = [],
  onTogglePayment,
  myFriends = [],
  onFriendTogglePayment,
}: PaymentBoxProps) {
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();

  const [copied, setCopied] = useState(false);
  const [loading, setLoading] = useState(false);
  const [loadingFriendId, setLoadingFriendId] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const playingParticipants = participants.filter((p) => {
    if (p.payment_status === "not_played") return false;
    if (p.status === "confirmed") return true;
    if (p.status === "reserve") {
      return p.payment_status === "paid" || p.payment_status === "pending";
    }
    return false;
  });

  const paidParticipants = playingParticipants.filter(
    (p) => p.payment_status === "paid"
  );

  const cardCollected = paidParticipants
    .filter((p) => p.payment_method === "card")
    .reduce((sum, p) => sum + (p.payment_amount ?? pricePerPlayer), 0);

  const cashCollected = paidParticipants
    .filter((p) => p.payment_method === "cash")
    .reduce((sum, p) => sum + (p.payment_amount ?? pricePerPlayer), 0);

  const otherCollected = paidParticipants
    .filter((p) => p.payment_method !== "card" && p.payment_method !== "cash")
    .reduce((sum, p) => sum + (p.payment_amount ?? pricePerPlayer), 0);

  const totalCollected = cardCollected + cashCollected + otherCollected;
  const playingCount = playingParticipants.length;
  const expectedTotalCost = totalCost ?? pricePerPlayer * playingCount;

  const isClosed = gameStatus === "closed";
  const isCollectionOpen = gameStatus === "payment_collection";
  const isCardActive = myStatus === "paid" && myPaymentMethod === "card";
  const isCashActive = myStatus === "paid" && myPaymentMethod === "cash";

  const showInteractiveSection =
    isCollectionOpen && (canPaySelf || myFriends.length > 0 || Boolean(cardNumber));

  const handleCopy = async () => {
    if (!cardNumber) return;
    setErrorMsg(null);
    const ok = await copyToClipboard(cardNumber.replace(/\s+/g, ""));
    if (ok) {
      setCopied(true);
      hapticNotification("success");
      toast("Номер карты скопирован");
      window.setTimeout(() => setCopied(false), 2000);
    } else {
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
      toast("Статус оплаты обновлён");
    } catch (err: any) {
      hapticNotification("error");
      setErrorMsg(err?.message || "Не удалось обновить статус оплаты");
    } finally {
      setLoading(false);
    }
  };

  const handleFriendToggle = async (
    participantId: string,
    method: "card" | "cash"
  ) => {
    if (!onFriendTogglePayment) return;
    setLoadingFriendId(participantId);
    setErrorMsg(null);
    try {
      await onFriendTogglePayment(participantId, method);
      hapticNotification("success");
      toast("Оплата друга обновлена");
    } catch (err: any) {
      hapticNotification("error");
      setErrorMsg(err?.message || "Не удалось обновить оплату друга");
    } finally {
      setLoadingFriendId(null);
    }
  };

  return (
    <section className="panel payment stack">
      <div className="row between wrap">
        <h2>{isClosed ? "Итоги оплаты" : "Оплата аренды"}</h2>
        <Badge color="blue">
          {paidParticipants.length} из {playingCount} оплатили
        </Badge>
      </div>

      <div className="row between wrap">
        <div>
          <strong className="time">{playingCount > 0 ? pricePerPlayer : 0} ₴</strong>
          <small> с игрока</small>
        </div>
        <div className="muted">
          {expectedTotalCost} ₴ / {playingCount} чел.
        </div>
      </div>

      <div>
        <b>
          {totalCollected} ₴ из {expectedTotalCost} ₴
        </b>
        <MatchMeter
          confirmed={paidParticipants.length}
          maxPlayers={Math.max(1, playingCount)}
          color="var(--blue)"
        />
        <div className="row wrap muted tiny">
          <CreditCard
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Карта · {cardCollected} ₴</span>
          <span>&nbsp;</span>
          <Banknote
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Наличные · {cashCollected + otherCollected} ₴</span>
        </div>
      </div>

      {errorMsg ? (
        <p className="red" role="alert">
          {errorMsg}
        </p>
      ) : null}

      {showInteractiveSection ? (
        <>
          {cardNumber ? (
            <div className="bank row between">
              <div>
                {recipient ? (
                  <>
                    <small>{recipient}</small>
                    <br />
                  </>
                ) : null}
                <b>{cardNumber}</b>
              </div>
              <button
                type="button"
                className="ib"
                aria-label={
                  copied ? "Номер карты скопирован" : "Скопировать номер карты"
                }
                title="Скопировать номер карты"
                onClick={handleCopy}
              >
                {copied ? (
                  <Check
                    size={20}
                    strokeWidth={1.85}
                    className="i lime"
                    aria-hidden="true"
                  />
                ) : (
                  <Copy
                    size={20}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                )}
              </button>
            </div>
          ) : null}

          {canPaySelf ? (
            myStatus === "not_played" ? (
              <div className="quiet">
                Вы отмечены организатором как «Не играл» (оплата не требуется)
              </div>
            ) : (
              <div className="row between wrap">
                <b>Ваша оплата</b>
                <div className="row tiny">
                  <button
                    type="button"
                    disabled={loading}
                    aria-pressed={isCardActive}
                    className={`btn ${isCardActive ? "active" : "secondary"}`}
                    onClick={() => handleToggle("card")}
                  >
                    <CreditCard
                      size={18}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                    <span>Карта</span>
                  </button>
                  <button
                    type="button"
                    disabled={loading}
                    aria-pressed={isCashActive}
                    className={`btn ${isCashActive ? "active" : "secondary"}`}
                    onClick={() => handleToggle("cash")}
                  >
                    <Banknote
                      size={18}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                    <span>Наличные</span>
                  </button>
                </div>
              </div>
            )
          ) : null}

          {myFriends.map((friend) => {
            const friendCardActive =
              friend.payment_status === "paid" &&
              friend.payment_method === "card";
            const friendCashActive =
              friend.payment_status === "paid" &&
              friend.payment_method === "cash";
            const friendBusy = loadingFriendId === friend.id;

            return (
              <div key={friend.id} className="row between wrap">
                <b>{friend.display_name}</b>
                {friend.payment_status === "not_played" ? (
                  <Badge color="gray">Не играл</Badge>
                ) : (
                  <div className="row tiny">
                    <button
                      type="button"
                      disabled={friendBusy}
                      aria-pressed={friendCardActive}
                      className={`btn ${
                        friendCardActive ? "active" : "secondary"
                      }`}
                      onClick={() => handleFriendToggle(friend.id, "card")}
                    >
                      <CreditCard
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Карта</span>
                    </button>
                    <button
                      type="button"
                      disabled={friendBusy}
                      aria-pressed={friendCashActive}
                      className={`btn ${
                        friendCashActive ? "active" : "secondary"
                      }`}
                      onClick={() => handleFriendToggle(friend.id, "cash")}
                    >
                      <Banknote
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Наличные</span>
                    </button>
                  </div>
                )}
              </div>
            );
          })}

          {canPaySelf || myFriends.length > 0 ? (
            <small>
              Отметьте, как передали деньги. Сервис не списывает средства.
            </small>
          ) : null}
        </>
      ) : null}
    </section>
  );
}
