// frontend/src/components/RosterList.tsx
import { useState } from "react";
import {
  Banknote,
  Clock,
  CreditCard,
  Repeat2,
  UserMinus,
  UserPlus,
  UserX,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useTelegram } from "../hooks/useTelegram";
import type { GameParticipant, GameSummary } from "../types/domain";
import { MemberRow } from "./MemberRow";
import { ModalSheet } from "./ui/ModalSheet";
import { useToast } from "./ui/ToastContext";

export type Participant = GameParticipant;

const OPEN_REGISTRATION_STATUSES = new Set([
  "registration_open",
  "friends_allowed",
  "full",
]);

const ROSTER_EDITABLE_STATUSES = new Set([
  "registration_open",
  "friends_allowed",
  "full",
  "registration_closed",
]);

export interface RosterListProps {
  game: GameSummary;
  canManage?: boolean;
  canLinkPlayers?: boolean;
  onRefresh: () => void | Promise<void>;
}

export function RosterList({
  game,
  canManage = false,
  canLinkPlayers = true,
  onRefresh,
}: RosterListProps) {
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();

  const [side, setSide] = useState<"base" | "reserve">("base");
  const [managedId, setManagedId] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const participants = game.participants ?? [];
  const confirmed = participants.filter((p) => p.status === "confirmed");
  const reserve = participants.filter((p) => p.status === "reserve");

  const visibleSlice = side === "reserve" ? reserve : confirmed;
  const reserveOffset = Math.max(game.max_players, confirmed.length);

  const isRosterEditable = ROSTER_EDITABLE_STATUSES.has(game.status);
  const isPaymentPhase =
    game.status === "finished" || game.status === "payment_collection";

  const managedParticipant = canManage && (isRosterEditable || isPaymentPhase)
    ? participants.find((p) => p.id === managedId && (p.status === "confirmed" || p.status === "reserve"))
    : undefined;
  const managedNumber = !managedParticipant ? 0 : managedParticipant.status === "reserve"
    ? reserveOffset + reserve.indexOf(managedParticipant) + 1
    : confirmed.indexOf(managedParticipant) + 1;

  const closeManageModal = () => {
    if (busy) return;
    setManagedId(null);
    setModalError(null);
  };

  const handleMoveStatus = async (targetStatus: "confirmed" | "reserve") => {
    if (!managedParticipant) return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest(
        `/admin/games/${game.id}/participants/${managedParticipant.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({ status: targetStatus }),
        }
      );
      hapticNotification("success");
      toast("Состав обновлён");
      setManagedId(null);
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(err?.message || "Не удалось обновить статус участника");
    } finally {
      setBusy(false);
    }
  };

  const handleRemoveParticipant = async () => {
    if (!managedParticipant) return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest(
        `/admin/games/${game.id}/participants/${managedParticipant.id}`,
        {
          method: "DELETE",
        }
      );
      hapticNotification("success");
      toast("Участник удалён");
      setManagedId(null);
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(err?.message || "Не удалось удалить участника");
    } finally {
      setBusy(false);
    }
  };

  const handlePaymentOverride = async (
    paymentStatus: "paid" | "not_played" | "pending",
    paymentMethod?: "card" | "cash"
  ) => {
    if (!managedParticipant) return;
    setBusy(true);
    setModalError(null);
    try {
      await apiRequest(
        `/admin/games/${game.id}/participants/${managedParticipant.id}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            payment_status: paymentStatus,
            ...(paymentMethod ? { payment_method: paymentMethod } : {}),
          }),
        }
      );
      hapticNotification("success");
      toast("Отметка обновлена");
      setManagedId(null);
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setModalError(err?.message || "Не удалось обновить статус оплаты");
    } finally {
      setBusy(false);
    }
  };

  const currentPaymentStatus = managedParticipant?.payment_status;
  const currentPaymentMethod = managedParticipant?.payment_method;

  return (
    <section className="panel roster">
      <div className="row between wrap">
        <h2>Состав</h2>
        <div className="tabs" role="tablist" aria-label="Раздел состава">
          <button
            type="button"
            role="tab"
            aria-selected={side === "base"}
            className={`btn ${side === "base" ? "active" : "ghost"}`}
            onClick={() => setSide("base")}
          >
            Основа · {confirmed.length}
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={side === "reserve"}
            className={`btn ${side === "reserve" ? "active" : "ghost"}`}
            onClick={() => setSide("reserve")}
          >
            Резерв · {reserve.length}
          </button>
        </div>
      </div>

      {side === "reserve" ? (
        <p className="muted">
          Когда освободится место, первый игрок в очереди автоматически перейдёт
          в основу.
        </p>
      ) : null}

      {visibleSlice.map((participant, idx) => {
        const slotIndex = side === "reserve" ? reserveOffset + idx : idx;
        return (
          <MemberRow
            key={participant.id}
            participant={participant}
            index={slotIndex}
            game={game}
            canManage={canManage}
            canLinkPlayers={canLinkPlayers}
            onManageClick={(target) => {
              setModalError(null);
              setManagedId(target.id);
            }}
          />
        );
      })}

      {visibleSlice.length === 0 ? (
        <div className="quiet">Пока никого нет</div>
      ) : null}

      {side === "base" &&
      confirmed.length < game.max_players &&
      OPEN_REGISTRATION_STATUSES.has(game.status) ? (
        <div className="quiet row" style={{ justifyContent: "center" }}>
          <UserPlus
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Свободных мест — {game.max_players - confirmed.length}</span>
        </div>
      ) : null}

      <ModalSheet
        open={Boolean(managedParticipant)}
        onClose={closeManageModal}
        title={managedParticipant ? `Участник № ${managedNumber}` : undefined}
      >
        {managedParticipant ? (
          <div className="stack">
            <p className="muted">
              {managedParticipant.is_masked
                ? `Участник № ${managedNumber}`
                : managedParticipant.display_name}
            </p>

            {modalError ? (
              <p className="red" role="alert">
                {modalError}
              </p>
            ) : null}

            {isRosterEditable ? (
              <>
                <button
                  type="button"
                  className="btn primary"
                  disabled={busy}
                  onClick={() =>
                    handleMoveStatus(
                      managedParticipant.status === "confirmed"
                        ? "reserve"
                        : "confirmed"
                    )
                  }
                >
                  <Repeat2
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>
                    {managedParticipant.status === "confirmed"
                      ? "Перевести в резерв"
                      : "Перевести в основу"}
                  </span>
                </button>

                <button
                  type="button"
                  className="btn danger"
                  disabled={busy}
                  onClick={handleRemoveParticipant}
                >
                  <UserMinus
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Убрать из состава</span>
                </button>
              </>
            ) : isPaymentPhase ? (
              <>
                <button
                  type="button"
                  className={`btn ${
                    currentPaymentStatus === "not_played"
                      ? "active"
                      : "secondary"
                  }`}
                  disabled={busy}
                  onClick={() => handlePaymentOverride("not_played")}
                >
                  <UserX
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Не играл</span>
                </button>

                <button
                  type="button"
                  className={`btn ${
                    currentPaymentStatus === "pending" ||
                    currentPaymentStatus === "unpaid"
                      ? "active"
                      : "secondary"
                  }`}
                  disabled={busy}
                  onClick={() => handlePaymentOverride("pending")}
                >
                  <Clock
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Ожидает</span>
                </button>

                {game.status === "payment_collection" ? (
                  <>
                    <button
                      type="button"
                      className={`btn ${
                        currentPaymentStatus === "paid" &&
                        currentPaymentMethod === "card"
                          ? "active"
                          : "secondary"
                      }`}
                      disabled={busy}
                      onClick={() => handlePaymentOverride("paid", "card")}
                    >
                      <CreditCard
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Оплатил картой</span>
                    </button>

                    <button
                      type="button"
                      className={`btn ${
                        currentPaymentStatus === "paid" &&
                        currentPaymentMethod === "cash"
                          ? "active"
                          : "secondary"
                      }`}
                      disabled={busy}
                      onClick={() => handlePaymentOverride("paid", "cash")}
                    >
                      <Banknote
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Оплатил наличными</span>
                    </button>
                  </>
                ) : null}
              </>
            ) : null}
          </div>
        ) : null}
      </ModalSheet>
    </section>
  );
}
