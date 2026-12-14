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
  createdBy: string | null | undefined;
  coOrganizers: string[];
  participants: Participant[];
  onRefresh: () => void | Promise<void>;
}

interface CandidatePerson {
  userId: string;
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

  const participantByUserId = useMemo(() => {
    const map = new Map<string, Participant>();
    for (const p of participants) {
      if (!p.is_masked && typeof p.user_id === "string" && p.user_id.length > 0) {
        const existing = map.get(p.user_id);
        if (!existing || (existing.type !== "player" && p.type === "player")) {
          map.set(p.user_id, p);
        }
      }
    }
    return map;
  }, [participants]);

  const formatShortId = (uid: string) => `ID ${uid.slice(-6)}`;

  const resolveLabel = (uid: string | null | undefined): string => {
    if (!uid) return "Неизвестно";
    const matched = participantByUserId.get(uid);
    return matched?.display_name ? matched.display_name : formatShortId(uid);
  };

  const coOrganizerSet = useMemo(() => new Set(coOrganizers), [coOrganizers]);

  const addCandidates = useMemo(() => {
    const seen = new Set<string>();
    const list: Participant[] = [];
    for (const p of participants) {
      if (
        !p.is_masked &&
        typeof p.user_id === "string" &&
        p.user_id.length > 0 &&
        p.user_id !== createdBy &&
        !coOrganizerSet.has(p.user_id) &&
        (p.status === "confirmed" || p.status === "reserve") &&
        !seen.has(p.user_id)
      ) {
        seen.add(p.user_id);
        list.push(p);
      }
    }
    return list;
  }, [participants, createdBy, coOrganizerSet]);

  const transferCandidates = useMemo(() => {
    const map = new Map<string, CandidatePerson>();
    for (const uid of coOrganizers) {
      if (uid && uid !== createdBy) {
        map.set(uid, {
          userId: uid,
          label: resolveLabel(uid),
          isCoOrganizer: true,
        });
      }
    }
    for (const p of addCandidates) {
      const uid = p.user_id as string;
      if (!map.has(uid)) {
        map.set(uid, {
          userId: uid,
          label: p.display_name || formatShortId(uid),
          isCoOrganizer: false,
        });
      }
    }
    return Array.from(map.values());
  }, [coOrganizers, createdBy, addCandidates, participantByUserId]);

  if (!isOpen) return null;

  const isBusy = busyKey !== null;

  const handleAddCoOrganizer = async (userId: string) => {
    setError(null);
    setBusyKey(`add:${userId}`);
    try {
      await apiRequest(`/admin/games/${gameId}/co-organizers`, {
        method: "POST",
        body: JSON.stringify({ user_id: userId }),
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

  const handleRemoveCoOrganizer = async (userId: string) => {
    setError(null);
    setBusyKey(`remove:${userId}`);
    try {
      await apiRequest(`/admin/games/${gameId}/co-organizers/${userId}`, {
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
    setBusyKey(`transfer:${confirmTransferTarget.userId}`);
    try {
      await apiRequest(`/admin/games/${gameId}/transfer-ownership`, {
        method: "POST",
        body: JSON.stringify({ new_owner_user_id: confirmTransferTarget.userId }),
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
            <span className="text-[10px] font-mono text-slate-500 shrink-0">
              {formatShortId(createdBy)}
            </span>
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
              {coOrganizers.map((uid) => {
                const label = resolveLabel(uid);
                const shortId = formatShortId(uid);
                return (
                  <div
                    key={uid}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-800/60 border border-slate-700/60"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-200 truncate">{label}</p>
                      {label !== shortId && (
                        <p className="text-[10px] font-mono text-slate-500">{shortId}</p>
                      )}
                    </div>
                    <button
                      type="button"
                      onClick={() => handleRemoveCoOrganizer(uid)}
                      disabled={isBusy}
                      className="px-2.5 py-1.5 rounded-lg bg-red-500/10 hover:bg-red-500/20 border border-red-500/20 text-red-400 text-[11px] font-semibold flex items-center gap-1 transition disabled:opacity-50 shrink-0"
                      title="Убрать со-организатора"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      {busyKey === `remove:${uid}` ? "..." : "Убрать"}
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
              Нет доступных участников для назначения
            </div>
          ) : (
            <div className="space-y-2 max-h-44 overflow-y-auto pr-1">
              {addCandidates.map((p) => {
                const uid = p.user_id as string;
                const shortId = formatShortId(uid);
                return (
                  <div
                    key={uid}
                    className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950/60 border border-slate-800"
                  >
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-slate-200 truncate">
                        {p.display_name || shortId}
                      </p>
                      <p className="text-[10px] font-mono text-slate-500">{shortId}</p>
                    </div>
                    <button
                      type="button"
                      onClick={() => handleAddCoOrganizer(uid)}
                      disabled={isBusy}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold transition disabled:opacity-50 shrink-0"
                    >
                      {busyKey === `add:${uid}` ? "Добавляем..." : "+ Назначить"}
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
                  {busyKey === `transfer:${confirmTransferTarget.userId}`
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
                  key={candidate.userId}
                  className="flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-950/50 border border-slate-800"
                >
                  <div className="min-w-0">
                    <p className="text-xs font-medium text-slate-200 truncate">
                      {candidate.label}
                    </p>
                    <p className="text-[10px] text-slate-500">
                      {candidate.isCoOrganizer ? "Со-организатор" : "Участник"} · {formatShortId(candidate.userId)}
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
