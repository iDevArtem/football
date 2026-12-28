import { useState, useId, type FormEvent } from "react";
import { Copy, Link2, Plus } from "lucide-react";
import { apiRequest } from "../../api/client";
import { type ClubInvite, type ClubRole } from "../../types/domain";
import { useAppConfig } from "../../hooks/useAppConfig";
import { useTelegram } from "../../hooks/useTelegram";
import { RoleBadge } from "../ui/Badges";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { copyToClipboard } from "../../utils/clipboard";
import { ClubRoles } from "./ClubRoles";
import { formatDateTime } from "./clubs";
import { useClubData } from "./useClubData";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";

export function ClubInvites({ clubId, isOwner }: { clubId: string; isOwner: boolean }) {
  const { limits } = useAppConfig();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const inviteIdPrefix = useId();
  const feed = useClubData<ClubInvite[]>("/clubs/" + encodeURIComponent(clubId) + "/invites");
  const { data: invites = [], setData: setInvites } = feed;
  const [manageError, setManageError] = useState<string | null>(null);
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteRoles, setInviteRoles] = useState<ClubRole[]>(["player"]);
  const [inviteMaxUses, setInviteMaxUses] = useState("");
  const [inviteExpiryDays, setInviteExpiryDays] = useState("7");
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [inviteModalError, setInviteModalError] = useState<string | null>(null);
  const [confirmRevokeInvite, setConfirmRevokeInvite] =
    useState<ClubInvite | null>(null);
  const [revokingInviteId, setRevokingInviteId] = useState<string | null>(null);

  const openCreateInviteModal = () => {
    setInviteRoles(["player"]);
    setInviteMaxUses("5");
    setInviteExpiryDays("7");
    setInviteModalError(null);
    setInviteModalOpen(true);
  };

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();

    if (inviteRoles.length === 0) {
      setInviteModalError("Выберите хотя бы одну роль");
      return;
    }

    const trimmedMaxUses = inviteMaxUses.trim();
    let parsedMaxUses: number | null = null;
    if (trimmedMaxUses) {
      if (!limits) {
        setInviteModalError("Не удалось загрузить ограничения для приглашений");
        return;
      }
      parsedMaxUses = Number(trimmedMaxUses);
      if (!Number.isInteger(parsedMaxUses) || parsedMaxUses < limits.min_invite_uses) {
        setInviteModalError(`Лимит входов должен быть целым числом от ${limits.min_invite_uses}`);
        return;
      }
    }

    let expiresAt: string | null = null;
    if (inviteExpiryDays !== "none") {
      const days = Number(inviteExpiryDays);
      if (days > 0) {
        expiresAt = new Date(
          Date.now() + days * 24 * 60 * 60 * 1000
        ).toISOString();
      }
    }

    setCreatingInvite(true);
    setInviteModalError(null);
    try {
      const created = await apiRequest<ClubInvite>(
        `/clubs/${encodeURIComponent(clubId)}/invites`,
        {
          method: "POST",
          body: JSON.stringify({
            default_roles: inviteRoles,
            max_uses: parsedMaxUses,
            expires_at: expiresAt,
          }),
        }
      );
      setInvites((prev) => [created, ...prev]);
      setInviteModalOpen(false);
      hapticNotification("success");
      toast("Приглашение создано");
    } catch (err: unknown) {
      hapticNotification("error");
      setInviteModalError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось создать приглашение"
      );
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyInvite = async (invite: ClubInvite) => {
    const url = `${window.location.origin}/invite/${invite.token}`;
    const ok = await copyToClipboard(url);
    if (ok) {
      toast("Ссылка скопирована");
    } else {
      toast("Не удалось скопировать ссылку", "error");
    }
  };

  const handleRevokeInvite = async () => {
    if (!confirmRevokeInvite) return;
    const inviteId = confirmRevokeInvite.id;
    setRevokingInviteId(inviteId);
    setManageError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(clubId)}/invites/${encodeURIComponent(
          inviteId
        )}`,
        { method: "DELETE" }
      );
      setInvites((prev) => prev.filter((inv) => inv.id !== inviteId));
      setConfirmRevokeInvite(null);
      hapticNotification("success");
      toast("Приглашение отозвано");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Не удалось отозвать приглашение";
      setManageError(msg);
      toast(msg, "error");
    } finally {
      setRevokingInviteId(null);
    }
  };

  if (feed.loading) return <LoadingState>Загружаем приглашения…</LoadingState>;
  if (feed.error) return <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>;
  return (
    <>
      {manageError && <ErrorState>{manageError}</ErrorState>}
      <div className="panel cl-stack">
        <div className="cl-line cl-split cl-wrap">
          <h2>Приглашения</h2>
          <button
            type="button"
            className="btn primary"
            onClick={openCreateInviteModal}
          >
            <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
            <span>Создать ссылку</span>
          </button>
        </div>
        <p className="muted cl-minor">
          После принятия приглашения участник сразу получит выбранные
          роли.
        </p>

        {invites.length === 0 ? (
          <p className="cl-note">Нет активных приглашений.</p>
        ) : (
          invites.map((inv) => {
            const fullUrl = `${window.location.origin}/invite/${inv.token}`;
            const isRevoking = revokingInviteId === inv.id;
            return (
              <div key={inv.id} className="cl-stack-sm cl-belt">
                <div className="cl-line cl-split cl-wrap">
                  <div className="cl-roles">
                    {inv.default_roles.map((r) => (
                      <RoleBadge key={r} role={r} />
                    ))}
                  </div>
                  <span className="cl-minor muted">
                    {inv.uses_count}
                    {inv.max_uses != null
                      ? ` из ${inv.max_uses} приняты`
                      : " приняты (без лимита)"}
                  </span>
                </div>
                <div className="cl-fine cl-peel">
                  <code>{fullUrl}</code>
                </div>
                <div className="cl-line cl-split cl-wrap">
                  <span className="cl-minor muted">
                    {inv.expires_at
                      ? `Срок действия · до ${formatDateTime(inv.expires_at)}`
                      : "Бессрочная ссылка"}
                  </span>
                  <div className="cl-actions">
                    <button
                      type="button"
                      className="btn secondary"
                      onClick={() => void handleCopyInvite(inv)}
                    >
                      <Copy
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Копировать</span>
                    </button>
                    <button
                      type="button"
                      className="btn ghost"
                      disabled={isRevoking}
                      onClick={() => setConfirmRevokeInvite(inv)}
                    >
                      Отозвать
                    </button>
                  </div>
                </div>
              </div>
            );
          })
        )}
      </div>
      <ModalSheet
        className="games-sheet club-sheet"
        open={inviteModalOpen}
        onClose={() => {
          if (!creatingInvite) setInviteModalOpen(false);
        }}
        title="Создать приглашение"
      >
        <form onSubmit={handleCreateInvite}>
          <ClubRoles roles={inviteRoles} change={setInviteRoles} owner={isOwner} busy={creatingInvite} />

          <div className="cl-pair">
            <label className="cl-field" htmlFor={`${inviteIdPrefix}-limit`}>
              <span>Лимит входов</span>
              <input
                id={`${inviteIdPrefix}-limit`}
                name="max_uses"
                type="number"
                min={limits?.min_invite_uses}
                step={1}
                value={inviteMaxUses}
                onChange={(e) => setInviteMaxUses(e.target.value)}
                placeholder="Без лимита"
                disabled={creatingInvite}
              />
            </label>

            <label className="cl-field" htmlFor={`${inviteIdPrefix}-days`}>
              <span>Срок действия</span>
              <select
                id={`${inviteIdPrefix}-days`}
                name="expiry_days"
                value={inviteExpiryDays}
                onChange={(e) => setInviteExpiryDays(e.target.value)}
                disabled={creatingInvite}
              >
                <option value="1">1 дн.</option>
                <option value="3">3 дн.</option>
                <option value="7">7 дн.</option>
                <option value="14">14 дн.</option>
                <option value="30">30 дн.</option>
                <option value="none">Бессрочно</option>
              </select>
            </label>
          </div>

          <p className="cl-note">
            Любой, у кого есть ссылка, сможет вступить в клуб без заявки. Доступ
            можно отозвать.
          </p>

          {inviteModalError ? (
            <p className="red" role="alert">
              {inviteModalError}
            </p>
          ) : null}

          <div className="cl-actions">
            <button
              type="submit"
              className="btn primary"
              disabled={creatingInvite}
            >
              <Link2 size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>{creatingInvite ? "Создаём..." : "Создать ссылку"}</span>
            </button>
            <button
              type="button"
              className="btn ghost"
              disabled={creatingInvite}
              onClick={() => setInviteModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </form>
      </ModalSheet>

      {/* Revoke Invite Confirmation Modal */}
      <ModalSheet
        className="games-sheet club-sheet"
        open={Boolean(confirmRevokeInvite)}
        onClose={() => {
          if (!revokingInviteId) setConfirmRevokeInvite(null);
        }}
        title="Отозвать приглашение?"
      >
        {confirmRevokeInvite ? (
          <div className="cl-stack">
            <p className="muted cl-peel">
              Ссылка перестанет действовать. Участники, которые уже вступили,
              останутся в клубе.
            </p>
            <div className="cl-actions">
              <button
                type="button"
                className="btn danger"
                disabled={revokingInviteId === confirmRevokeInvite.id}
                onClick={() => void handleRevokeInvite()}
              >
                {revokingInviteId === confirmRevokeInvite.id
                  ? "Отзываем..."
                  : "Отозвать"}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={revokingInviteId === confirmRevokeInvite.id}
                onClick={() => setConfirmRevokeInvite(null)}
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
