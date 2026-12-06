// frontend/src/components/OrganizersModal.tsx
import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Crown, ShieldCheck, Trash2, UserPlus, Users, X } from "lucide-react";
import { apiRequest } from "../api/client";
import { Participant } from "./RosterList";
import { useTelegram } from "../hooks/useTelegram";

interface OrganizersModalProps {
  isOpen: boolean;
  onClose: () => void;
  gameId: string;
  createdBy: number | null | undefined;
  coOrganizers: number[];
  participants: Participant[];
  onRefresh: () => void | Promise<void>;
}

interface CandidatePerson {
  telegramId: number;
  label: string;
  isCoOrganizer: boolean;
}

export function OrganizersModal({
  isOpen,
  onClose,
  gameId,
  createdBy,
  coOrganizers,
  participants,
  onRefresh,
}: OrganizersModalProps) {
  const { hapticNotification } = useTelegram();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmTransferTarget, setConfirmTransferTarget] = useState<CandidatePerson | null>(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setConfirmTransferTarget(null);
    }
  }, [isOpen, gameId]);

  const participantByTelegramId = useMemo(() => {
    const map = new Map<number, Participant>();
    for (const p of participants) {
      if (typeof p.telegram_id === "number" && p.telegram_id > 0) {
        const existing = map.get(p.telegram_id);
        if (!existing || (existing.type !== "player" && p.type === "player")) {
          map.set(p.telegram_id, p);
        }
      }
    }
    return map;
  }, [participants]);

  const resolveLabel = (tgId: number | null | undefined): string => {
    if (!tgId) return "Неизвестно";
    const matched = participantByTelegramId.get(tgId);
    return matched?.display_name ? `${matched.display_name}` : `#${tgId}`;
  };

  const coOrganizerSet = useMemo(() => new Set(coOrganizers), [coOrganizers]);

  const addCandidates = useMemo(() => {
    const seen = new Set<number>();
    const list: Participant[] = [];
    for (const p of participants) {
      if (
        typeof p.telegram_id === "number" &&
        p.telegram_id > 0 &&
        p.telegram_id !== createdBy &&
        !coOrganizerSet.has(p.telegram_id) &&
        (p.status === "confirmed" || p.status === "reserve") &&
        !seen.has(p.telegram_id)
      ) {
        seen.add(p.telegram_id);
        list.push(p);
      }
    }
    return list;
  }, [participants, createdBy, coOrganizerSet]);

  const transferCandidates = useMemo(() => {
    const map = new Map<number, CandidatePerson>();
    for (const tgId of coOrganizers) {
      if (tgId !== createdBy) {
        map.set(tgId, {
          telegramId: tgId,
          label: resolveLabel(tgId),
          isCoOrganizer: true,
        });
      }
    }
    for (const p of addCandidates) {
      const tgId = p.telegram_id as number;
      if (!map.has(tgId)) {
        map.set(tgId, {
          telegramId: tgId,
          label: p.display_name || `#${tgId}`,
          isCoOrganizer: false,
        });
      }
    }
    return Array.from(map.values());
  }, [coOrganizers, createdBy, addCandidates, participantByTelegramId]);

  if (!isOpen) return null;

  const isBusy = busyKey !== null;

  const handleAddCoOrganizer = async (telegramId: number) => {
    setError(null);
    setBusyKey(`add:${telegramId}`);
    try {
      await apiRequest(`/api/admin/games/${gameId}/co-organizers`, {
        method: "POST",
        body: JSON.stringify({ telegram_id: telegramId }),
      });
      hapticNotification("success");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось добавить со-организатора");
    } finally {
      setBusyKey(null);
    }
  };

  const handleRemoveCoOrganizer = async (telegramId: number) => {
    setError(null);
    setBusyKey(`remove:${telegramId}`);
    try {
      await apiRequest(`/api/admin/games/${gameId}/co-organizers/${telegramId}`, {
        method: "DELETE",
      });
      hapticNotification("success");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось удалить со-организатора");
    } finally {
      setBusyKey(null);
    }
  };

  const handleConfirmTransfer = async () => {
    if (!confirmTransferTarget) return;
    setError(null);
    setBusyKey(`transfer:${confirmTransferTarget.telegramId}`);
    try {
      await apiRequest(`/api/admin/games/${gameId}/transfer-ownership`, {
        method: "POST",
        body: JSON.stringify({ new_owner_telegram_id: confirmTransferTarget.telegramId }),
      });
      hapticNotification("success");
      setConfirmTransferTarget(null);
      await onRefresh();
      onClose();
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось передать владение игрой");
    } finally {
      setBusyKey(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-fade-in">
      <div className="bg-slate-900 border border-slate-800 rounded-3xl max-w-md w-full p-6 shadow-2xl relative max-h-[90vh] overflow-y-auto">
        <button
          type="button"
          onClick={onClose}
          disabled={isBusy}
          className="absolute top-5 right-5 p-1.5 rounded-full bg-slate-800 text-slate-400 hover:text-white transition"
          aria-label="Закрыть"
        >
          <X className="w-4 h-4" />
        </button>

        <h3 className="text-base font-bold text-white mb-1 flex items-center gap-2 pr-8">
          <Users className="w-5 h-5 text-emerald-400 shrink-0" />
          Организаторы матча
        </h3>
        <p className="text-xs text-slate-400 mb-4">
          Со-организаторы могут управлять составом, запуском игры и сбором оплат.
        </p>

        {error && (
          <div className="mb-4 p-3 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
            {error}
          </div>
        )}

        {/* Current Owner */}
        <div className="mb-4 p-3 rounded-2xl bg-slate-950/60 border border-slate-800 flex items-center justify-between">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="p-1.5 rounded-lg bg-amber-500/10 text-amber-400 shrink-0">
              <Crown className="w-4 h-4" />
            </div>
            <div className="truncate">
              <p className="text-[10px] uppercase tracking-wider text-slate-400 font-semibold">
                Владелец
              </p>
              <p className="text-xs font-bold text-white truncate">
                {resolveLabel(createdBy)}
              </p>
            </div>
          </div>
          {createdBy && (
            <span className="text-[10px] font-mono text-slate-500 shrink-0">#{createdBy}</span>
          )}
        </div>

        {/* Current Co-organizers */}
        <div className="mb-5">
          <p className="text-xs font-semibold text-slate-300 mb-2 flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
            Со-организаторы ({coOrganizers.length})
          </p>

          {coOrganizers.length === 0 ? (
            <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-800 text-xs text-slate-500 text-center">
              Со-организаторы ещё не назначены
            </div>
          ) : (
            <div className="space-y-2">
              {coOrganizers.map((tgId) => {
                const label = resolveLabel(tgId);
                return (
                  <div
                    key={tgId}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/60"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-200 truncate">{label}</p>
                      {label !== `#${tgId}` && (
                        <p className="text-[10px] font-mono text-slate-500">#{tgId}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveCoOrganizer(tgId)}
                      disabled={isBusy}
                      className="px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 text-[11px] font-semibold flex items-center gap-1 transition disabled:opacity-50 shrink-0"
                      title="Убрать со-организатора"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {busyKey === `remove:${tgId}` ? "..." : "Убрать"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Candidate Participants to Add */}
        <div className="mb-5">
          <p className="text-xs font-semibold text-slate-300 mb-2 flex items-center gap-1.5">
            <UserPlus className="w-3.5 h-3.5 text-sky-400" />
            Добавить из участников
          </p>

          {addCandidates.length === 0 ? (
            <div className="p-3 rounded-xl bg-slate-800/40 border border-slate-800 text-xs text-slate-500 text-center">
              Нет доступных участников с Telegram-профилем
            </div>
          ) : (
            <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
              {addCandidates.map((p) => {
                const tgId = p.telegram_id as number;
                return (
                  <div
                    key={tgId}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-200 truncate">
                        {p.display_name || `#${tgId}`}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500">#{tgId}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddCoOrganizer(tgId)}
                      disabled={isBusy}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold transition disabled:opacity-50 shrink-0"
                    >
                      {busyKey === `add:${tgId}` ? "Добавляем..." : "+ Назначить"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Transfer Ownership Flow */}
        <div className="pt-4 border-t border-slate-800">
          <p className="text-xs font-semibold text-amber-300 mb-2 flex items-center gap-1.5">
            <ArrowRightLeft className="w-3.5 h-3.5" />
            Передать владение
          </p>

          {confirmTransferTarget ? (
            <div className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 space-y-3">
              <p className="text-xs text-amber-200 leading-relaxed">
                Передать права владельца игры пользователю{" "}
                <strong className="text-white">{confirmTransferTarget.label}</strong>? Вы останетесь со-организатором, но больше не сможете управлять списком организаторов.
              </p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => setConfirmTransferTarget(null)}
                  disabled={isBusy}
                  className="py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold hover:text-white transition"
                >
                  Отмена
                </button>
                <button
                  type="button"
                  onClick={handleConfirmTransfer}
                  disabled={isBusy}
                  className="py-2 rounded-xl bg-amber-500 hover:bg-amber-400 disabled:opacity-50 text-slate-950 text-xs font-bold transition"
                >
                  {busyKey === `transfer:${confirmTransferTarget.telegramId}`
                    ? "Передаём..."
                    : "Подтвердить"}
                </button>
              </div>
            </div>
          ) : transferCandidates.length === 0 ? (
            <p className="text-[11px] text-slate-500">
              Чтобы передать владение, в матче должен быть хотя бы один со-организатор или записанный участник.
            </p>
          ) : (
            <div className="space-y-2 max-h-36 overflow-y-auto pr-1">
              {transferCandidates.map((candidate) => (
                <div
                  key={candidate.telegramId}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950/50 border border-slate-800"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-200 truncate">
                      {candidate.label}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {candidate.isCoOrganizer ? "Со-организатор" : "Участник"} · #{candidate.telegramId}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={() => setConfirmTransferTarget(candidate)}
                    disabled={isBusy}
                    className="px-2.5 py-1.5 rounded-lg bg-amber-500/10 hover:bg-amber-500/20 border border-amber-500/30 text-amber-300 text-[11px] font-semibold transition disabled:opacity-50 shrink-0"
                  >
                    Передать владение
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
