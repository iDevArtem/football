// frontend/src/pages/ClubWorkspacePage.tsx
import React, { useCallback, useEffect, useState } from "react";
import { Link, useNavigate, useParams } from "react-router-dom";
import {
  AlertCircle,
  Archive,
  ArrowLeft,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Globe,
  Link2,
  Lock,
  MapPin,
  MessageCircle,
  PlusCircle,
  Settings,
  Shield,
  Trash2,
  UserCheck,
  UserPlus,
  Users,
  XCircle,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { CreateGameModal } from "../components/CreateGameModal";
import { PositionBadges } from "../components/PositionBadges";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type {
  ClubChatsResponse,
  ClubDetail,
  ClubInvite,
  ClubMember,
  ClubRole,
  ClubVisibility,
  GameSummary,
} from "../types/domain";
import {
  ALL_CLUB_ROLES,
  CLUB_ROLE_BADGE_CLASSES,
  CLUB_ROLE_LABELS,
} from "../utils/clubRoles";
import { parseUtcDate } from "../utils/dates";

type WorkspaceTab = "games" | "members" | "manage";

function formatDateTime(isoString?: string | null): string {
  const d = parseUtcDate(isoString);
  if (!d) return "";
  const datePart = d.toLocaleDateString("ru-RU", {
    weekday: "short",
    day: "numeric",
    month: "short",
  });
  const timePart = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${datePart}, ${timePart}`;
}

export function ClubWorkspacePage() {
  const { clubId } = useParams<{ clubId: string }>();
  const { user } = useAuth();
  const { hapticNotification } = useTelegram();
  const navigate = useNavigate();

  const [club, setClub] = useState<ClubDetail | null>(null);
  const [loadingClub, setLoadingClub] = useState(true);
  const [clubError, setClubError] = useState<string | null>(null);

  const [activeTab, setActiveTab] = useState<WorkspaceTab>("games");

  // Games tab state
  const [games, setGames] = useState<GameSummary[]>([]);
  const [loadingGames, setLoadingGames] = useState(false);
  const [gamesError, setGamesError] = useState<string | null>(null);
  const [showCreateGameModal, setShowCreateGameModal] = useState(false);

  // Members tab state
  const [members, setMembers] = useState<ClubMember[]>([]);
  const [loadingMembers, setLoadingMembers] = useState(false);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [savingRoleUserId, setSavingRoleUserId] = useState<string | null>(null);
  const [confirmRemoveUserId, setConfirmRemoveUserId] = useState<string | null>(null);
  const [removingUserId, setRemovingUserId] = useState<string | null>(null);

  // Manage tab state
  const [requests, setRequests] = useState<ClubMember[]>([]);
  const [invites, setInvites] = useState<ClubInvite[]>([]);
  const [chats, setChats] = useState<ClubChatsResponse>({ linked_chats: [], available_chats: [] });
  const [loadingManage, setLoadingManage] = useState(false);
  const [manageError, setManageError] = useState<string | null>(null);
  const [manageNotice, setManageNotice] = useState<string | null>(null);
  const [busyRequestId, setBusyRequestId] = useState<string | null>(null);

  // Invite creator form
  const [inviteRoles, setInviteRoles] = useState<ClubRole[]>(["player"]);
  const [inviteMaxUses, setInviteMaxUses] = useState("");
  const [inviteExpiryDays, setInviteExpiryDays] = useState("7");
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [copiedInviteId, setCopiedInviteId] = useState<string | null>(null);
  const [revokingInviteId, setRevokingInviteId] = useState<string | null>(null);

  // Chats action busy
  const [busyChatId, setBusyChatId] = useState<number | null>(null);

  // Settings form state (owner only)
  const [settingsName, setSettingsName] = useState("");
  const [settingsSlug, setSettingsSlug] = useState("");
  const [settingsCity, setSettingsCity] = useState("");
  const [settingsDescription, setSettingsDescription] = useState("");
  const [settingsVisibility, setSettingsVisibility] = useState<ClubVisibility>("public");
  const [settingsMaxPlayers, setSettingsMaxPlayers] = useState("15");
  const [settingsDuration, setSettingsDuration] = useState("90");
  const [settingsRate, setSettingsRate] = useState("600");
  const [savingSettings, setSavingSettings] = useState(false);
  const [confirmArchive, setConfirmArchive] = useState(false);
  const [archiving, setArchiving] = useState(false);

  const isSuperAdmin = Boolean(user?.is_super_admin);
  const isOwner = isSuperAdmin || Boolean(club?.my_roles?.includes("owner"));
  const isManager = Boolean(club?.my_roles?.includes("manager"));
  const canManageClub = isOwner || isManager;
  const canEditSettings = isOwner;
  const resolvedClubId = club?.id ?? null;
  const clubStatus = club?.my_status ?? null;

  const populateSettingsForm = useCallback((c: ClubDetail) => {
    setSettingsName(c.name || "");
    setSettingsSlug(c.slug || "");
    setSettingsCity(c.city || "");
    setSettingsDescription(c.description || "");
    setSettingsVisibility(c.visibility || "public");
    setSettingsMaxPlayers(String(c.default_max_players ?? 15));
    setSettingsDuration(String(c.default_duration_minutes ?? 90));
    setSettingsRate(String(c.default_hourly_rate ?? 600));
  }, []);

  const loadClub = useCallback(
    async (options?: { syncSettingsForm?: boolean }) => {
      if (!clubId) return;
      const syncSettingsForm = options?.syncSettingsForm ?? false;
      if (syncSettingsForm) {
        setLoadingClub(true);
        setClubError(null);
      }
      try {
        const data = await apiRequest<ClubDetail>(`/clubs/${encodeURIComponent(clubId)}`);
        setClub(data);
        if (syncSettingsForm) {
          populateSettingsForm(data);
        }
      } catch (err: any) {
        if (syncSettingsForm) {
          setClubError(err?.message || "Клуб не найден или доступ ограничен");
        }
      } finally {
        if (syncSettingsForm) {
          setLoadingClub(false);
        }
      }
    },
    [clubId, populateSettingsForm]
  );

  const loadGames = useCallback(async () => {
    if (!resolvedClubId) return;
    setLoadingGames(true);
    setGamesError(null);
    try {
      const data = await apiRequest<GameSummary[]>(
        `/games/my?club_id=${encodeURIComponent(resolvedClubId)}`
      );
      setGames(data);
    } catch (err: any) {
      setGamesError(err?.message || "Не удалось загрузить игры клуба");
    } finally {
      setLoadingGames(false);
    }
  }, [resolvedClubId]);

  const loadMembers = useCallback(async () => {
    if (!resolvedClubId) return;
    setLoadingMembers(true);
    setMembersError(null);
    try {
      const data = await apiRequest<ClubMember[]>(
        `/clubs/${encodeURIComponent(resolvedClubId)}/members`
      );
      setMembers(data);
    } catch (err: any) {
      setMembersError(err?.message || "Не удалось загрузить состав клуба");
    } finally {
      setLoadingMembers(false);
    }
  }, [resolvedClubId]);

  const loadManageData = useCallback(async () => {
    if (!resolvedClubId || !canManageClub) return;
    setLoadingManage(true);
    setManageError(null);
    try {
      const [reqData, invData, chatsData] = await Promise.all([
        apiRequest<ClubMember[]>(`/clubs/${encodeURIComponent(resolvedClubId)}/requests`),
        apiRequest<ClubInvite[]>(`/clubs/${encodeURIComponent(resolvedClubId)}/invites`),
        apiRequest<ClubChatsResponse>(`/clubs/${encodeURIComponent(resolvedClubId)}/chats`),
      ]);
      setRequests(reqData);
      setInvites(invData);
      setChats(chatsData);
    } catch (err: any) {
      setManageError(err?.message || "Не удалось загрузить данные управления");
    } finally {
      setLoadingManage(false);
    }
  }, [resolvedClubId, canManageClub]);

  useEffect(() => {
    loadClub({ syncSettingsForm: true });
  }, [loadClub]);

  useEffect(() => {
    if (!resolvedClubId) return;
    const isActiveOrAdmin = clubStatus === "active" || isSuperAdmin;
    if (!isActiveOrAdmin) return;

    if (activeTab === "games") {
      loadGames();
    } else if (activeTab === "members") {
      loadMembers();
    } else if (activeTab === "manage" && canManageClub) {
      loadManageData();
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

  // Also fetch pending requests count once for managers/owners so the tab badge stays informative
  useEffect(() => {
    if (!resolvedClubId || !canManageClub) return;
    if (clubStatus !== "active" && !isSuperAdmin) return;
    apiRequest<ClubMember[]>(`/clubs/${encodeURIComponent(resolvedClubId)}/requests`)
      .then(setRequests)
      .catch(() => {
        // non-blocking
      });
  }, [resolvedClubId, clubStatus, canManageClub, isSuperAdmin]);

  // Role editor handler
  const handleToggleMemberRole = async (member: ClubMember, role: ClubRole) => {
    if (!resolvedClubId) return;
    const hasRole = member.roles.includes(role);
    const nextRoles = hasRole
      ? member.roles.filter((r) => r !== role)
      : [...member.roles, role];

    if (nextRoles.length === 0) {
      setMembersError("У участника должна оставаться хотя бы одна роль");
      return;
    }

    setSavingRoleUserId(member.user_id);
    setMembersError(null);
    try {
      const updated = await apiRequest<ClubMember>(
        `/clubs/${encodeURIComponent(resolvedClubId)}/members/${encodeURIComponent(member.user_id)}`,
        {
          method: "PATCH",
          body: JSON.stringify({ roles: nextRoles }),
        }
      );
      setMembers((prev) => prev.map((m) => (m.user_id === updated.user_id ? updated : m)));
      hapticNotification("success");
      if (member.user_id === user?.id) {
        await loadClub();
      }
    } catch (err: any) {
      hapticNotification("error");
      setMembersError(err?.message || "Не удалось обновить роли участника");
    } finally {
      setSavingRoleUserId(null);
    }
  };

  const handleRemoveMember = async (member: ClubMember) => {
    if (!resolvedClubId) return;
    setRemovingUserId(member.user_id);
    setMembersError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/members/${encodeURIComponent(member.user_id)}`,
        { method: "DELETE" }
      );
      hapticNotification("success");
      setConfirmRemoveUserId(null);
      if (member.user_id === user?.id && !isSuperAdmin) {
        navigate("/cabinet/clubs", { replace: true });
        return;
      }
      setMembers((prev) => prev.filter((m) => m.user_id !== member.user_id));
      await loadClub();
    } catch (err: any) {
      hapticNotification("error");
      setMembersError(err?.message || "Не удалось удалить участника");
    } finally {
      setRemovingUserId(null);
    }
  };

  const handleRequestAction = async (membershipId: string, action: "approve" | "reject") => {
    if (!resolvedClubId) return;
    setBusyRequestId(membershipId);
    setManageError(null);
    setManageNotice(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/requests/${encodeURIComponent(membershipId)}/${action}`,
        { method: "POST" }
      );
      hapticNotification("success");
      setRequests((prev) => prev.filter((r) => r.id !== membershipId));
      setManageNotice(action === "approve" ? "Заявка одобрена" : "Заявка отклонена");
      await Promise.all([loadClub(), loadMembers()]);
    } catch (err: any) {
      hapticNotification("error");
      setManageError(err?.message || "Не удалось обработать заявку");
    } finally {
      setBusyRequestId(null);
    }
  };

  const handleToggleInviteRole = (role: ClubRole) => {
    setInviteRoles((prev) => {
      if (prev.includes(role)) {
        if (prev.length === 1) return prev;
        return prev.filter((r) => r !== role);
      }
      return [...prev, role];
    });
  };

  const handleCreateInvite = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedClubId) return;

    const trimmedMaxUses = inviteMaxUses.trim();
    let parsedMaxUses: number | null = null;
    if (trimmedMaxUses) {
      parsedMaxUses = Number(trimmedMaxUses);
      if (!Number.isInteger(parsedMaxUses) || parsedMaxUses < 1) {
        setManageError("Лимит использований должен быть положительным целым числом");
        return;
      }
    }

    let expiresAt: string | null = null;
    if (inviteExpiryDays !== "none") {
      const days = Number(inviteExpiryDays);
      if (days > 0) {
        expiresAt = new Date(Date.now() + days * 24 * 60 * 60 * 1000).toISOString();
      }
    }

    setCreatingInvite(true);
    setManageError(null);
    setManageNotice(null);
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
      setInviteMaxUses("");
      hapticNotification("success");
      setManageNotice("Пригласительная ссылка создана");
    } catch (err: any) {
      hapticNotification("error");
      setManageError(err?.message || "Не удалось создать приглашение");
    } finally {
      setCreatingInvite(false);
    }
  };

  const handleCopyInvite = async (invite: ClubInvite) => {
    const url = `${window.location.origin}/invite/${invite.token}`;
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInviteId(invite.id);
      setTimeout(() => {
        setCopiedInviteId((curr) => (curr === invite.id ? null : curr));
      }, 2000);
    } catch {
      setManageError(`Скопируйте ссылку вручную: ${url}`);
    }
  };

  const handleRevokeInvite = async (inviteId: string) => {
    if (!resolvedClubId) return;
    setRevokingInviteId(inviteId);
    setManageError(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/invites/${encodeURIComponent(inviteId)}`,
        { method: "DELETE" }
      );
      setInvites((prev) => prev.filter((inv) => inv.id !== inviteId));
      hapticNotification("success");
    } catch (err: any) {
      hapticNotification("error");
      setManageError(err?.message || "Не удалось отозвать приглашение");
    } finally {
      setRevokingInviteId(null);
    }
  };

  const handleLinkChat = async (chatId: number) => {
    if (!resolvedClubId) return;
    setBusyChatId(chatId);
    setManageError(null);
    setManageNotice(null);
    try {
      const linked = await apiRequest(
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
      hapticNotification("success");
      setManageNotice("Чат привязан к клубу");
    } catch (err: any) {
      hapticNotification("error");
      setManageError(err?.message || "Не удалось привязать чат");
    } finally {
      setBusyChatId(null);
    }
  };

  const handleUnlinkChat = async (chatId: number) => {
    if (!resolvedClubId) return;
    setBusyChatId(chatId);
    setManageError(null);
    setManageNotice(null);
    try {
      await apiRequest(
        `/clubs/${encodeURIComponent(resolvedClubId)}/chats/${chatId}`,
        { method: "DELETE" }
      );
      const removed = chats.linked_chats.find((c) => c.chat_id === chatId);
      setChats((prev) => ({
        linked_chats: prev.linked_chats.filter((c) => c.chat_id !== chatId),
        available_chats: removed
          ? [...prev.available_chats, { ...removed, club_id: null }]
          : prev.available_chats,
      }));
      hapticNotification("success");
      setManageNotice("Чат отвязан от клуба");
    } catch (err: any) {
      hapticNotification("error");
      setManageError(err?.message || "Не удалось отвязать чат");
    } finally {
      setBusyChatId(null);
    }
  };

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!resolvedClubId || !canEditSettings) return;

    const trimmedName = settingsName.trim();
    const trimmedSlug = settingsSlug.trim();
    if (!trimmedName) {
      setManageError("Название клуба не может быть пустым");
      return;
    }
    if (!trimmedSlug) {
      setManageError("Короткая ссылка (slug) не может быть пустой");
      return;
    }

    const parsedMaxPlayers = Number(settingsMaxPlayers);
    const parsedDuration = Number(settingsDuration);
    const parsedRate = Number(settingsRate);

    if (!Number.isInteger(parsedMaxPlayers) || parsedMaxPlayers < 2 || parsedMaxPlayers > 60) {
      setManageError("Лимит игроков по умолчанию: от 2 до 60");
      return;
    }
    if (!Number.isInteger(parsedDuration) || parsedDuration < 15 || parsedDuration > 480) {
      setManageError("Длительность по умолчанию: от 15 до 480 минут");
      return;
    }
    if (!Number.isInteger(parsedRate) || parsedRate < 0 || parsedRate > 100000) {
      setManageError("Ставка аренды: от 0 до 100000");
      return;
    }

    setSavingSettings(true);
    setManageError(null);
    setManageNotice(null);
    try {
      const updated = await apiRequest<ClubDetail>(`/clubs/${encodeURIComponent(resolvedClubId)}`, {
        method: "PATCH",
        body: JSON.stringify({
          name: trimmedName,
          slug: trimmedSlug,
          city: settingsCity.trim() || null,
          description: settingsDescription.trim() || null,
          visibility: settingsVisibility,
          default_max_players: parsedMaxPlayers,
          default_duration_minutes: parsedDuration,
          default_hourly_rate: parsedRate,
        }),
      });
      setClub(updated);
      populateSettingsForm(updated);
      hapticNotification("success");
      setManageNotice("Настройки клуба сохранены");
    } catch (err: any) {
      hapticNotification("error");
      setManageError(err?.message || "Не удалось сохранить настройки клуба");
    } finally {
      setSavingSettings(false);
    }
  };

  const handleArchiveClub = async () => {
    if (!resolvedClubId || !canEditSettings) return;
    setArchiving(true);
    setManageError(null);
    try {
      await apiRequest(`/clubs/${encodeURIComponent(resolvedClubId)}`, { method: "DELETE" });
      hapticNotification("success");
      navigate("/cabinet/clubs", { replace: true });
    } catch (err: any) {
      hapticNotification("error");
      setManageError(err?.message || "Не удалось архивировать клуб");
    } finally {
      setArchiving(false);
    }
  };

  if (loadingClub) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[50vh] gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400">Загружаем кабинет клуба...</p>
      </div>
    );
  }

  if (clubError || !club) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-4">
        <div className="w-12 h-12 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 flex items-center justify-center mx-auto">
          <AlertCircle className="w-6 h-6" />
        </div>
        <h2 className="text-lg font-bold text-white">Нет доступа к клубу</h2>
        <p className="text-xs text-slate-400">{clubError || "Клуб не найден"}</p>
        <Link
          to="/cabinet/clubs"
          className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Мои клубы
        </Link>
      </div>
    );
  }

  if (club.my_status !== "active" && !isSuperAdmin) {
    return (
      <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center space-y-4">
        <h2 className="text-lg font-bold text-white">{club.name}</h2>
        <p className="text-xs text-slate-400">
          {club.my_status === "pending"
            ? "Ваша заявка на вступление ещё рассматривается руководством клуба."
            : "Вы не являетесь активным участником этого клуба."}
        </p>
        <div className="flex items-center justify-center gap-2">
          <Link
            to={`/clubs/${club.slug || club.id}`}
            className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition"
          >
            Страница клуба
          </Link>
          <Link
            to="/cabinet/clubs"
            className="px-4 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition"
          >
            Мои клубы
          </Link>
        </div>
      </div>
    );
  }

  const initials = (club.name || "FC").slice(0, 2).toUpperCase();

  return (
    <div className="space-y-6">
      {/* Breadcrumb & Club Header */}
      <div className="space-y-3">
        <Link
          to="/cabinet/clubs"
          className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-400 hover:text-white transition"
        >
          <ArrowLeft className="w-4 h-4" />
          Все мои клубы
        </Link>

        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 shadow-xl space-y-5">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div className="flex items-start gap-4 min-w-0">
              {club.logo_url ? (
                <img
                  src={club.logo_url}
                  alt={club.name}
                  className="w-14 h-14 rounded-2xl object-cover border border-slate-700 shrink-0"
                />
              ) : (
                <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-emerald-600 to-teal-400 flex items-center justify-center text-white font-extrabold text-lg shrink-0 shadow-lg shadow-emerald-500/20">
                  {initials}
                </div>
              )}

              <div className="min-w-0 space-y-1.5">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="text-xl font-extrabold text-white truncate">{club.name}</h2>
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-slate-800 text-slate-300 text-[10px] font-semibold">
                    {club.visibility === "private" ? (
                      <>
                        <Lock className="w-3 h-3 text-amber-400" />
                        Закрытый
                      </>
                    ) : (
                      <>
                        <Globe className="w-3 h-3 text-sky-400" />
                        Публичный
                      </>
                    )}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-3 text-xs text-slate-400">
                  {club.city && (
                    <span className="inline-flex items-center gap-1">
                      <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                      {club.city}
                    </span>
                  )}
                  {typeof club.members_count === "number" && (
                    <span className="inline-flex items-center gap-1">
                      <Users className="w-3.5 h-3.5 text-slate-500" />
                      {club.members_count} уч.
                    </span>
                  )}
                </div>

                {club.my_roles.length > 0 && (
                  <div className="flex flex-wrap gap-1 pt-0.5">
                    {club.my_roles.map((r) => (
                      <span
                        key={r}
                        className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${CLUB_ROLE_BADGE_CLASSES[r]}`}
                      >
                        {CLUB_ROLE_LABELS[r] || r}
                      </span>
                    ))}
                  </div>
                )}
              </div>
            </div>

            {canManageClub && (
              <button
                type="button"
                onClick={() => setShowCreateGameModal(true)}
                className="shrink-0 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 transition inline-flex items-center justify-center gap-1.5"
              >
                <PlusCircle className="w-4 h-4" />
                Создать игру клуба
              </button>
            )}
          </div>

          {/* Tabs */}
          <div className="flex flex-wrap gap-2 pt-3 border-t border-slate-800">
            <button
              type="button"
              onClick={() => setActiveTab("games")}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                activeTab === "games"
                  ? "bg-emerald-500 text-white shadow-sm"
                  : "bg-slate-800/80 text-slate-400 hover:text-white"
              }`}
            >
              <Calendar className="w-3.5 h-3.5" />
              Игры
            </button>

            <button
              type="button"
              onClick={() => setActiveTab("members")}
              className={`px-4 py-2 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                activeTab === "members"
                  ? "bg-emerald-500 text-white shadow-sm"
                  : "bg-slate-800/80 text-slate-400 hover:text-white"
              }`}
            >
              <Users className="w-3.5 h-3.5" />
              Состав и роли
            </button>

            {canManageClub && (
              <button
                type="button"
                onClick={() => setActiveTab("manage")}
                className={`px-4 py-2 rounded-xl text-xs font-bold transition inline-flex items-center gap-1.5 ${
                  activeTab === "manage"
                    ? "bg-emerald-500 text-white shadow-sm"
                    : "bg-slate-800/80 text-slate-400 hover:text-white"
                }`}
              >
                <Settings className="w-3.5 h-3.5" />
                Управление
                {requests.length > 0 && (
                  <span className="ml-1 px-1.5 py-0.2 rounded-full bg-amber-500 text-slate-950 text-[10px] font-extrabold">
                    {requests.length}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>
      </div>

      {/* Tab 1: Games */}
      {activeTab === "games" && (
        <div className="space-y-4">
          {gamesError && (
            <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{gamesError}</span>
            </div>
          )}

          {loadingGames ? (
            <div className="flex items-center justify-center p-10 text-slate-400 text-xs gap-2">
              <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
              Загружаем игры клуба...
            </div>
          ) : games.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center space-y-3">
              <p className="text-sm font-bold text-slate-200">Активных игр клуба пока нет</p>
              <p className="text-xs text-slate-400">
                {canManageClub
                  ? "Создайте первый матч клуба, и участники получат уведомление."
                  : "Организаторы клуба скоро опубликуют ближайший сбор."}
              </p>
              {canManageClub && (
                <button
                  type="button"
                  onClick={() => setShowCreateGameModal(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold transition"
                >
                  <PlusCircle className="w-4 h-4" />
                  Создать игру клуба
                </button>
              )}
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-3">
              {games.map((g) => (
                <Link
                  key={g.id}
                  to={`/cabinet/games/${g.id}`}
                  className="bg-slate-900 border border-slate-800 hover:border-emerald-500/40 rounded-2xl p-5 transition flex flex-col sm:flex-row sm:items-center justify-between gap-4"
                >
                  <div className="space-y-1.5 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 border border-emerald-500/20 font-bold uppercase tracking-wider">
                        {g.status_label}
                      </span>
                      <span className="text-xs font-semibold text-emerald-400">
                        {g.format_description}
                      </span>
                    </div>
                    <h4 className="text-base font-bold text-white truncate">{g.title}</h4>
                    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-slate-400">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="w-3.5 h-3.5 text-slate-500" />
                        {formatDateTime(g.start_at)}
                      </span>
                      {g.location?.title && (
                        <span className="inline-flex items-center gap-1">
                          <MapPin className="w-3.5 h-3.5 text-emerald-400" />
                          {g.location.title}
                        </span>
                      )}
                    </div>
                  </div>

                  <div className="flex items-center gap-3 shrink-0">
                    <div className="text-right">
                      <p className="text-sm font-mono font-bold text-white">
                        {g.confirmed_count}/{g.max_players}
                      </p>
                      {g.reserve_count > 0 && (
                        <p className="text-[11px] text-amber-400 font-medium">
                          Резерв: {g.reserve_count}
                        </p>
                      )}
                    </div>
                    <span className="px-3.5 py-2 rounded-xl bg-slate-800 text-emerald-300 text-xs font-bold">
                      Открыть →
                    </span>
                  </div>
                </Link>
              ))}
            </div>
          )}
        </div>
      )}

      {/* Tab 2: Members & Roles */}
      {activeTab === "members" && (
        <div className="space-y-4">
          {membersError && (
            <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{membersError}</span>
            </div>
          )}

          {loadingMembers ? (
            <div className="flex items-center justify-center p-10 text-slate-400 text-xs gap-2">
              <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
              Загружаем участников клуба...
            </div>
          ) : members.length === 0 ? (
            <div className="bg-slate-900 border border-slate-800 rounded-3xl p-8 text-center text-xs text-slate-400">
              В клубе пока нет активных участников.
            </div>
          ) : (
            <div className="space-y-3">
              {members.map((member) => {
                const memberInitials = (member.display_name || "И").slice(0, 2).toUpperCase();
                const isSelf = member.user_id === user?.id;
                const targetHasPrivileged =
                  member.roles.includes("owner") || member.roles.includes("manager");
                const canRemoveThisMember =
                  isOwner || isSelf || (isManager && !targetHasPrivileged);
                const isSavingRole = savingRoleUserId === member.user_id;
                const isConfirmingRemove = confirmRemoveUserId === member.user_id;
                const isRemoving = removingUserId === member.user_id;

                return (
                  <div
                    key={member.id}
                    className="bg-slate-900 border border-slate-800 rounded-2xl p-4 sm:p-5 space-y-3"
                  >
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                      <div className="flex items-center gap-3 min-w-0">
                        {member.avatar_url ? (
                          <img
                            src={member.avatar_url}
                            alt={member.display_name}
                            className="w-10 h-10 rounded-xl object-cover border border-slate-700 shrink-0"
                          />
                        ) : (
                          <div className="w-10 h-10 rounded-xl bg-slate-800 border border-slate-700 flex items-center justify-center text-xs font-bold text-slate-300 shrink-0">
                            {memberInitials}
                          </div>
                        )}

                        <div className="min-w-0 space-y-0.5">
                          <div className="flex items-center gap-2">
                            <Link
                              to={`/cabinet/players/${member.user_id}`}
                              className="text-sm font-bold text-white hover:text-emerald-300 underline decoration-slate-700 hover:decoration-emerald-400 transition truncate"
                            >
                              {member.display_name || "Игрок"}
                            </Link>
                            {isSelf && (
                              <span className="text-[10px] px-1.5 py-0.2 rounded bg-slate-800 text-slate-400">
                                вы
                              </span>
                            )}
                          </div>

                          <div className="flex flex-wrap items-center gap-2">
                            <PositionBadges
                              primaryPosition={member.player_profile?.primary_position}
                              secondaryPositions={member.player_profile?.secondary_positions}
                              variant="inline"
                              emptyLabel="Амплуа не указано"
                            />
                            {member.roles.includes("coach") &&
                              member.coach_profile?.specialization && (
                                <span className="text-[11px] text-purple-300">
                                  · {member.coach_profile.specialization}
                                </span>
                              )}
                          </div>
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        {member.roles.map((r) => (
                          <span
                            key={r}
                            className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${CLUB_ROLE_BADGE_CLASSES[r]}`}
                          >
                            {CLUB_ROLE_LABELS[r] || r}
                          </span>
                        ))}
                      </div>
                    </div>

                    {(canManageClub || canRemoveThisMember) && (
                      <div className="pt-3 border-t border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                        {canManageClub ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="text-[11px] text-slate-500 mr-1">Роли:</span>
                            {ALL_CLUB_ROLES.map((role) => {
                              const checked = member.roles.includes(role);
                              const isPrivilegedRole = role === "owner" || role === "manager";
                              const lockedByMatrix = !isOwner && isPrivilegedRole;
                              const isOnlyRole = checked && member.roles.length === 1;
                              const disabled = isSavingRole || lockedByMatrix || isOnlyRole;

                              return (
                                <label
                                  key={role}
                                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg border text-[11px] font-medium transition ${
                                    checked
                                      ? "bg-slate-800 border-slate-700 text-slate-200"
                                      : "bg-slate-950/60 border-slate-800/80 text-slate-400"
                                  } ${
                                    disabled
                                      ? "opacity-50 cursor-not-allowed"
                                      : "cursor-pointer hover:border-emerald-500/40"
                                  }`}
                                >
                                  <input
                                    type="checkbox"
                                    checked={checked}
                                    disabled={disabled}
                                    onChange={() => handleToggleMemberRole(member, role)}
                                    className="rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                                  />
                                  <span>{CLUB_ROLE_LABELS[role]}</span>
                                </label>
                              );
                            })}
                          </div>
                        ) : (
                          <div />
                        )}

                        {canRemoveThisMember && (
                          <div className="flex items-center gap-2 shrink-0">
                            {isConfirmingRemove ? (
                              <>
                                <button
                                  type="button"
                                  disabled={isRemoving}
                                  onClick={() => handleRemoveMember(member)}
                                  className="px-3 py-1.5 rounded-lg bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white text-[11px] font-bold transition"
                                >
                                  {isRemoving
                                    ? "Удаляем..."
                                    : isSelf
                                    ? "Да, выйти"
                                    : "Да, удалить"}
                                </button>
                                <button
                                  type="button"
                                  disabled={isRemoving}
                                  onClick={() => setConfirmRemoveUserId(null)}
                                  className="px-2.5 py-1.5 rounded-lg bg-slate-800 text-slate-300 text-[11px] font-semibold hover:text-white transition"
                                >
                                  Отмена
                                </button>
                              </>
                            ) : (
                              <button
                                type="button"
                                onClick={() => setConfirmRemoveUserId(member.user_id)}
                                className="px-3 py-1.5 rounded-lg bg-slate-800 hover:bg-red-500/15 hover:text-red-300 border border-slate-700 hover:border-red-500/30 text-slate-400 text-[11px] font-semibold transition inline-flex items-center gap-1"
                              >
                                <Trash2 className="w-3 h-3" />
                                {isSelf ? "Покинуть клуб" : "Удалить"}
                              </button>
                            )}
                          </div>
                        )}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* Tab 3: Management (owner / manager only) */}
      {activeTab === "manage" && canManageClub && (
        <div className="space-y-6">
          {manageError && (
            <div className="p-3.5 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 shrink-0" />
              <span>{manageError}</span>
            </div>
          )}

          {manageNotice && (
            <div className="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/20 text-emerald-300 text-xs flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{manageNotice}</span>
            </div>
          )}

          {loadingManage && (
            <div className="flex items-center justify-center p-6 text-slate-400 text-xs gap-2">
              <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
              Загружаем инструменты управления...
            </div>
          )}

          {/* Section 1: Pending Join Requests */}
          <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-4">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <UserCheck className="w-4 h-4 text-emerald-400" />
                Заявки на вступление ({requests.length})
              </h3>
            </div>

            {requests.length === 0 ? (
              <p className="text-xs text-slate-500">Нет новых заявок на рассмотрении.</p>
            ) : (
              <div className="space-y-2.5">
                {requests.map((req) => {
                  const busy = busyRequestId === req.id;
                  return (
                    <div
                      key={req.id}
                      className="p-3.5 rounded-2xl bg-slate-950/70 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1">
                        <p className="text-xs font-bold text-white">
                          {req.display_name || "Игрок"}
                        </p>
                        <div className="flex flex-wrap items-center gap-2">
                          <PositionBadges
                            primaryPosition={req.player_profile?.primary_position}
                            secondaryPositions={req.player_profile?.secondary_positions}
                            variant="inline"
                            emptyLabel="Амплуа не указано"
                          />
                          {req.created_at && (
                            <span className="text-[11px] text-slate-500">
                              · {formatDateTime(req.created_at)}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRequestAction(req.id, "approve")}
                          className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold transition inline-flex items-center gap-1.5"
                        >
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Одобрить
                        </button>
                        <button
                          type="button"
                          disabled={busy}
                          onClick={() => handleRequestAction(req.id, "reject")}
                          className="px-3.5 py-2 rounded-xl bg-slate-800 hover:bg-red-500/15 hover:text-red-300 border border-slate-700 hover:border-red-500/30 disabled:opacity-50 text-slate-300 text-xs font-semibold transition inline-flex items-center gap-1.5"
                        >
                          <XCircle className="w-3.5 h-3.5" />
                          Отклонить
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 2: Invite Links */}
          <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-5">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <UserPlus className="w-4 h-4 text-emerald-400" />
                Пригласительные ссылки
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Создавайте ссылки для мгновенного вступления в клуб с заданными ролями.
              </p>
            </div>

            <form
              onSubmit={handleCreateInvite}
              className="p-4 rounded-2xl bg-slate-950/70 border border-slate-800 space-y-4"
            >
              <div className="space-y-2">
                <label className="text-[11px] font-semibold text-slate-300 block">
                  Роли при вступлении
                </label>
                <div className="flex flex-wrap gap-2">
                  {ALL_CLUB_ROLES.map((role) => {
                    const checked = inviteRoles.includes(role);
                    const locked = !isOwner && (role === "owner" || role === "manager");
                    return (
                      <label
                        key={role}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                          checked
                            ? "bg-emerald-500/15 border-emerald-500/40 text-emerald-200"
                            : "bg-slate-900 border-slate-800 text-slate-400"
                        } ${locked ? "opacity-45 cursor-not-allowed" : "cursor-pointer"}`}
                      >
                        <input
                          type="checkbox"
                          checked={checked}
                          disabled={locked}
                          onChange={() => handleToggleInviteRole(role)}
                          className="rounded border-slate-600 bg-slate-900 text-emerald-500 focus:ring-emerald-500"
                        />
                        <span>{CLUB_ROLE_LABELS[role]}</span>
                      </label>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 items-end">
                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Лимит использований
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={inviteMaxUses}
                    onChange={(e) => setInviteMaxUses(e.target.value)}
                    placeholder="Без лимита"
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-xs placeholder:text-slate-500 focus:outline-none focus:border-emerald-500"
                  />
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Срок действия
                  </label>
                  <select
                    value={inviteExpiryDays}
                    onChange={(e) => setInviteExpiryDays(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-slate-900 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500"
                  >
                    <option value="1">1 день</option>
                    <option value="7">7 дней</option>
                    <option value="30">30 дней</option>
                    <option value="none">Бессрочно</option>
                  </select>
                </div>

                <button
                  type="submit"
                  disabled={creatingInvite}
                  className="py-2.5 px-4 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold transition"
                >
                  {creatingInvite ? "Создаём..." : "Создать ссылку"}
                </button>
              </div>
            </form>

            {invites.length === 0 ? (
              <p className="text-xs text-slate-500">Активных приглашений пока нет.</p>
            ) : (
              <div className="space-y-2.5">
                {invites.map((inv) => {
                  const fullUrl = `${window.location.origin}/invite/${inv.token}`;
                  const isCopied = copiedInviteId === inv.id;
                  const isRevoking = revokingInviteId === inv.id;
                  return (
                    <div
                      key={inv.id}
                      className="p-3.5 rounded-2xl bg-slate-950/60 border border-slate-800 flex flex-col sm:flex-row sm:items-center justify-between gap-3"
                    >
                      <div className="min-w-0 space-y-1.5">
                        <div className="flex flex-wrap items-center gap-1.5">
                          {inv.default_roles.map((r) => (
                            <span
                              key={r}
                              className={`text-[10px] px-2 py-0.5 rounded-full font-semibold ${CLUB_ROLE_BADGE_CLASSES[r]}`}
                            >
                              {CLUB_ROLE_LABELS[r] || r}
                            </span>
                          ))}
                          <span className="text-[11px] text-slate-400">
                            · Использовано: {inv.uses_count}
                            {inv.max_uses != null ? ` / ${inv.max_uses}` : " (без лимита)"}
                          </span>
                          {inv.expires_at && (
                            <span className="text-[11px] text-slate-500">
                              · до {formatDateTime(inv.expires_at)}
                            </span>
                          )}
                        </div>
                        <p className="text-xs font-mono text-slate-300 truncate">{fullUrl}</p>
                      </div>

                      <div className="flex items-center gap-2 shrink-0">
                        <button
                          type="button"
                          onClick={() => handleCopyInvite(inv)}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition inline-flex items-center gap-1.5"
                        >
                          {isCopied ? (
                            <>
                              <Check className="w-3.5 h-3.5 text-emerald-400" />
                              Скопировано
                            </>
                          ) : (
                            <>
                              <Copy className="w-3.5 h-3.5" />
                              Копировать
                            </>
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isRevoking}
                          onClick={() => handleRevokeInvite(inv.id)}
                          className="px-3 py-1.5 rounded-xl bg-slate-800 hover:bg-red-500/15 hover:text-red-300 border border-slate-700 hover:border-red-500/30 disabled:opacity-50 text-slate-400 text-xs font-semibold transition"
                        >
                          {isRevoking ? "..." : "Отозвать"}
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Section 3: Telegram Chats */}
          <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-5">
            <div>
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <MessageCircle className="w-4 h-4 text-sky-400" />
                Telegram-чаты клуба
              </h3>
              <p className="text-xs text-slate-400 mt-1">
                Привяжите групповые чаты Telegram, чтобы публиковать в них карточки матчей клуба.
                Чтобы чат появился в списке доступных, добавьте в него бота.
              </p>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
              {/* Linked Chats */}
              <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
                <p className="text-xs font-bold text-slate-200">
                  Привязанные чаты ({chats.linked_chats.length})
                </p>
                {chats.linked_chats.length === 0 ? (
                  <p className="text-xs text-slate-500">Нет привязанных чатов.</p>
                ) : (
                  <div className="space-y-2">
                    {chats.linked_chats.map((chat) => (
                      <div
                        key={chat.chat_id}
                        className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">
                            {chat.title || `Чат ${chat.chat_id}`}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500">
                            {chat.type} · {chat.chat_id}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busyChatId === chat.chat_id}
                          onClick={() => handleUnlinkChat(chat.chat_id)}
                          className="shrink-0 px-2.5 py-1.5 rounded-lg bg-slate-800 hover:bg-red-500/15 hover:text-red-300 text-slate-300 text-[11px] font-semibold transition"
                        >
                          {busyChatId === chat.chat_id ? "..." : "Отвязать"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              {/* Available Chats */}
              <div className="p-4 rounded-2xl bg-slate-950/60 border border-slate-800 space-y-3">
                <p className="text-xs font-bold text-slate-200">
                  Доступные чаты ({chats.available_chats.length})
                </p>
                {chats.available_chats.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Нет свободных чатов с вашим участием.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {chats.available_chats.map((chat) => (
                      <div
                        key={chat.chat_id}
                        className="p-3 rounded-xl bg-slate-900 border border-slate-800 flex items-center justify-between gap-2"
                      >
                        <div className="min-w-0">
                          <p className="text-xs font-bold text-white truncate">
                            {chat.title || `Чат ${chat.chat_id}`}
                          </p>
                          <p className="text-[10px] font-mono text-slate-500">
                            {chat.type} · {chat.chat_id}
                          </p>
                        </div>
                        <button
                          type="button"
                          disabled={busyChatId === chat.chat_id}
                          onClick={() => handleLinkChat(chat.chat_id)}
                          className="shrink-0 px-2.5 py-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500 text-emerald-300 hover:text-white border border-emerald-500/30 text-[11px] font-bold transition inline-flex items-center gap-1"
                        >
                          <Link2 className="w-3 h-3" />
                          {busyChatId === chat.chat_id ? "..." : "Привязать"}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          </section>

          {/* Section 4: Club Settings (Owner only) */}
          {canEditSettings ? (
            <section className="bg-slate-900 border border-slate-800 rounded-3xl p-5 sm:p-6 space-y-5">
              <div className="flex items-center gap-2">
                <Shield className="w-4 h-4 text-emerald-400" />
                <h3 className="text-sm font-bold text-white">Настройки клуба</h3>
              </div>

              <form onSubmit={handleSaveSettings} className="space-y-4">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Название клуба
                    </label>
                    <input
                      type="text"
                      value={settingsName}
                      onChange={(e) => setSettingsName(e.target.value)}
                      maxLength={100}
                      required
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Короткая ссылка (slug)
                    </label>
                    <input
                      type="text"
                      value={settingsSlug}
                      onChange={(e) => setSettingsSlug(e.target.value)}
                      maxLength={100}
                      required
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Город
                    </label>
                    <input
                      type="text"
                      value={settingsCity}
                      onChange={(e) => setSettingsCity(e.target.value)}
                      maxLength={100}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Видимость
                    </label>
                    <select
                      value={settingsVisibility}
                      onChange={(e) => setSettingsVisibility(e.target.value as ClubVisibility)}
                      className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500"
                    >
                      <option value="public">Публичный (виден в каталоге)</option>
                      <option value="private">Закрытый (только по инвайтам)</option>
                    </select>
                  </div>
                </div>

                <div>
                  <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                    Описание
                  </label>
                  <textarea
                    value={settingsDescription}
                    onChange={(e) => setSettingsDescription(e.target.value)}
                    rows={3}
                    maxLength={1000}
                    className="w-full px-3.5 py-2.5 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs focus:outline-none focus:border-emerald-500 resize-none"
                  />
                </div>

                <div className="grid grid-cols-3 gap-2.5">
                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Игроков (дефолт)
                    </label>
                    <input
                      type="number"
                      min={2}
                      max={60}
                      value={settingsMaxPlayers}
                      onChange={(e) => setSettingsMaxPlayers(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Мин (дефолт)
                    </label>
                    <input
                      type="number"
                      min={15}
                      max={480}
                      value={settingsDuration}
                      onChange={(e) => setSettingsDuration(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>

                  <div>
                    <label className="text-[11px] font-semibold text-slate-300 block mb-1">
                      Грн/час
                    </label>
                    <input
                      type="number"
                      min={0}
                      max={100000}
                      value={settingsRate}
                      onChange={(e) => setSettingsRate(e.target.value)}
                      className="w-full px-3 py-2 rounded-xl bg-slate-950 border border-slate-800 text-white text-xs font-mono focus:outline-none focus:border-emerald-500"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 pt-2">
                  <button
                    type="submit"
                    disabled={savingSettings}
                    className="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold transition"
                  >
                    {savingSettings ? "Сохраняем..." : "Сохранить настройки"}
                  </button>

                  {!confirmArchive ? (
                    <button
                      type="button"
                      onClick={() => setConfirmArchive(true)}
                      className="px-4 py-2.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/25 text-red-400 text-xs font-semibold transition inline-flex items-center gap-1.5"
                    >
                      <Archive className="w-3.5 h-3.5" />
                      Архивировать клуб
                    </button>
                  ) : (
                    <div className="flex items-center gap-2">
                      <button
                        type="button"
                        disabled={archiving}
                        onClick={handleArchiveClub}
                        className="px-3.5 py-2 rounded-xl bg-red-500 hover:bg-red-400 disabled:opacity-50 text-white text-xs font-bold transition"
                      >
                        {archiving ? "Архивируем..." : "Подтвердить архивацию"}
                      </button>
                      <button
                        type="button"
                        disabled={archiving}
                        onClick={() => setConfirmArchive(false)}
                        className="px-3 py-2 rounded-xl bg-slate-800 text-slate-300 text-xs font-semibold hover:text-white transition"
                      >
                        Отмена
                      </button>
                    </div>
                  )}
                </div>
              </form>
            </section>
          ) : (
            <section className="bg-slate-900/60 border border-slate-800 rounded-3xl p-5 text-xs text-slate-400">
              Изменение базовых настроек и архивирование клуба доступны только владельцу клуба.
            </section>
          )}
        </div>
      )}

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
    </div>
  );
}
