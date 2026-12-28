import { useState, useMemo } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Ban, Check, Ellipsis, LogOut, Search, UserMinus, UserRound, Users } from "lucide-react";
import { apiRequest } from "../../api/client";
import { type ClubDetail, type ClubMember, type ClubRole } from "../../types/domain";
import { useAuth } from "../../hooks/useAuth";
import { useTelegram } from "../../hooks/useTelegram";
import { CLUB_ROLE_LABELS, POSITION_LABELS, RoleBadge } from "../ui/Badges";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { ClubRoles } from "./ClubRoles";
import { canEditMember } from "./clubs";
import { useClubData } from "./useClubData";
import { ModalSheet } from "../ui/ModalSheet";
import { EmptyState } from "../ui/EmptyState";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { useToast } from "../ui/ToastContext";

type MemberActionStep = "edit" | "remove" | "ban" | "leave";

export function ClubMembers({ club, isOwner, canManageClub, loadClub, memberSearch, setMemberSearch }: {
  club: ClubDetail;
  isOwner: boolean;
  canManageClub: boolean;
  loadClub: () => Promise<void>;
  memberSearch: string;
  setMemberSearch: (value: string) => void;
}) {
  const clubId = club.id;
  const { user } = useAuth();
  const navigate = useNavigate();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const path = "/clubs/" + encodeURIComponent(clubId) + "/members";
  const active = useClubData<ClubMember[]>(path);
  const banned = useClubData<ClubMember[]>(canManageClub ? path + "?status=banned" : null);
  const { data: members = [], setData: setMembers } = active;
  const { data: bannedMembers = [], setData: setBannedMembers } = banned;
  const [membersError, setMembersError] = useState<string | null>(null);
  const [unbanningUserId, setUnbanningUserId] = useState<string | null>(null);

  // Member management modal
  const [editingMember, setEditingMember] = useState<ClubMember | null>(null);
  const [memberActionStep, setMemberActionStep] =
    useState<MemberActionStep>("edit");
  const [draftRoles, setDraftRoles] = useState<ClubRole[]>([]);
  const [memberModalBusy, setMemberModalBusy] = useState(false);
  const [memberModalError, setMemberModalError] = useState<string | null>(null);

  const filteredMembers = useMemo(() => {
    const q = memberSearch.trim().toLowerCase();
    if (!q) return members;

    return members.filter((m) => {
      const primaryPos = m.player_profile?.primary_position;
      const secondary = m.player_profile?.secondary_positions || [];
      const posTexts = [
        primaryPos || "",
        primaryPos ? POSITION_LABELS[primaryPos] : "",
        ...secondary.flatMap((p) => [p, POSITION_LABELS[p] || ""]),
      ];
      const roleTexts = m.roles.flatMap((r) => [r, CLUB_ROLE_LABELS[r] || ""]);
      const haystack = [
        m.display_name || "",
        ...posTexts,
        ...roleTexts,
        m.coach_profile?.specialization || "",
      ]
        .join(" ")
        .toLowerCase();
      return haystack.includes(q);
    });
  }, [members, memberSearch]);

  const openMemberModal = (member: ClubMember) => {
    setEditingMember(member);
    setMemberActionStep("edit");
    setDraftRoles([...member.roles]);
    setMemberModalError(null);
  };

  const closeMemberModal = () => {
    if (memberModalBusy) return;
    setEditingMember(null);
    setMemberModalError(null);
  };

  const handleSaveMemberRoles = async () => {
    if (!editingMember) return;
    if (draftRoles.length === 0) {
      setMemberModalError("Выберите хотя бы одну роль");
      return;
    }

    setMemberModalBusy(true);
    setMemberModalError(null);
    try {
      const updated = await apiRequest<ClubMember>(
        `/clubs/${encodeURIComponent(clubId)}/members/${encodeURIComponent(
          editingMember.user_id
        )}`,
        {
          method: "PATCH",
          body: JSON.stringify({ roles: draftRoles }),
        }
      );
      setMembers((prev) =>
        prev.map((m) => (m.user_id === updated.user_id ? updated : m))
      );
      setEditingMember(null);
      hapticNotification("success");
      toast("Роли сохранены");
      if (editingMember.user_id === user?.id) {
        await loadClub();
      }
    } catch (err: unknown) {
      hapticNotification("error");
      setMemberModalError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось обновить роли участника"
      );
    } finally {
      setMemberModalBusy(false);
    }
  };

  const handleRemoveOrBanMember = async (ban: boolean) => {
    if (!editingMember) return;
    setMemberModalBusy(true);
    setMemberModalError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(clubId)}/members/${encodeURIComponent(
          editingMember.user_id
        )}${ban ? "?ban=true" : ""}`,
        { method: "DELETE" }
      );
      hapticNotification("success");

      const removedIsSelf = editingMember.user_id === user?.id;
      setEditingMember(null);

      if (removedIsSelf && !user?.is_super_admin) {
        toast("Вы покинули клуб");
        navigate("/cabinet/clubs", { replace: true });
        return;
      }

      setMembers((prev) =>
        prev.filter((m) => m.user_id !== editingMember.user_id)
      );
      if (ban && canManageClub) {
        setBannedMembers((prev) => [
          { ...editingMember, status: "banned", roles: [] },
          ...prev.filter((b) => b.user_id !== editingMember.user_id),
        ]);
      }
      toast(
        removedIsSelf
          ? "Вы покинули клуб"
          : ban
            ? "Игрок заблокирован"
            : "Игрок удалён"
      );
      await loadClub();
    } catch (err: unknown) {
      hapticNotification("error");
      setMemberModalError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось выполнить действие"
      );
    } finally {
      setMemberModalBusy(false);
    }
  };

  const handleUnbanMember = async (member: ClubMember) => {
    setUnbanningUserId(member.user_id);
    setMembersError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(clubId)}/members/${encodeURIComponent(
          member.user_id
        )}/unban`,
        { method: "POST" }
      );
      setBannedMembers((prev) =>
        prev.filter((m) => m.user_id !== member.user_id)
      );
      hapticNotification("success");
      toast("Игрок разблокирован");
    } catch (err: unknown) {
      hapticNotification("error");
      const msg =
        err instanceof Error && err.message
          ? err.message
          : "Не удалось разблокировать игрока";
      setMembersError(msg);
      toast(msg, "error");
    } finally {
      setUnbanningUserId(null);
    }
  };

  const editingIsSelf = editingMember?.user_id === user?.id;
  const editingCanEditRoles = editingMember && canEditMember(isOwner, canManageClub, editingMember.roles);
  const editingCanRemoveOther = !editingIsSelf && editingCanEditRoles;
  if (active.loading || banned.loading) return <LoadingState>Загружаем участников клуба…</LoadingState>;

  return (
    <>
      <div className="cl-stack">
        {active.error && <ErrorState retry={active.refresh}>{active.error}</ErrorState>}
        {banned.error && <ErrorState retry={banned.refresh}>{banned.error}</ErrorState>}
        {membersError && <ErrorState>{membersError}</ErrorState>}
        {active.data && (
          <>
            <div className="cl-line cl-split cl-header cl-wrap">
              <h2>
                Состав <span className="cl-count">{members.length}</span>
              </h2>
              <label className="cl-search">
                <Search size={20} strokeWidth={1.85} className="i" aria-hidden="true" />
                <input
                  type="search"
                  value={memberSearch}
                  onChange={(e) => setMemberSearch(e.target.value)}
                  placeholder="Имя, позиция, роль"
                  aria-label="Поиск участника"
                />
              </label>
            </div>

            {members.length === 0 ? (
              <EmptyState
                icon={Users}
                title="Участников пока нет"
                description="В клубе пока нет активных участников."
              />
            ) : filteredMembers.length === 0 ? (
              <p className="muted" role="status">
                Нет совпадений. Попробуйте другое имя или амплуа.
              </p>
            ) : (
              <div className="cl-member-grid">
                {filteredMembers.map((member) => {
                  const isSelf = member.user_id === user?.id;
                const canOpenMenu = isSelf || canEditMember(isOwner, canManageClub, member.roles);
                  const primaryPosition =
                    member.player_profile?.primary_position;
                  const profileHref = isSelf
                    ? "/cabinet/profile"
                    : `/cabinet/players/${member.user_id}`;

                  return (
                    <article key={member.id} className="panel cl-tile">
                      <div className="cl-line">
                        <Link to={profileHref} className="cl-person">
                          <PlayerAvatar
                            name={member.display_name}
                            avatarUrl={member.avatar_url}
                            size={52}
                          />
                          <span className="cl-fill">
                            <strong className="cl-member-title">
                              {member.display_name || "Игрок"}{isSelf && " · Вы"}
                            </strong>
                            <span className="cl-squad-meta">
                              {[
                                POSITION_LABELS[primaryPosition] || "Без амплуа",
                                ...member.roles.map((role) => CLUB_ROLE_LABELS[role]),
                              ].join(" · ")}
                            </span>
                          </span>
                        </Link>

                        {canOpenMenu ? (
                          <button
                            type="button"
                            aria-label={`Управлять участником ${
                              member.display_name || "Игрок"
                            }`}
                            onClick={() => openMemberModal(member)}
                          >
                            <Ellipsis
                              size={21}
                              strokeWidth={1.85}
                              className="i"
                              aria-hidden="true"
                            />
                          </button>
                        ) : null}
                      </div>
                    </article>
                  );
                })}
              </div>
            )}

            {canManageClub && bannedMembers.length > 0 ? (
              <div className="panel cl-stack">
                <h3>Заблокированные</h3>
                {bannedMembers.map((banned) => (
                  <div key={banned.id} className="cl-line cl-wrap">
                    <PlayerAvatar
                      name={banned.display_name}
                      avatarUrl={banned.avatar_url}
                      size={40}
                    />
                    <strong className="cl-fill">
                      {banned.display_name || "Игрок"}
                    </strong>
                    <button
                      type="button"
                      className="btn secondary"
                      disabled={unbanningUserId === banned.user_id}
                      onClick={() => void handleUnbanMember(banned)}
                    >
                      {unbanningUserId === banned.user_id
                        ? "Разблокируем..."
                        : "Разблокировать"}
                    </button>
                  </div>
                ))}
              </div>
            ) : null}
          </>
        )}
      </div>

      <ModalSheet
        className="games-sheet club-sheet"
        open={Boolean(editingMember)}
        onClose={closeMemberModal}
        title={
          memberActionStep === "remove"
            ? "Удалить из клуба?"
            : memberActionStep === "ban"
              ? "Заблокировать игрока?"
              : memberActionStep === "leave"
                ? "Покинуть клуб?"
                : "Участник клуба"
        }
      >
        {editingMember ? (
          memberActionStep === "edit" ? (
            <div className="cl-stack">
              <div className="cl-line">
                <PlayerAvatar
                  name={editingMember.display_name}
                  avatarUrl={editingMember.avatar_url}
                  size={56}
                />
                <div className="cl-fill cl-stack-sm">
                  <strong>{editingMember.display_name || "Игрок"}</strong>
                  <div className="cl-roles">
                    {editingMember.roles.map((r) => (
                      <RoleBadge key={r} role={r} />
                    ))}
                  </div>
                </div>
              </div>

              {editingCanEditRoles ? (
                <ClubRoles roles={draftRoles} change={setDraftRoles} owner={isOwner} busy={memberModalBusy} />
              ) : null}

              {memberModalError ? (
                <p className="red" role="alert">
                  {memberModalError}
                </p>
              ) : null}

              <div className="cl-actions">
                {editingCanEditRoles ? (
                  <button
                    type="button"
                    className="btn primary"
                    disabled={memberModalBusy}
                    onClick={() => void handleSaveMemberRoles()}
                  >
                    <Check
                      size={18}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                    <span>
                      {memberModalBusy ? "Сохраняем..." : "Сохранить роли"}
                    </span>
                  </button>
                ) : null}
                <Link
                  to={
                    editingIsSelf
                      ? "/cabinet/profile"
                      : `/cabinet/players/${editingMember.user_id}`
                  }
                  onClick={closeMemberModal}
                  className="btn secondary"
                >
                  <UserRound
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Профиль</span>
                </Link>
              </div>

              {editingCanRemoveOther || editingIsSelf ? (
                <div className="cl-actions">
                  {editingIsSelf ? (
                    <button
                      type="button"
                      className="btn danger"
                      disabled={memberModalBusy}
                      onClick={() => {
                        setMemberModalError(null);
                        setMemberActionStep("leave");
                      }}
                    >
                      <LogOut
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Покинуть клуб</span>
                    </button>
                  ) : null}
                  {editingCanRemoveOther ? (
                    <>
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={memberModalBusy}
                        onClick={() => {
                          setMemberModalError(null);
                          setMemberActionStep("remove");
                        }}
                      >
                        <UserMinus
                          size={18}
                          strokeWidth={1.85}
                          className="i"
                          aria-hidden="true"
                        />
                        <span>Удалить из клуба</span>
                      </button>
                      <button
                        type="button"
                        className="btn danger"
                        disabled={memberModalBusy}
                        onClick={() => {
                          setMemberModalError(null);
                          setMemberActionStep("ban");
                        }}
                      >
                        <Ban
                          size={18}
                          strokeWidth={1.85}
                          className="i"
                          aria-hidden="true"
                        />
                        <span>Заблокировать</span>
                      </button>
                    </>
                  ) : null}
                </div>
              ) : null}
            </div>
          ) : (
            <div className="cl-stack">
              <p className="muted cl-peel">
                {memberActionStep === "ban"
                  ? `${editingMember.display_name || "Игрок"} будет удалён из клуба. Новая заявка возможна только после разблокировки.`
                  : memberActionStep === "leave"
                    ? `Вы потеряете доступ к играм и чатам клуба «${club.name}».`
                    : `${editingMember.display_name || "Игрок"} потеряет доступ к клубу, но сможет подать заявку снова.`}
              </p>
              {memberModalError ? (
                <p className="red" role="alert">
                  {memberModalError}
                </p>
              ) : null}
              <div className="cl-actions">
                <button
                  type="button"
                  className="btn danger"
                  disabled={memberModalBusy}
                  onClick={() =>
                    void handleRemoveOrBanMember(memberActionStep === "ban")
                  }
                >
                  {memberModalBusy
                    ? "Выполняем..."
                    : memberActionStep === "ban"
                      ? "Заблокировать"
                      : memberActionStep === "leave"
                        ? "Покинуть клуб"
                        : "Удалить"}
                </button>
                <button
                  type="button"
                  className="btn secondary"
                  disabled={memberModalBusy}
                  onClick={() => {
                    setMemberModalError(null);
                    setMemberActionStep("edit");
                  }}
                >
                  Назад
                </button>
              </div>
            </div>
          )
        ) : null}
      </ModalSheet>
    </>
  );
}
