// frontend/src/components/OrganizersModal.tsx
import { useEffect, useMemo, useState } from "react";
import { ArrowRightLeft, Crown, Plus, Trash2 } from "lucide-react";
import { apiRequest } from "../api/client";
import { useTelegram } from "../hooks/useTelegram";
import type { GameParticipant } from "../types/domain";
import type { CoOrganizerCapacity } from "../utils/organizers";
import { RoleBadge } from "./ui/Badges";
import { ModalSheet } from "./ui/ModalSheet";
import { PlayerAvatar } from "./ui/PlayerAvatar";
import { useToast } from "./ui/ToastContext";

export interface OrganizersModalProps {
  isOpen: boolean;
  onClose: () => void;
  gameId: string;
  createdBy: string | null | undefined;
  coOrganizers: string[];
  capacity: CoOrganizerCapacity;
  participants: GameParticipant[];
  onRefresh: () => void | Promise<void>;
}

interface CandidatePerson {
  userId: string;
  label: string;
  avatarUrl: string | null;
  isCoOrganizer: boolean;
}

export function OrganizersModal({
  isOpen,
  onClose,
  gameId,
  createdBy,
  coOrganizers,
  capacity,
  participants,
  onRefresh,
}: OrganizersModalProps) {
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [confirmTransferTarget, setConfirmTransferTarget] =
    useState<CandidatePerson | null>(null);

  useEffect(() => {
    if (isOpen) {
      setError(null);
      setConfirmTransferTarget(null);
    }
  }, [isOpen, gameId]);

  const participantByUserId = useMemo(() => {
    const map = new Map<string, GameParticipant>();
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

  const resolveAvatar = (uid: string | null | undefined): string | null => {
    if (!uid) return null;
    return participantByUserId.get(uid)?.avatar_url ?? null;
  };

  const coOrganizerSet = useMemo(() => new Set(coOrganizers), [coOrganizers]);

  const addCandidates = useMemo(() => {
    const seen = new Set<string>();
    const list: GameParticipant[] = [];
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
          avatarUrl: resolveAvatar(uid),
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
          avatarUrl: p.avatar_url ?? null,
          isCoOrganizer: false,
        });
      }
    }
    return Array.from(map.values());
  }, [coOrganizers, createdBy, addCandidates, participantByUserId]);

  const isBusy = busyKey !== null;

  const handleAddCoOrganizer = async (userId: string) => {
    if (!capacity.canAdd || isBusy) return;
    setError(null);
    setBusyKey(`add:${userId}`);
    try {
      await apiRequest(`/admin/games/${gameId}/co-organizers`, {
        method: "POST",
        body: JSON.stringify({ user_id: userId }),
      });
      hapticNotification("success");
      toast("Соорганизатор назначен");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось добавить соорганизатора");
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
      toast("Соорганизатор удалён");
      await onRefresh();
    } catch (err: any) {
      hapticNotification("error");
      setError(err?.message || "Не удалось удалить соорганизатора");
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
        body: JSON.stringify({
          new_owner_user_id: confirmTransferTarget.userId,
        }),
      });
      hapticNotification("success");
      toast("Права владельца переданы");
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
    <ModalSheet
      open={isOpen}
      onClose={() => {
        if (!isBusy) onClose();
      }}
      title={`Соорганизаторы · ${capacity.label}`}
    >
      <p className="muted">
        Могут управлять этой игрой и отмечать оплату. Назначать других
        организаторов может только владелец.
      </p>

      {error ? (
        <p className="red" role="alert">
          {error}
        </p>
      ) : null}

      <div className="panel row between">
        <div className="row">
          <Crown
            size={20}
            strokeWidth={1.85}
            className="i gold"
            aria-hidden="true"
          />
          <div>
            <b>{resolveLabel(createdBy)}</b>
            {createdBy ? (
              <small className="muted" style={{ display: "block" }}>
                {formatShortId(createdBy)}
              </small>
            ) : null}
          </div>
        </div>
        <RoleBadge role="owner" />
      </div>

      <div className="stack">
        <h3>Назначенные ({capacity.label})</h3>
        {coOrganizers.length === 0 ? (
          <div className="quiet">Соорганизаторы ещё не назначены</div>
        ) : (
          coOrganizers.map((uid) => {
            const label = resolveLabel(uid);
            const shortId = formatShortId(uid);
            return (
              <div key={uid} className="row">
                <PlayerAvatar
                  name={label}
                  avatarUrl={resolveAvatar(uid)}
                  size={33}
                />
                <div>
                  <b>{label}</b>
                  {label !== shortId ? (
                    <small className="muted" style={{ display: "block" }}>
                      {shortId}
                    </small>
                  ) : null}
                </div>
                <span className="right">
                  <button
                    type="button"
                    className="ib"
                    aria-label={`Убрать соорганизатора ${label}`}
                    title="Убрать"
                    disabled={isBusy}
                    onClick={() => handleRemoveCoOrganizer(uid)}
                  >
                    <Trash2
                      size={20}
                      strokeWidth={1.85}
                      className="i red"
                      aria-hidden="true"
                    />
                  </button>
                </span>
              </div>
            );
          })
        )}
      </div>

      {capacity.canAdd ? (
        <div className="stack">
          <h3>Добавить из участников</h3>
          {addCandidates.length === 0 ? (
            <div className="quiet">Нет доступных участников для назначения</div>
          ) : (
            addCandidates.map((p) => {
              const uid = p.user_id as string;
              const shortId = formatShortId(uid);
              const label = p.display_name || shortId;
              return (
                <div key={uid} className="row">
                  <PlayerAvatar
                    name={label}
                    avatarUrl={p.avatar_url}
                    size={33}
                  />
                  <b>{label}</b>
                  <span className="right">
                    <button
                      type="button"
                      className="ib"
                      aria-label={`Назначить ${label} соорганизатором`}
                      title="Назначить"
                      disabled={isBusy}
                      onClick={() => handleAddCoOrganizer(uid)}
                    >
                      <Plus
                        size={20}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                    </button>
                  </span>
                </div>
              );
            })
          )}
        </div>
      ) : (
        <p className="quiet">{capacity.reason}</p>
      )}

      <div className="stack">
        <div className="row tiny">
          <ArrowRightLeft
            size={18}
            strokeWidth={1.85}
            className="i gold"
            aria-hidden="true"
          />
          <h3>Передать владение</h3>
        </div>

        {confirmTransferTarget ? (
          <div className="panel stack">
            <p>
              Передать права владельца игры пользователю{" "}
              <b>{confirmTransferTarget.label}</b>? Прежний владелец станет
              соорганизатором, только если после передачи будет свободное место.
            </p>
            <div className="grid2">
              <button
                type="button"
                className="btn ghost"
                disabled={isBusy}
                onClick={() => setConfirmTransferTarget(null)}
              >
                Отмена
              </button>
              <button
                type="button"
                className="btn danger"
                disabled={isBusy}
                onClick={handleConfirmTransfer}
              >
                {busyKey === `transfer:${confirmTransferTarget.userId}`
                  ? "Передаём..."
                  : "Подтвердить"}
              </button>
            </div>
          </div>
        ) : transferCandidates.length === 0 ? (
          <p className="muted">
            Чтобы передать владение, в матче должен быть хотя бы один
            соорганизатор или записанный участник.
          </p>
        ) : (
          transferCandidates.map((candidate) => (
            <div key={candidate.userId} className="row between wrap">
              <div className="row">
                <PlayerAvatar
                  name={candidate.label}
                  avatarUrl={candidate.avatarUrl}
                  size={33}
                />
                <div>
                  <b>{candidate.label}</b>
                  <small className="muted" style={{ display: "block" }}>
                    {candidate.isCoOrganizer ? "Соорганизатор" : "Участник"}
                  </small>
                </div>
              </div>
              <button
                type="button"
                className="btn secondary"
                disabled={isBusy}
                onClick={() => setConfirmTransferTarget(candidate)}
              >
                Передать
              </button>
            </div>
          ))
        )}
      </div>
    </ModalSheet>
  );
}
