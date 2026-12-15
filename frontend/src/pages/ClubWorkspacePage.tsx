// frontend/src/pages/ClubWorkspacePage.tsx
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type FormEvent,
} from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  Archive,
  Ban,
  CalendarDays,
  Check,
  Copy,
  Ellipsis,
  Globe,
  Link2,
  Lock,
  LogOut,
  MapPin,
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
import { CreateGameModal } from "../components/CreateGameModal";
import { MatchCard } from "../components/MatchCard";
import { ClubEconomyTeaser } from "../components/teasers/ClubEconomyTeaser";
import { ClubLeagueTeaser } from "../components/teasers/ClubLeagueTeaser";
import {
  ALL_CLUB_ROLES,
  CLUB_ROLE_LABELS,
  POSITION_LABELS,
  PositionBadge,
  RoleBadge,
} from "../components/ui/Badges";
import { ClubCrest, getClubColor } from "../components/ui/ClubCrest";
import { EmptyState } from "../components/ui/EmptyState";
import { ImageUploadField } from "../components/ui/ImageUploadField";
import { ModalSheet } from "../components/ui/ModalSheet";
import { PlayerAvatar } from "../components/ui/PlayerAvatar";
import { useToast } from "../components/ui/ToastContext";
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
  GameSummary,
} from "../types/domain";
import { copyToClipboard } from "../utils/clipboard";
import { parseUtcDate } from "../utils/dates";

type WorkspaceTab = "games" | "members" | "manage" | "league" | "economy";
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

function ClubMetaRow({ club }: { club: ClubDetail }) {
  const isPrivate = club.visibility === "private";
  return (
    <div className="cl-meta cl-minor">
      {club.city ? (
        <span>
          <MapPin size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
          {club.city}
        </span>
      ) : null}
      {typeof club.members_count === "number" ? (
        <span>
          <Users size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
          {club.members_count}
        </span>
      ) : null}
      <span>
        {isPrivate ? (
          <Lock size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
        ) : (
          <Globe size={15} strokeWidth={1.85} className="i" aria-hidden="true" />
        )}
        {isPrivate ? "Закрытый" : "Публичный"}
      </span>
    </div>
  );
}

