import { ErrorState, LoadingState } from "../components/ui/Feedback";
// frontend/src/pages/ClubWorkspacePage.tsx
import {
  lazy,
  Suspense,
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
} from "react";
import { Link, useNavigate, useParams, useSearchParams } from "react-router-dom";
import {
  AlertCircle,
  Archive,
  Ban,
  Check,
  Copy,
  Ellipsis,
  Link2,
  Lock,
  LogOut,
  Plus,
  Search,
  Send,
  Settings,
  UserMinus,
  UserPlus,
  UserRound,
  Users,
  X,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { ClubBoard } from "../components/clubs/ClubBoard";
import { clubPath, workspaceTab } from "../components/clubs/clubs";
import { ClubFrame } from "../components/clubs/ClubFrame";
import {
  ALL_CLUB_ROLES,
  CLUB_ROLE_LABELS,
  POSITION_LABELS,
  RoleBadge,
} from "../components/ui/Badges";
import { ClubCrest } from "../components/ui/ClubCrest";
import { EmptyState } from "../components/ui/EmptyState";
import { ImageUploadField } from "../components/ui/ImageUploadField";
import { ModalSheet } from "../components/ui/ModalSheet";
import { PlayerAvatar } from "../components/ui/PlayerAvatar";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type {
  ClubChat,
  ClubChatsResponse,
  ClubDetail,
  ClubInvite,
  ClubMember,
  ClubRole,
  ClubVisibility,
} from "../types/domain";
import { copyToClipboard } from "../utils/clipboard";
import { parseUtcDate } from "../utils/dates";

const ClubCalendar = lazy(() => import("../components/community/ClubCalendar"));

const ClubCash = lazy(() => import("../components/finance/ClubCash"));

type ManageSection = "requests" | "invites" | "chats" | "settings";
type MemberActionStep = "edit" | "remove" | "ban" | "leave";

function formatDateTime(isoString?: string | null): string {
  const d = parseUtcDate(isoString);
  if (!d) return "";
  const datePart = d.toLocaleDateString("ru-RU", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const timePart = d.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
  return `${datePart}, ${timePart}`;
}

export default function ClubWorkspacePage() {
  const { clubId } = useParams<{ clubId: string }>();
  return <Workspace key={clubId} clubId={clubId} />;
}

function Workspace({ clubId }: { clubId: string }) {
  const { limits } = useAppConfig();
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const { toast } = useToast();
  const navigate = useNavigate();

  const settingsIdPrefix = useId();
  const inviteIdPrefix = useId();
  const chatIdPrefix = useId();

  const [club, setClub] = useState<ClubDetail | null>(null);
  const [loadingClub, setLoadingClub] = useState(true);
  const [clubError, setClubError] = useState<string | null>(null);

  const [params, setParams] = useSearchParams();
  const [manageSection, setManageSection] = useState<ManageSection>("requests");

  // Members tab state
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [bannedMembers, setBannedMembers] = useState<ClubMember[]>([]);
  const [memberSearch, setMemberSearch] = useState("");
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [unbanningUserId, setUnbanningUserId] = useState<string | null>(null);

  // Member management modal
  const [editingMember, setEditingMember] = useState<ClubMember | null>(null);
  const [memberActionStep, setMemberActionStep] =
    useState<MemberActionStep>("edit");
  const [draftRoles, setDraftRoles] = useState<ClubRole[]>([]);
  const [memberModalBusy, setMemberModalBusy] = useState(false);
  const [memberModalError, setMemberModalError] = useState<string | null>(null);

  // Manage tab state
  const [requests, setRequests] = useState<ClubMember[]>([]);
  const [invites, setInvites] = useState<ClubInvite[]>([]);
  const [chats, setChats] = useState<ClubChatsResponse>({
    linked_chats: [],
    available_chats: [],
  });
  const [loadingManage, setLoadingManage] = useState(false);
  const [manageError, setManageError] = useState<string | null>(null);
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);
  const [confirmRejectRequest, setConfirmRejectRequest] =
    useState<ClubMember | null>(null);

  // Invite creator modal
  const [inviteModalOpen, setInviteModalOpen] = useState(false);
  const [inviteRoles, setInviteRoles] = useState<ClubRole[]>(["player"]);
  const [inviteMaxUses, setInviteMaxUses] = useState("");
  const [inviteExpiryDays, setInviteExpiryDays] = useState("7");
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [inviteModalError, setInviteModalError] = useState<string | null>(null);
  const [confirmRevokeInvite, setConfirmRevokeInvite] =
    useState<ClubInvite | null>(null);
  const [revokingInviteId, setRevokingInviteId] = useState<string | null>(null);

  // Chats modals
  const [linkChatModalOpen, setLinkChatModalOpen] = useState(false);
  const [selectedAvailableChatId, setSelectedAvailableChatId] = useState("");
  const [confirmUnlinkChat, setConfirmUnlinkChat] = useState<ClubChat | null>(
    null
  );
  const [busyChatId, setBusyChatId] = useState<number | null>(null);
  const [chatModalError, setChatModalError] = useState<string | null>(null);

  // Settings form state (owner / super-admin only)
  const [settingsLogoUrl, setSettingsLogoUrl] = useState<string | null>(null);
  const [settingsName, setSettingsName] = useState("");
  const [settingsSlug, setSettingsSlug] = useState("");
  const [settingsCity, setSettingsCity] = useState("");
  const [settingsDescription, setSettingsDescription] = useState("");
  const [settingsVisibility, setSettingsVisibility] =
    useState<ClubVisibility>("public");
  const [settingsLocTitle, setSettingsLocTitle] = useState("");
  const [settingsLocAddress, setSettingsLocAddress] = useState("");
  const [settingsLocLat, setSettingsLocLat] = useState("");
  const [settingsLocLng, setSettingsLocLng] = useState("");
  const [settingsMaxPlayers, setSettingsMaxPlayers] = useState("15");
  const [settingsDuration, setSettingsDuration] = useState("90");
  const [settingsRate, setSettingsRate] = useState("600");
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsError, setSettingsError] = useState<string | null>(null);
  const [confirmArchiveOpen, setConfirmArchiveOpen] = useState(false);
  const [archiving, setArchiving] = useState(false);
  const [archiveError, setArchiveError] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const clubSeqRef = useRef(0);
  const membersSeqRef = useRef(0);
  const manageSeqRef = useRef(0);
  const requestsBadgeSeqRef = useRef(0);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const isSuperAdmin = Boolean(user?.is_super_admin);
  const isOwner = isSuperAdmin || Boolean(club?.my_roles?.includes("owner"));
  const isManager = Boolean(club?.my_roles?.includes("manager"));
  const canManageClub = isOwner || isManager;
  const activeTab = workspaceTab(params.get("tab"), canManageClub);
  const canEditSettings = isOwner;
  const resolvedClubId = club?.id ?? null;
  const clubStatus = club?.my_status ?? null;

  const populateSettingsForm = useCallback((c: ClubDetail) => {
    setSettingsLogoUrl(c.logo_url ?? null);
    setSettingsName(c.name || "");
    setSettingsSlug(c.slug || "");
    setSettingsCity(c.city || "");
    setSettingsDescription(c.description || "");
    setSettingsVisibility(c.visibility || "public");
    setSettingsLocTitle(c.default_location?.title || "");
    setSettingsLocAddress(c.default_location?.address || "");
    setSettingsLocLat(
      c.default_location?.latitude != null
        ? String(c.default_location.latitude)
        : ""
    );
    setSettingsLocLng(
      c.default_location?.longitude != null
        ? String(c.default_location.longitude)
        : ""
    );
    setSettingsMaxPlayers(String(c.default_max_players ?? 15));
    setSettingsDuration(String(c.default_duration_minutes ?? 90));
    setSettingsRate(String(c.default_hourly_rate ?? 600));
    setSettingsError(null);
  }, []);

  const loadClub = useCallback(
    async (options?: { syncSettingsForm?: boolean }) => {
      const syncSettingsForm = options?.syncSettingsForm ?? false;
      if (!clubId) {
        if (syncSettingsForm) {
          setLoadingClub(false);
        }
        return;
      }
      const seq = ++clubSeqRef.current;
      if (syncSettingsForm) {
        setLoadingClub(true);
        setClubError(null);
      }
      try {
        const data = await apiRequest<ClubDetail>(
          `/clubs/${encodeURIComponent(clubId)}`
        );
        if (!mountedRef.current || clubSeqRef.current !== seq) return;
        setClub(data);
        if (syncSettingsForm) {
          populateSettingsForm(data);
        }
      } catch (err: unknown) {
        if (!mountedRef.current || clubSeqRef.current !== seq) return;
        if (syncSettingsForm) {
          setClubError(
            err instanceof Error && err.message
              ? err.message
              : "Клуб не найден или доступ ограничен"
          );
        }
      } finally {
        if (mountedRef.current && clubSeqRef.current === seq && syncSettingsForm) {
          setLoadingClub(false);
        }
      }
    },
    [clubId, populateSettingsForm]
  );

  const loadMembers = useCallback(async () => {
    if (!resolvedClubId) return;
    const seq = ++membersSeqRef.current;
    setLoadingMembers(true);
    setMembersError(null);
    try {
      const [activeData, bannedData] = await Promise.all([
        apiRequest<ClubMember[]>(
          `/clubs/${encodeURIComponent(resolvedClubId)}/members`
        ),
        canManageClub
          ? apiRequest<ClubMember[]>(
              `/clubs/${encodeURIComponent(resolvedClubId)}/members?status=banned`
            )
          : Promise.resolve<ClubMember[]>([]),
      ]);
      if (!mountedRef.current || membersSeqRef.current !== seq) return;
      setMembers(Array.isArray(activeData) ? activeData : []);
      setBannedMembers(Array.isArray(bannedData) ? bannedData : []);
    } catch (err: unknown) {
      if (!mountedRef.current || membersSeqRef.current !== seq) return;
      setMembersError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить состав клуба"
      );
    } finally {
      if (mountedRef.current && membersSeqRef.current === seq) {
        setLoadingMembers(false);
      }
    }
  }, [resolvedClubId, canManageClub]);

  const loadManageData = useCallback(async () => {
    if (!resolvedClubId || !canManageClub) return;
    const seq = ++manageSeqRef.current;
    setLoadingManage(true);
    setManageError(null);
    try {
      const [reqData, invData, chatsData] = await Promise.all([
        apiRequest<ClubMember[]>(
          `/clubs/${encodeURIComponent(resolvedClubId)}/requests`
        ),
        apiRequest<ClubInvite[]>(
          `/clubs/${encodeURIComponent(resolvedClubId)}/invites`
        ),
        apiRequest<ClubChatsResponse>(
          `/clubs/${encodeURIComponent(resolvedClubId)}/chats`
        ),
      ]);
      if (!mountedRef.current || manageSeqRef.current !== seq) return;
      setRequests(Array.isArray(reqData) ? reqData : []);
      setInvites(Array.isArray(invData) ? invData : []);
      setChats(chatsData || { linked_chats: [], available_chats: [] });
    } catch (err: unknown) {
      if (!mountedRef.current || manageSeqRef.current !== seq) return;
      setManageError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить данные управления"
      );
    } finally {
      if (mountedRef.current && manageSeqRef.current === seq) {
        setLoadingManage(false);
      }
    }
  }, [resolvedClubId, canManageClub]);

  useEffect(() => {
    void loadClub({ syncSettingsForm: true });
  }, [loadClub]);

  useEffect(() => {
    if (!resolvedClubId) return;
    const isActiveOrAdmin = clubStatus === "active" || isSuperAdmin;
    if (!isActiveOrAdmin) return;

    if (activeTab === "members") {
      void loadMembers();
    } else if (activeTab === "manage" && canManageClub) {
      void loadManageData();
    }
  }, [
    resolvedClubId,
    clubStatus,
    isSuperAdmin,
    activeTab,
    canManageClub,
    loadMembers,
    loadManageData,
  ]);

  // Management loads its own requests. Never let an older badge response replace them.
  const inManagement = activeTab === "manage";
  useEffect(() => {
    if (!resolvedClubId || !canManageClub || inManagement) return;
    if (clubStatus !== "active" && !isSuperAdmin) return;
    const seq = ++requestsBadgeSeqRef.current;
    apiRequest<ClubMember[]>(
      `/clubs/${encodeURIComponent(resolvedClubId)}/requests`
    )
      .then((data) => {
        if (!mountedRef.current || requestsBadgeSeqRef.current !== seq) return;
        setRequests(Array.isArray(data) ? data : []);
      })
      .catch(() => {
        // non-blocking
      });
    return () => {
      requestsBadgeSeqRef.current += 1;
    };
  }, [resolvedClubId, clubStatus, canManageClub, isSuperAdmin, inManagement]);

  // Guard settings sub-section if user is manager (not owner)
  useEffect(() => {
    if (manageSection === "settings" && !canEditSettings) {
      setManageSection("requests");
    }
  }, [manageSection, canEditSettings]);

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

  const handleToggleDraftRole = (role: ClubRole) => {
    setDraftRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  const handleSaveMemberRoles = async () => {
    if (!resolvedClubId || !editingMember) return;
    if (draftRoles.length === 0) {
      setMemberModalError("Выберите хотя бы одну роль");
      return;
    }

    setMemberModalBusy(true);
    setMemberModalError(null);
    try {
      const updated = await apiRequest<ClubMember>(
        `/clubs/${encodeURIComponent(resolvedClubId)}/members/${encodeURIComponent(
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
    if (!resolvedClubId || !editingMember) return;
    setMemberModalBusy(true);
    setMemberModalError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/members/${encodeURIComponent(
          editingMember.user_id
        )}${ban ? "?ban=true" : ""}`,
        { method: "DELETE" }
      );
      hapticNotification("success");

      const removedIsSelf = editingMember.user_id === user?.id;
      setEditingMember(null);

      if (removedIsSelf && !isSuperAdmin) {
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
    if (!resolvedClubId) return;
    setUnbanningUserId(member.user_id);
    setMembersError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/members/${encodeURIComponent(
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

  const handleRequestAction = async (
    membershipId: string,
    action: "approve" | "reject"
  ) => {
    if (!resolvedClubId) return;
    setBusyRequestId(membershipId);
    setManageError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/requests/${encodeURIComponent(
          membershipId
        )}/${action}`,
        { method: "POST" }
      );
      hapticNotification("success");
      setRequests((prev) => prev.filter((r) => r.id !== membershipId));
      setConfirmRejectRequest(null);
      toast(
        action === "approve" ? "Игрок принят в клуб" : "Заявка отклонена"
      );
      await Promise.all([loadClub(), loadMembers()]);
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

  const openCreateInviteModal = () => {
    setInviteRoles(["player"]);
    setInviteMaxUses("5");
    setInviteExpiryDays("7");
    setInviteModalError(null);
    setInviteModalOpen(true);
  };

  const handleToggleInviteRole = (role: ClubRole) => {
    setInviteRoles((prev) =>
      prev.includes(role) ? prev.filter((r) => r !== role) : [...prev, role]
    );
  };

  const handleCreateInvite = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolvedClubId) return;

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
        `/clubs/${encodeURIComponent(resolvedClubId)}/invites`,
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
    if (!resolvedClubId || !confirmRevokeInvite) return;
    const inviteId = confirmRevokeInvite.id;
    setRevokingInviteId(inviteId);
    setManageError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/invites/${encodeURIComponent(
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

  const openLinkChatModal = () => {
    setSelectedAvailableChatId(
      chats.available_chats[0] ? String(chats.available_chats[0].chat_id) : ""
    );
    setChatModalError(null);
    setLinkChatModalOpen(true);
  };

  const handleLinkChat = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolvedClubId) return;
    const chatId = Number(selectedAvailableChatId);
    if (!Number.isInteger(chatId)) {
      setChatModalError("Выберите чат из списка");
      return;
    }

    setBusyChatId(chatId);
    setChatModalError(null);
    try {
      const linked = await apiRequest<ClubChat>(
        `/clubs/${encodeURIComponent(resolvedClubId)}/chats`,
        {
          method: "POST",
          body: JSON.stringify({ chat_id: chatId }),
        }
      );
      setChats((prev) => ({
        linked_chats: [...prev.linked_chats, linked],
        available_chats: prev.available_chats.filter((c) => c.chat_id !== chatId),
      }));
      setLinkChatModalOpen(false);
      hapticNotification("success");
      toast("Чат привязан");
    } catch (err: unknown) {
      hapticNotification("error");
      setChatModalError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось привязать чат"
      );
    } finally {
      setBusyChatId(null);
    }
  };

  const handleUnlinkChat = async () => {
    if (!resolvedClubId || !confirmUnlinkChat) return;
    const chatId = confirmUnlinkChat.chat_id;
    setBusyChatId(chatId);
    setChatModalError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/chats/${chatId}`,
        { method: "DELETE" }
      );
      setChats((prev) => ({
        linked_chats: prev.linked_chats.filter((c) => c.chat_id !== chatId),
        available_chats: [
          ...prev.available_chats,
          { ...confirmUnlinkChat, club_id: null },
        ],
      }));
      setConfirmUnlinkChat(null);
      hapticNotification("success");
      toast("Чат отвязан");
    } catch (err: unknown) {
      hapticNotification("error");
      setChatModalError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось отвязать чат"
      );
    } finally {
      setBusyChatId(null);
    }
  };

  const handleSaveSettings = async (e: FormEvent) => {
    e.preventDefault();
    if (!resolvedClubId || !canEditSettings) return;

    setSettingsError(null);
    const trimmedName = settingsName.trim();
    const trimmedSlug = settingsSlug.trim();
    if (!trimmedName) {
      setSettingsError("Название клуба не может быть пустым");
      return;
    }
    if (!trimmedSlug) {
      setSettingsError("Короткий адрес (slug) не может быть пустым");
      return;
    }

    const parsedMaxPlayers = Number(settingsMaxPlayers);
    const parsedDuration = Number(settingsDuration);
    const parsedRate = Number(settingsRate);

    if (!limits) {
      setSettingsError("Не удалось загрузить ограничения для матчей");
      return;
    }
    if (!Number.isInteger(parsedMaxPlayers) ||
        parsedMaxPlayers < limits.min_players || parsedMaxPlayers > limits.max_players) {
      setSettingsError(`Игроков в основе — от ${limits.min_players} до ${limits.max_players}`);
      return;
    }
    if (!Number.isInteger(parsedDuration) ||
        parsedDuration < limits.min_duration_minutes || parsedDuration > limits.max_duration_minutes) {
      setSettingsError(`Длительность матча — от ${limits.min_duration_minutes} до ${limits.max_duration_minutes} минут`);
      return;
    }
    if (!settingsRate.trim() || !Number.isInteger(parsedRate) ||
        parsedRate < limits.min_hourly_rate || parsedRate > limits.max_hourly_rate) {
      setSettingsError(`Аренда должна быть целым числом от ${limits.min_hourly_rate} до ${limits.max_hourly_rate}`);
      return;
    }

    const locTitle = settingsLocTitle.trim();
    const locAddress = settingsLocAddress.trim();
    const locLatRaw = settingsLocLat.trim();
    const locLngRaw = settingsLocLng.trim();
    const hasAnyLocField = Boolean(
      locTitle || locAddress || locLatRaw || locLngRaw
    );

    let defaultLocationPayload: {
      title: string;
      address: string;
      latitude: number;
      longitude: number;
    } | null = null;

    if (hasAnyLocField) {
      if (!locLatRaw || !locLngRaw) {
        setSettingsError(
          "Укажите широту и долготу площадки или очистите поля площадки"
        );
        return;
      }
      const lat = Number(locLatRaw);
      const lng = Number(locLngRaw);
      if (
        !Number.isFinite(lat) ||
        !Number.isFinite(lng) ||
        lat < -90 ||
        lat > 90 ||
        lng < -180 ||
        lng > 180
      ) {
        setSettingsError(
          "Некорректные координаты площадки (широта -90..90, долгота -180..180)"
        );
        return;
      }
      defaultLocationPayload = {
        title: locTitle,
        address: locAddress,
        latitude: lat,
        longitude: lng,
      };
    }

    setSavingSettings(true);
    try {
      const updated = await apiRequest<ClubDetail>(
        `/clubs/${encodeURIComponent(resolvedClubId)}`,
        {
          method: "PATCH",
          body: JSON.stringify({
            name: trimmedName,
            slug: trimmedSlug,
            city: settingsCity.trim() || null,
            description: settingsDescription.trim() || null,
            logo_url: settingsLogoUrl || null,
            visibility: settingsVisibility,
            default_location: defaultLocationPayload,
            default_max_players: parsedMaxPlayers,
            default_duration_minutes: parsedDuration,
            default_hourly_rate: parsedRate,
          }),
        }
      );
      setClub(updated);
      populateSettingsForm(updated);
      hapticNotification("success");
      toast("Настройки сохранены");
    } catch (err: unknown) {
      hapticNotification("error");
      setSettingsError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось сохранить настройки клуба"
      );
    } finally {
      setSavingSettings(false);
    }
  };

  const handleArchiveClub = async () => {
    if (!resolvedClubId || !canEditSettings) return;
    setArchiving(true);
    setArchiveError(null);
    try {
      await apiRequest(`/clubs/${encodeURIComponent(resolvedClubId)}`, {
        method: "DELETE",
      });
      hapticNotification("success");
      toast("Клуб в архиве");
      navigate("/cabinet/clubs", { replace: true });
    } catch (err: unknown) {
      hapticNotification("error");
      setArchiveError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось архивировать клуб"
      );
    } finally {
      setArchiving(false);
    }
  };

  if (loadingClub || clubError || !club || (club.my_status !== "active" && !isSuperAdmin) || !club.is_active) {
    return (
      <ClubFrame>
        <section className="club-ticket">
          {loadingClub ? (
            <LoadingState>Загружаем клуб…</LoadingState>
          ) : (
            <>
              {clubError ? <AlertCircle size={42} /> : <Lock size={42} />}
              <h1>Клуб недоступен</h1>
              <p role="alert">
                {club?.my_status === "pending"
                  ? "Ваша заявка ещё на рассмотрении."
                  : "Проверьте ссылку и статус членства в клубе."}
              </p>
              {clubError && (
                <button className="games-secondary" onClick={() => void loadClub({ syncSettingsForm: true })}>
                  Повторить
                </button>
              )}
              <Link to="/cabinet/clubs" className="games-action">Мои клубы</Link>
              {club?.visibility === "public" && <Link to={clubPath(club)}>Страница клуба</Link>}
            </>
          )}
        </section>
      </ClubFrame>
    );
  }

  const editingIsSelf = editingMember?.user_id === user?.id;
  const editingCanEditRoles =
    Boolean(editingMember) &&
    (isOwner ||
      (isManager &&
        !editingMember!.roles.some(
          (r) => r === "owner" || r === "manager"
        )));
  const editingCanRemoveOther =
    Boolean(editingMember) &&
    !editingIsSelf &&
    (isOwner ||
      (isManager &&
        !editingMember!.roles.some(
          (r) => r === "owner" || r === "manager"
        )));

  return (
    <ClubBoard
      club={club}
      requests={requests.length}
      manage={canManageClub}
      tab={activeTab}
      change={(tab) => setParams(tab === "games" ? {} : { tab }, { replace: true })}
    >
      {activeTab === "members" ? (
        <div className="cl-stack">
          {membersError ? (
            <ErrorState>{membersError}</ErrorState>
          ) : null}

          {loadingMembers ? (
            <LoadingState>Загружаем участников клуба…</LoadingState>
          ) : (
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
                    const targetHasPrivileged =
                      member.roles.includes("owner") ||
                      member.roles.includes("manager");
                    const canOpenMenu =
                      isSelf ||
                      isOwner ||
                      (isManager && !targetHasPrivileged);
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
      ) : null}

      {activeTab === "manage" && canManageClub ? (
        <div className="cl-aside">
          <nav className="cl-menu" aria-label="Управление клубом">
            <button
              type="button"
              className={
                manageSection === "requests" ? "btn active" : "btn ghost"
              }
              onClick={() => setManageSection("requests")}
            >
              <UserPlus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>
                {requests.length > 0 ? `Заявки · ${requests.length}` : "Заявки"}
              </span>
            </button>
            <button
              type="button"
              className={
                manageSection === "invites" ? "btn active" : "btn ghost"
              }
              onClick={() => setManageSection("invites")}
            >
              <Link2 size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>Приглашения</span>
            </button>
            <button
              type="button"
              className={manageSection === "chats" ? "btn active" : "btn ghost"}
              onClick={() => setManageSection("chats")}
            >
              <Send size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>Telegram</span>
            </button>
            {canEditSettings ? (
              <button
                type="button"
                className={
                  manageSection === "settings" ? "btn active" : "btn ghost"
                }
                onClick={() => setManageSection("settings")}
              >
                <Settings size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
                <span>Настройки</span>
              </button>
            ) : null}
          </nav>

          <div className="cl-service cl-stack">
            {manageError ? (
              <ErrorState>{manageError}</ErrorState>
            ) : null}

            {loadingManage ? (
              <LoadingState>Загружаем инструменты управления…</LoadingState>
            ) : manageSection === "requests" ? (
              requests.length > 0 ? (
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
                    onClick={() => setManageSection("invites")}
                  >
                    <Link2 size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
                    <span>Приглашения</span>
                  </button>
                </section>
              )
            ) : manageSection === "invites" ? (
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
            ) : manageSection === "chats" ? (
              <div className="panel cl-stack">
                <div className="cl-line cl-split cl-wrap">
                  <h2>Чаты Telegram</h2>
                  <button
                    type="button"
                    className="btn primary"
                    onClick={openLinkChatModal}
                  >
                    <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
                    <span>Привязать чат</span>
                  </button>
                </div>
                <p className="muted cl-minor">
                  Выбирайте эти группы при публикации игровых карточек. Состав и
                  статус игры обновляются прямо в карточке.
                </p>

                {chats.linked_chats.length === 0 ? (
                  <p className="cl-note">Нет привязанных групп.</p>
                ) : (
                  chats.linked_chats.map((chat) => (
                    <div key={chat.chat_id} className="cl-line cl-wrap cl-belt">
                      <Send
                        size={24}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <div className="cl-fill cl-stack-sm">
                        <strong className="cl-headline">
                          {chat.title || `Чат ${chat.chat_id}`}
                        </strong>
                        <span className="muted cl-minor">
                          {chat.is_active ? "Бот подключён" : "Чат недоступен"}
                        </span>
                      </div>
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={busyChatId === chat.chat_id}
                        onClick={() => {
                          setChatModalError(null);
                          setConfirmUnlinkChat(chat);
                        }}
                      >
                        Отвязать
                      </button>
                    </div>
                  ))
                )}
              </div>
            ) : manageSection === "settings" && canEditSettings ? (
              <div className="cl-stack">
                <form
                  onSubmit={handleSaveSettings}
                  className="panel cl-stack"
                >
                  <h2>Настройки клуба</h2>

                  <div className="cl-stack-sm">
                    <ImageUploadField
                      label="Эмблема"
                      scope="club_logo"
                      currentUrl={settingsLogoUrl}
                      previewNode={
                        <ClubCrest
                          clubId={club.id}
                          name={settingsName || club.name}
                          logoUrl={settingsLogoUrl}
                          size={58}
                        />
                      }
                      onUploaded={(url) => {
                        setSettingsLogoUrl(url);
                        toast("Эмблема загружена — сохраните настройки");
                      }}
                    />
                    {settingsLogoUrl ? (
                      <div>
                        <button
                          type="button"
                          className="btn ghost"
                          disabled={savingSettings}
                          onClick={() => setSettingsLogoUrl(null)}
                        >
                          Сбросить эмблему
                        </button>
                      </div>
                    ) : null}
                  </div>

                  <label
                    className="cl-field"
                    htmlFor={`${settingsIdPrefix}-name`}
                  >
                    <span>Название клуба</span>
                    <input
                      id={`${settingsIdPrefix}-name`}
                      name="name"
                      type="text"
                      value={settingsName}
                      onChange={(e) => setSettingsName(e.target.value)}
                      maxLength={limits?.max_club_name_length}
                      placeholder="Например, ФК Север"
                      required
                      disabled={savingSettings}
                    />
                  </label>

                  <div className="cl-grid">
                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-slug`}
                    >
                      <span>Короткий адрес</span>
                      <input
                        id={`${settingsIdPrefix}-slug`}
                        name="slug"
                        type="text"
                        value={settingsSlug}
                        onChange={(e) => setSettingsSlug(e.target.value)}
                        pattern="[a-z0-9]+(-[a-z0-9]+)*"
                        title="Строчные латинские буквы, цифры и дефисы"
                        placeholder="fc-north"
                        maxLength={limits?.max_slug_length}
                        autoCapitalize="none"
                        autoCorrect="off"
                        spellCheck={false}
                        required
                        disabled={savingSettings}
                      />
                    </label>

                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-city`}
                    >
                      <span>Город</span>
                      <input
                        id={`${settingsIdPrefix}-city`}
                        name="city"
                        type="text"
                        value={settingsCity}
                        onChange={(e) => setSettingsCity(e.target.value)}
                        maxLength={limits?.max_city_length}
                        placeholder="Киев"
                        disabled={savingSettings}
                      />
                    </label>
                  </div>

                  <label
                    className="cl-field"
                    htmlFor={`${settingsIdPrefix}-visibility`}
                  >
                    <span>Доступ</span>
                    <select
                      id={`${settingsIdPrefix}-visibility`}
                      name="visibility"
                      value={settingsVisibility}
                      onChange={(e) =>
                        setSettingsVisibility(e.target.value as ClubVisibility)
                      }
                      disabled={savingSettings}
                    >
                      <option value="public">Публичный · по заявке</option>
                      <option value="private">Закрытый · по приглашению</option>
                    </select>
                  </label>

                  <label
                    className="cl-field"
                    htmlFor={`${settingsIdPrefix}-desc`}
                  >
                    <span>Описание</span>
                    <textarea
                      id={`${settingsIdPrefix}-desc`}
                      name="description"
                      rows={3}
                      maxLength={limits?.max_description_length}
                      value={settingsDescription}
                      onChange={(e) => setSettingsDescription(e.target.value)}
                      disabled={savingSettings}
                    />
                  </label>

                  <h3 className="cl-belt">Домашняя площадка</h3>
                  <div className="cl-grid">
                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-loc-title`}
                    >
                      <span>Название площадки</span>
                      <input
                        id={`${settingsIdPrefix}-loc-title`}
                        name="location_title"
                        type="text"
                        value={settingsLocTitle}
                        onChange={(e) => setSettingsLocTitle(e.target.value)}
                        maxLength={limits?.max_location_title_length}
                        placeholder="Арена Спорт"
                        disabled={savingSettings}
                      />
                    </label>

                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-loc-address`}
                    >
                      <span>Адрес</span>
                      <input
                        id={`${settingsIdPrefix}-loc-address`}
                        name="location_address"
                        type="text"
                        value={settingsLocAddress}
                        onChange={(e) => setSettingsLocAddress(e.target.value)}
                        maxLength={limits?.max_address_length}
                        placeholder="ул. Спортивная, 1"
                        disabled={savingSettings}
                      />
                    </label>
                  </div>

                  <div className="cl-grid">
                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-loc-lat`}
                    >
                      <span>Широта</span>
                      <input
                        id={`${settingsIdPrefix}-loc-lat`}
                        name="location_latitude"
                        type="number"
                        step="any"
                        min={-90}
                        max={90}
                        value={settingsLocLat}
                        onChange={(e) => setSettingsLocLat(e.target.value)}
                        placeholder="48.5079"
                        disabled={savingSettings}
                      />
                    </label>

                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-loc-lng`}
                    >
                      <span>Долгота</span>
                      <input
                        id={`${settingsIdPrefix}-loc-lng`}
                        name="location_longitude"
                        type="number"
                        step="any"
                        min={-180}
                        max={180}
                        value={settingsLocLng}
                        onChange={(e) => setSettingsLocLng(e.target.value)}
                        placeholder="32.2623"
                        disabled={savingSettings}
                      />
                    </label>
                  </div>

                  <h3 className="cl-belt">Параметры новых игр</h3>
                  <div className="cl-grid">
                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-max`}
                    >
                      <span>Игроков в основе</span>
                      <input
                        id={`${settingsIdPrefix}-max`}
                        name="default_max_players"
                        type="number"
                        min={limits?.min_players}
                        max={limits?.max_players}
                        step={1}
                        value={settingsMaxPlayers}
                        onChange={(e) => setSettingsMaxPlayers(e.target.value)}
                        required
                        disabled={savingSettings}
                      />
                    </label>

                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-duration`}
                    >
                      <span>Длительность, мин</span>
                      <input
                        id={`${settingsIdPrefix}-duration`}
                        name="default_duration_minutes"
                        type="number"
                        min={limits?.min_duration_minutes}
                        max={limits?.max_duration_minutes}
                        step={1}
                        value={settingsDuration}
                        onChange={(e) => setSettingsDuration(e.target.value)}
                        required
                        disabled={savingSettings}
                      />
                    </label>

                    <label
                      className="cl-field"
                      htmlFor={`${settingsIdPrefix}-rate`}
                    >
                      <span>Аренда, ₴/час</span>
                      <input
                        id={`${settingsIdPrefix}-rate`}
                        name="default_hourly_rate"
                        type="number"
                        min={limits?.min_hourly_rate}
                        max={limits?.max_hourly_rate}
                        step={1}
                        value={settingsRate}
                        onChange={(e) => setSettingsRate(e.target.value)}
                        required
                        disabled={savingSettings}
                      />
                    </label>
                  </div>

                  {settingsError ? (
                    <p className="red" role="alert">
                      {settingsError}
                    </p>
                  ) : null}

                  <div>
                    <button
                      type="submit"
                      className="btn primary"
                      disabled={savingSettings}
                    >
                      <Check
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>
                        {savingSettings ? "Сохраняем..." : "Сохранить изменения"}
                      </span>
                    </button>
                  </div>
                </form>

                <div className="panel cl-danger cl-stack-sm">
                  <h3>Архивация</h3>
                  <p className="cl-minor muted">
                    Клуб исчезнет из каталога и списка активных клубов.
                  </p>
                  <div>
                    <button
                      type="button"
                      className="btn danger"
                      onClick={() => {
                        setArchiveError(null);
                        setConfirmArchiveOpen(true);
                      }}
                    >
                      <Archive
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Архивировать клуб</span>
                    </button>
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </div>
      ) : null}

      {activeTab === "calendar" && (
        <Suspense fallback={<LoadingState>Загружаем календарь…</LoadingState>}>
          <ClubCalendar key={club.id} club={club.id} />
        </Suspense>
      )}

      {activeTab === "economy" && club && (
        <Suspense fallback={<LoadingState>Загружаем кассу…</LoadingState>}>
          <ClubCash key={club.id} club={club.id} />
        </Suspense>
      )}

      {/* Member Edit / Leave Modal */}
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
                <div>
                  <h3>Роли в клубе</h3>
                  <div className="cl-fieldset">
                    {ALL_CLUB_ROLES.map((role) => {
                      const isPrivileged =
                        role === "owner" || role === "manager";
                      const disabled =
                        memberModalBusy || (!isOwner && isPrivileged);
                      return (
                        <label key={role} className="cl-check">
                          <input
                            type="checkbox"
                            checked={draftRoles.includes(role)}
                            disabled={disabled}
                            onChange={() => handleToggleDraftRole(role)}
                          />
                          <span>{CLUB_ROLE_LABELS[role]}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>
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

      {/* Reject Request Confirmation Modal */}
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

      {/* Create Invite Modal */}
      <ModalSheet
        className="games-sheet club-sheet"
        open={inviteModalOpen}
        onClose={() => {
          if (!creatingInvite) setInviteModalOpen(false);
        }}
        title="Создать приглашение"
      >
        <form onSubmit={handleCreateInvite}>
          <div>
            <h3>Роли в клубе</h3>
            <div className="cl-fieldset">
              {ALL_CLUB_ROLES.map((role) => {
                const isPrivileged = role === "owner" || role === "manager";
                const locked = !isOwner && isPrivileged;
                return (
                  <label key={role} className="cl-check">
                    <input
                      type="checkbox"
                      checked={inviteRoles.includes(role)}
                      disabled={locked || creatingInvite}
                      onChange={() => handleToggleInviteRole(role)}
                    />
                    <span>{CLUB_ROLE_LABELS[role]}</span>
                  </label>
                );
              })}
            </div>
          </div>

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

      {/* Link Chat Modal */}
      <ModalSheet
        className="games-sheet club-sheet"
        open={linkChatModalOpen}
        onClose={() => {
          if (busyChatId === null) setLinkChatModalOpen(false);
        }}
        title="Привязать чат"
      >
        <form onSubmit={handleLinkChat}>
          <p className="muted">
            Добавьте бота в группу Telegram. Затем выберите чат, в котором он уже
            есть.
          </p>

          {chats.available_chats.length > 0 ? (
            <label className="cl-field" htmlFor={`${chatIdPrefix}-select`}>
              <span>Группа Telegram</span>
              <select
                id={`${chatIdPrefix}-select`}
                name="chat_id"
                value={selectedAvailableChatId}
                onChange={(e) => setSelectedAvailableChatId(e.target.value)}
                disabled={busyChatId !== null}
              >
                {chats.available_chats.map((c) => (
                  <option key={c.chat_id} value={String(c.chat_id)}>
                    {c.title || `Чат ${c.chat_id}`}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <p className="cl-note">
              Нет свободных чатов с вашим участием. Добавьте бота в нужную группу
              Telegram и обновите список.
            </p>
          )}

          {chatModalError ? (
            <p className="red" role="alert">
              {chatModalError}
            </p>
          ) : null}

          <div className="cl-actions">
            {chats.available_chats.length > 0 ? (
              <>
                <button
                  type="submit"
                  className="btn primary"
                  disabled={busyChatId !== null}
                >
                  <Send
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>
                    {busyChatId !== null ? "Привязываем..." : "Привязать"}
                  </span>
                </button>
                <button
                  type="button"
                  className="btn ghost"
                  disabled={busyChatId !== null}
                  onClick={() => setLinkChatModalOpen(false)}
                >
                  Отмена
                </button>
              </>
            ) : (
              <button
                type="button"
                className="btn primary"
                onClick={() => setLinkChatModalOpen(false)}
              >
                Понятно
              </button>
            )}
          </div>
        </form>
      </ModalSheet>

      {/* Unlink Chat Confirmation Modal */}
      <ModalSheet
        className="games-sheet club-sheet"
        open={Boolean(confirmUnlinkChat)}
        onClose={() => {
          if (busyChatId === null) setConfirmUnlinkChat(null);
        }}
        title="Отвязать чат?"
      >
        {confirmUnlinkChat ? (
          <div className="cl-stack">
            <p className="muted cl-peel">
              В группе «{confirmUnlinkChat.title || confirmUnlinkChat.chat_id}»
              больше нельзя будет публиковать карточки через клуб.
            </p>
            {chatModalError ? (
              <p className="red" role="alert">
                {chatModalError}
              </p>
            ) : null}
            <div className="cl-actions">
              <button
                type="button"
                className="btn danger"
                disabled={busyChatId === confirmUnlinkChat.chat_id}
                onClick={() => void handleUnlinkChat()}
              >
                {busyChatId === confirmUnlinkChat.chat_id
                  ? "Отвязываем..."
                  : "Отвязать"}
              </button>
              <button
                type="button"
                className="btn secondary"
                disabled={busyChatId === confirmUnlinkChat.chat_id}
                onClick={() => setConfirmUnlinkChat(null)}
              >
                Назад
              </button>
            </div>
          </div>
        ) : null}
      </ModalSheet>

      {/* Archive Club Confirmation Modal */}
      <ModalSheet
        className="games-sheet club-sheet"
        open={confirmArchiveOpen}
        onClose={() => {
          if (!archiving) setConfirmArchiveOpen(false);
        }}
        title="Архивировать клуб?"
      >
        <div className="cl-stack">
          <p className="muted cl-peel">
            «{club.name}» больше не будет доступен участникам в списке активных
            клубов.
          </p>
          {archiveError ? (
            <p className="red" role="alert">
              {archiveError}
            </p>
          ) : null}
          <div className="cl-actions">
            <button
              type="button"
              className="btn danger"
              disabled={archiving}
              onClick={() => void handleArchiveClub()}
            >
              {archiving ? "Архивируем..." : "Архивировать"}
            </button>
            <button
              type="button"
              className="btn secondary"
              disabled={archiving}
              onClick={() => setConfirmArchiveOpen(false)}
            >
              Назад
            </button>
          </div>
        </div>
      </ModalSheet>
    </ClubBoard>
  );
}
