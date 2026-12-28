import { useState } from "react";
import { Check, Link2, X } from "lucide-react";
import { apiRequest } from "../../api/client";
import { type ClubMember } from "../../types/domain";
import { useTelegram } from "../../hooks/useTelegram";
import { POSITION_LABELS } from "../ui/Badges";
import { ErrorState } from "../ui/Feedback";
import { formatDateTime } from "./clubs";
import { ModalSheet } from "../ui/ModalSheet";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { useToast } from "../ui/ToastContext";

export function ClubRequests({ clubId, requests, remove, showInvites }: {
  clubId: string;
  requests: ClubMember[];
  remove: (id: string) => void;
  showInvites: () => void;
}) {
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const [manageError, setManageError] = useState<string | null>(null);
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [confirmRejectRequest, setConfirmRejectRequest] =
    useState<ClubMember | null>(null);

  const handleRequestAction = async (
    membershipId: string,
    action: "approve" | "reject"
  ) => {
    setBusyRequestId(membershipId);
    setManageError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(clubId)}/requests/${encodeURIComponent(
          membershipId
        )}/${action}`,
        { method: "POST" }
      );
      hapticNotification("success");
      remove(membershipId);
      setConfirmRejectRequest(null);
      toast(
        action === "approve" ? "Игрок принят в клуб" : "Заявка отклонена"
      );
    } catch (err: unknown) {
      hapticNotification("error");
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Не удалось обработать заявку";
      setManageError(msg);
      toast(msg, "error");
    } finally {
      setBusyRequestId(null);
    }
  };

  return (
    <>
      {manageError && <ErrorState>{manageError}</ErrorState>}
      {requests.length > 0 ? (
          <div className="panel cl-stack">
            <h2>Заявки на вступление</h2>
            {requests.map((req) => {
              const busy = busyRequestId === req.id;
              return (
                <article
                  key={req.id}
                  className="cl-line cl-wrap cl-belt cl-user-mini"
                >
                  <PlayerAvatar
                    name={req.display_name}
                    avatarUrl={req.avatar_url}
                    size={40}
                  />
                  <div className="cl-fill cl-stack-sm">
                    <strong>{req.display_name || "Игрок"}</strong>
                    <div className="cl-meta cl-minor muted">
                      {POSITION_LABELS[req.player_profile?.primary_position] || "Без амплуа"}
                      {req.created_at ? (
                        <span>{formatDateTime(req.created_at)}</span>
                      ) : null}
                    </div>
                  </div>
                  <div className="cl-actions">
                    <button
                      type="button"
                      className="btn primary"
                      disabled={busy}
                      onClick={() =>
                        void handleRequestAction(req.id, "approve")
                      }
                    >
                      <Check
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Одобрить</span>
                    </button>
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={busy}
                      onClick={() => setConfirmRejectRequest(req)}
                    >
                      <X
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Отклонить</span>
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : (
          <section className="panel cl-blocked">
            <Check size={46} strokeWidth={1.85} className="i" aria-hidden="true" />
            <h2>Все заявки рассмотрены</h2>
            <p className="muted">
              Новые запросы на вступление появятся здесь.
            </p>
            <button
              type="button"
              className="btn secondary"
              onClick={showInvites}
            >
              <Link2 size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>Приглашения</span>
            </button>
          </section>
      )}
      <ModalSheet
        className="games-sheet club-sheet"
        open={Boolean(confirmRejectRequest)}
        onClose={() => {
          if (!busyRequestId) setConfirmRejectRequest(null);
        }}
        title="Отклонить заявку?"
      >
        {confirmRejectRequest ? (
          <div className="cl-stack">
            <p className="muted cl-peel">
              {confirmRejectRequest.display_name || "Игрок"} не будет добавлен
              в клуб.
            </p>
            <div className="cl-actions">
              <button
                type="button"
                className="btn danger"
                disabled={busyRequestId === confirmRejectRequest.id}
                onClick={() =>
                  void handleRequestAction(confirmRejectRequest.id, "reject")
                }
              >
                {busyRequestId === confirmRejectRequest.id
                  ? "Отклоняем..."
                  : "Отклонить"}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busyRequestId === confirmRejectRequest.id}
                onClick={() => setConfirmRejectRequest(null)}
              >
                Назад
              </button>
            </div>
          </div>
        ) : null}
      </ModalSheet>
    </>
  );
}