export function ClubWorkspacePage() {
  const { clubId } = useParams<{ clubId: string }>();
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

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("games");
  const [manageSection, setManageSection] = useState<ManageSection>("requests");

  // Games tab state
  const [games, setGames] = useState<GameSummary[]>([]);
  const [gameDetailsById, setGameDetailsById] = useState<
    Record<string, GameSummary>
  >({});
  const [expandedGameIds, setExpandedGameIds] = useState<
    Record<string, boolean>
  >({});
  const [loadingGames, setLoadingGames] = useState(false);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [showCreateGameModal, setShowCreateGameModal] = useState(false);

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
  const gamesSeqRef = useRef(0);
  const membersSeqRef = useRef(0);
  const manageSeqRef = useRef(0);
  const requestsBadgeSeqRef = useRef(0);
  const gameDetailSeqRef = useRef<Record<string, number>>({});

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

  // Reset per-club state when navigating between clubs
  useEffect(() => {
    clubSeqRef.current += 1;
    gamesSeqRef.current += 1;
    membersSeqRef.current += 1;
    manageSeqRef.current += 1;
    requestsBadgeSeqRef.current += 1;
    gameDetailSeqRef.current = {};

    setClub(null);
    setClubError(null);
    setLoadingClub(true);

    setActiveTab("games");
    setManageSection("requests");
    setMemberSearch("");
    setGames([]);
    setGamesError(null);
    setLoadingGames(false);
    setShowCreateGameModal(false);
    setGameDetailsById({});
    setExpandedGameIds({});
    setMembers([]);
    setBannedMembers([]);
    setMembersError(null);
    setLoadingMembers(false);
    setRequests([]);
    setInvites([]);
    setChats({ linked_chats: [], available_chats: [] });
    setManageError(null);
    setLoadingManage(false);
    setEditingMember(null);
    setConfirmRejectRequest(null);
    setInviteModalOpen(false);
    setConfirmRevokeInvite(null);
    setLinkChatModalOpen(false);
    setConfirmUnlinkChat(null);
    setConfirmArchiveOpen(false);
  }, [clubId]);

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

  const loadGames = useCallback(async () => {
    if (!resolvedClubId) return;
    const seq = ++gamesSeqRef.current;
    setLoadingGames(true);
    setGamesError(null);
    try {
      const data = await apiRequest<GameSummary[]>(
        `/games/my?club_id=${encodeURIComponent(resolvedClubId)}`
      );
      if (!mountedRef.current || gamesSeqRef.current !== seq) return;
      setGames(Array.isArray(data) ? data : []);
    } catch (err: unknown) {
      if (!mountedRef.current || gamesSeqRef.current !== seq) return;
      setGamesError(
        err instanceof Error && err.message
          ? err.message
          : "Не удалось загрузить игры клуба"
      );
    } finally {
      if (mountedRef.current && gamesSeqRef.current === seq) {
        setLoadingGames(false);
      }
    }
  }, [resolvedClubId]);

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

    if (activeTab === "games") {
      void loadGames();
    } else if (activeTab === "members") {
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
    loadGames,
    loadMembers,
    loadManageData,
  ]);

  // Keep pending request count updated for tab & aside badges
  useEffect(() => {
    if (!resolvedClubId || !canManageClub) return;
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
  }, [resolvedClubId, clubStatus, canManageClub, isSuperAdmin]);

  // Guard settings sub-section if user is manager (not owner)
  useEffect(() => {
    if (manageSection === "settings" && !canEditSettings) {
      setManageSection("requests");
    }
  }, [manageSection, canEditSettings]);

  const handleToggleGameExpand = async (game: GameSummary) => {
    const id = game.id;
    const isExpanded = Boolean(expandedGameIds[id]);
    setExpandedGameIds((prev) => ({ ...prev, [id]: !isExpanded }));
    if (isExpanded) return;

    const current = gameDetailsById[id] ?? game;
    if (current.participants !== undefined) return;

    const seq = (gameDetailSeqRef.current[id] || 0) + 1;
    gameDetailSeqRef.current[id] = seq;
    try {
      const detail = await apiRequest<GameSummary>(`/games/${id}`);
      if (!mountedRef.current || gameDetailSeqRef.current[id] !== seq) return;
      setGameDetailsById((prev) => ({ ...prev, [id]: detail }));
    } catch {
      // non-blocking fallback
    }
  };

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
      toast(msg);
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
      toast(msg);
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
      parsedMaxUses = Number(trimmedMaxUses);
      if (!Number.isInteger(parsedMaxUses) || parsedMaxUses < 1) {
        setInviteModalError("Лимит входов должен быть целым числом от 1");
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
      toast("Не удалось скопировать ссылку");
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
      toast(msg);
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

    if (
      !Number.isInteger(parsedMaxPlayers) ||
      parsedMaxPlayers < 2 ||
      parsedMaxPlayers > 60
    ) {
      setSettingsError("Игроков в основе по умолчанию: от 2 до 60");
      return;
    }
    if (
      !Number.isInteger(parsedDuration) ||
      parsedDuration < 15 ||
      parsedDuration > 480
    ) {
      setSettingsError("Длительность матча по умолчанию: от 15 до 480 минут");
      return;
    }
    if (
      !Number.isInteger(parsedRate) ||
      parsedRate < 0 ||
      parsedRate > 100000
    ) {
      setSettingsError("Аренда должна быть целым числом от 0 до 100000");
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

  if (loadingClub) {
    return <div className="panel quiet">Загружаем кабинет клуба...</div>;
  }

  if (clubError || !club) {
    return (
      <section className="panel cl-blocked">
        <AlertCircle size={46} strokeWidth={1.85} className="i" aria-hidden="true" />
        <h2>Нет доступа к клубу</h2>
        <p className="muted">{clubError || "Клуб не найден"}</p>
        <Link to="/cabinet/clubs" className="btn primary">
          Мои клубы
        </Link>
      </section>
    );
  }

  if ((club.my_status !== "active" && !isSuperAdmin) || club.is_active === false) {
    return (
      <section className="panel cl-blocked">
        <Lock size={46} strokeWidth={1.85} className="i" aria-hidden="true" />
        <h2>Клуб недоступен</h2>
        <p className="muted">
          {club.my_status === "pending"
            ? "Ваша заявка на вступление ещё рассматривается руководством клуба."
            : "Проверьте статус членства в разделе «Мои клубы»."}
        </p>
        <div className="cl-actions">
          <Link to="/cabinet/clubs" className="btn primary">
            Мои клубы
          </Link>
          <Link to={`/clubs/${club.slug || club.id}`} className="btn secondary">
            Страница клуба
          </Link>
        </div>
      </section>
    );
  }

  const coverStyle = {
    "--cl-color": getClubColor(club.id || club.name),
  } as CSSProperties;

  const userCoverRoles =
    club.my_roles.length > 0
      ? club.my_roles
      : isSuperAdmin
        ? ["super"]
        : [];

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
    <section className="cl-stack">
      <div className="panel cl-cover" style={coverStyle}>
        <div className="cl-ghost" aria-hidden="true">
          <ClubCrest
            clubId={club.id}
            name={club.name}
            logoUrl={club.logo_url}
            size={278}
          />
        </div>
        <div className="cl-crest">
          <ClubCrest
            clubId={club.id}
            name={club.name}
            logoUrl={club.logo_url}
            size={104}
          />
        </div>
        <div className="cl-fill cl-stack-sm">
          <h1 className="cl-headline">{club.name}</h1>
          <ClubMetaRow club={club} />
          {userCoverRoles.length > 0 ? (
            <div className="cl-roles">
              {userCoverRoles.map((role) => (
                <RoleBadge key={role} role={role} />
              ))}
            </div>
          ) : null}
        </div>
        {canManageClub ? (
          <button
            type="button"
            className="btn primary"
            onClick={() => setShowCreateGameModal(true)}
          >
            <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
            <span>Создать игру</span>
          </button>
        ) : null}
      </div>

      <nav className="tabs cl-subnav" aria-label="Разделы клуба">
        <button
          type="button"
          className={activeTab === "games" ? "btn active" : "btn ghost"}
          onClick={() => setActiveTab("games")}
        >
          Игры
        </button>
        <button
          type="button"
          className={activeTab === "members" ? "btn active" : "btn ghost"}
          onClick={() => setActiveTab("members")}
        >
          Участники
        </button>
        {canManageClub ? (
          <button
            type="button"
            className={activeTab === "manage" ? "btn active" : "btn ghost"}
            onClick={() => setActiveTab("manage")}
          >
            {requests.length > 0 ? `Управление · ${requests.length}` : "Управление"}
          </button>
        ) : null}
        <button
          type="button"
          className={activeTab === "league" ? "btn active" : "btn ghost"}
          onClick={() => setActiveTab("league")}
        >
          Таблица · Этап 3
        </button>
        <button
          type="button"
          className={activeTab === "economy" ? "btn active" : "btn ghost"}
          onClick={() => setActiveTab("economy")}
        >
          Касса · Этап 4
        </button>
      </nav>

      {/* Tab 1: Games */}
      {activeTab === "games" ? (
        gamesError ? (
          <div className="panel stack" role="alert">
            <p className="red">{gamesError}</p>
          </div>
        ) : loadingGames ? (
          <div className="panel quiet">Загружаем игры клуба...</div>
        ) : games.length === 0 ? (
          <EmptyState
            icon={CalendarDays}
            title="Игр пока нет"
            description={
              canManageClub
                ? "Создайте первую игру клуба и пригласите участников."
                : "Здесь появятся матчи, которые создаст организатор."
            }
            action={
              canManageClub ? (
                <button
                  type="button"
                  className="btn primary"
                  onClick={() => setShowCreateGameModal(true)}
                >
                  <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
                  <span>Создать игру</span>
                </button>
              ) : (
                <Link to="/cabinet/clubs" className="btn secondary">
                  Мои клубы
                </Link>
              )
            }
          />
        ) : (
          <div className="cl-grid cl-matches">
            {games.map((g) => {
              const effectiveGame = gameDetailsById[g.id] ?? g;
              return (
                <MatchCard
                  key={g.id}
                  game={effectiveGame}
                  currentUserId={user?.id ?? null}
                  expanded={Boolean(expandedGameIds[g.id])}
                  onToggleExpand={() => void handleToggleGameExpand(effectiveGame)}
                  onOpen={() => navigate(`/cabinet/games/${g.id}`)}
                />
              );
            })}
          </div>
        )
      ) : null}

      {/* Tab 2: Members */}
      {activeTab === "members" ? (
        <div className="cl-stack">
          {membersError ? (
            <div className="panel stack" role="alert">
              <p className="red">{membersError}</p>
            </div>
          ) : null}

          {loadingMembers ? (
            <div className="panel quiet">Загружаем участников клуба...</div>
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
                    placeholder="Имя, амплуа или роль"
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
                                {member.display_name || "Игрок"}
                              </strong>
                              <span className="cl-squad-meta">
                                {primaryPosition ? (
                                  <PositionBadge code={primaryPosition} />
                                ) : (
                                  "Без амплуа"
                                )}
                                {isSelf ? <span>Вы</span> : null}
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

                        <div className="cl-roles">
                          {member.roles.map((r) => (
                            <RoleBadge key={r} role={r} />
                          ))}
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

      {/* Tab 3: Management (owner / manager only) */}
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
              <div className="panel stack" role="alert">
                <p className="red">{manageError}</p>
              </div>
            ) : null}

            {loadingManage ? (
              <div className="panel quiet">
                Загружаем инструменты управления...
              </div>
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
                            <PositionBadge
                              code={req.player_profile?.primary_position}
                            />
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
                          Бот подключён · {chat.type}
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
                      maxLength={100}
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
                        maxLength={100}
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
                        maxLength={100}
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
                      maxLength={1000}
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
                        maxLength={120}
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
                        maxLength={240}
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
                        min={2}
                        max={60}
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
                        min={15}
                        max={480}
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
                        min={0}
                        max={100000}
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

      {/* Tab 4: League Teaser (Stage 3) */}
      {activeTab === "league" ? <ClubLeagueTeaser club={club} /> : null}

      {/* Tab 5: Economy Teaser (Stage 4) */}
      {activeTab === "economy" ? <ClubEconomyTeaser club={club} /> : null}

      {/* Member Edit / Leave Modal */}
      <ModalSheet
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
                min={1}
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

      <CreateGameModal
        isOpen={showCreateGameModal}
        onClose={() => setShowCreateGameModal(false)}
        clubId={club.id}
        clubName={club.name}
        defaultMaxPlayers={club.default_max_players ?? 15}
        defaultHourlyRate={club.default_hourly_rate ?? 600}
        defaultDurationMinutes={club.default_duration_minutes ?? 90}
        onCreated={async () => {
          setShowCreateGameModal(false);
          setActiveTab("games");
          await loadGames();
        }}
      />
    </section>
  );
}
