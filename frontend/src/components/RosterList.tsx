// frontend/src/components/RosterList.tsx
import { Link } from "react-router-dom";
import type { PositionCode } from "../types/domain";
import { PositionBadges } from "./PositionBadges";

export interface Participant {
  id: string;
  user_id?: string | null;
  added_by_user_id?: string | null;
  display_name: string;
  is_masked?: boolean;
  primary_position?: PositionCode | null;
  secondary_positions?: PositionCode[];
  avatar_url?: string | null;
  type: "player" | "friend" | "guest";
  status: "confirmed" | "reserve" | "declined" | "removed";
  position: number;
  payment_status?: "paid" | "not_played" | "unpaid" | "pending";
  payment_method?: "card" | "cash" | null;
  payment_amount?: number | null;
  confirmed_by_user?: boolean;
  confirmed_by_admin?: boolean;
}

function getPaymentBadge(p: Participant): { label: string; className: string } {
  if (p.payment_status === "paid") {
    const amountPart = p.payment_amount != null ? ` ${p.payment_amount} грн` : "";
    const icon = p.payment_method === "cash" ? "💸" : p.payment_method === "card" ? "💳" : "✅";
    return {
      label: `${icon}${amountPart || " Оплачено"}`,
      className: "bg-emerald-500/10 text-emerald-400 border border-emerald-500/20",
    };
  }
  if (p.payment_status === "not_played") {
    return {
      label: "Не играл",
      className: "bg-slate-700 text-slate-400",
    };
  }
  return {
    label: "Ожидает",
    className: "bg-amber-500/10 text-amber-400 border border-amber-500/20",
  };
}

interface RosterListProps {
  participants: Participant[];
  maxPlayers: number;
  showPayments?: boolean;
  onParticipantAction?: (p: Participant, action: string) => void;
  isAdmin?: boolean;
  canLinkPlayers?: boolean;
}

function ParticipantName({
  participant,
  canLinkPlayers,
  muted,
}: {
  participant: Participant;
  canLinkPlayers: boolean;
  muted?: boolean;
}) {
  if (participant.is_masked) {
    return (
      <span className="text-slate-500 font-medium">
        {participant.display_name || "Игрок"}
      </span>
    );
  }

  const nameContent = (
    <span className={muted ? "text-slate-300" : "text-slate-200"}>{participant.display_name}</span>
  );

  return (
    <>
      {canLinkPlayers && participant.user_id ? (
        <Link
          to={`/cabinet/players/${participant.user_id}`}
          className="hover:text-emerald-300 underline decoration-slate-700 hover:decoration-emerald-400 transition"
        >
          {nameContent}
        </Link>
      ) : (
        nameContent
      )}
      {(participant.type === "friend" || participant.type === "guest") && (
        <span className="text-[10px] px-1.5 py-0.2 rounded bg-indigo-500/10 text-indigo-400 border border-indigo-500/20 inline-flex items-center gap-0.5 shrink-0">
          <span>👥</span> друг
        </span>
      )}
    </>
  );
}

export function RosterList({
  participants,
  maxPlayers = 15,
  showPayments = false,
  onParticipantAction,
  isAdmin = false,
  canLinkPlayers = true,
}: RosterListProps) {
  const confirmed = participants.filter((p) => p.status === "confirmed");
  const reserve = participants.filter((p) => p.status === "reserve");

  const renderRow = (p: Participant, idx: number, isReserve: boolean) => (
    <div
      key={p.id}
      className={`flex items-center justify-between p-2.5 rounded-xl border transition ${
        isReserve
          ? "bg-slate-900/40 border-slate-800/60"
          : "bg-slate-900/60 border-slate-800/80 hover:border-slate-700/80"
      }`}
    >
      <div className="flex items-center gap-2.5 overflow-hidden min-w-0">
        <span
          className={`w-5 h-5 rounded-md font-mono text-xs flex items-center justify-center font-bold shrink-0 ${
            isReserve ? "bg-amber-500/10 text-amber-400" : "bg-emerald-500/10 text-emerald-400"
          }`}
        >
          {idx + 1}
        </span>
        <div className="truncate min-w-0">
          <p className="text-xs font-semibold truncate flex items-center gap-1.5">
            <ParticipantName participant={p} canLinkPlayers={canLinkPlayers} muted={isReserve} />
          </p>
          {!p.is_masked && (p.primary_position || (p.secondary_positions && p.secondary_positions.length > 0)) && (
            <div className="mt-0.5 truncate">
              <PositionBadges
                primaryPosition={p.primary_position}
                secondaryPositions={p.secondary_positions}
                variant="inline"
                className="text-[10px]"
              />
            </div>
          )}
        </div>
      </div>

      <div className="flex items-center gap-1.5 shrink-0 ml-2">
        {showPayments && (() => {
          const badge = getPaymentBadge(p);
          return (
            <span
              className={`text-[10px] px-2 py-0.5 rounded-full font-medium flex items-center gap-1 ${badge.className}`}
            >
              {badge.label}
            </span>
          );
        })()}

        {isAdmin && onParticipantAction && (
          <button
            onClick={() => onParticipantAction(p, isReserve ? "toggle_confirmed" : "toggle_reserve")}
            title={isReserve ? "Переместить в основу" : "Переместить в резерв"}
            className={`text-[10px] p-1 text-slate-400 ${
              isReserve ? "hover:text-emerald-400" : "hover:text-amber-400"
            }`}
          >
            {isReserve ? "⬆" : "⬇"}
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="space-y-6">
      {/* Confirmed Roster */}
      <div className="bg-slate-800/40 rounded-2xl p-4 border border-slate-800">
        <div className="flex items-center justify-between mb-3">
          <h3 className="text-sm font-bold text-slate-200 flex items-center gap-2">
            <span className="w-2 h-2 rounded-full bg-emerald-400"></span>
            Основной состав ({confirmed.length}/{maxPlayers})
          </h3>
          <span className="text-xs text-slate-400 font-medium">№ 1 — {maxPlayers}</span>
        </div>

        {confirmed.length === 0 ? (
          <p className="text-xs text-slate-500 py-3 text-center">Пока никто не записался. Будь первым!</p>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {confirmed.map((p, idx) => renderRow(p, idx, false))}
          </div>
        )}
      </div>

      {/* Reserve Roster */}
      {reserve.length > 0 && (
        <div className="bg-slate-800/40 rounded-2xl p-4 border border-slate-800">
          <div className="flex items-center justify-between mb-3">
            <h3 className="text-sm font-bold text-slate-300 flex items-center gap-2">
              <span className="w-2 h-2 rounded-full bg-amber-400"></span>
              Лист ожидания / Резерв ({reserve.length})
            </h3>
            <span className="text-xs text-slate-500">Авто-перевод при освобождении мест</span>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
            {reserve.map((p, idx) => renderRow(p, idx, true))}
          </div>
        </div>
      )}
    </div>
  );
}
