// frontend/src/pages/CabinetPage.tsx
import React, { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  ExternalLink,
  LogIn,
  MapPin,
  RefreshCw,
  Shield,
  UserPlus,
  XCircle,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { AdminControls } from "../components/AdminControls";
import { CreateGameModal } from "../components/CreateGameModal";
import { FriendsModal } from "../components/FriendsModal";
import { PaymentBox } from "../components/PaymentBox";
import { Participant, RosterList } from "../components/RosterList";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import { parseUtcDate } from "../utils/dates";

interface CabinetPageProps {
  initialGameId?: string | null;
  inviteToken?: string | null;
  onSelectGame?: (gameId: string) => void;
}

const REGISTRATION_OPEN_STATUSES = new Set(["registration_open", "friends_allowed", "full"]);

function formatChipLabel(g: any): string {
  const title = g.title || "Матч";
  const d = parseUtcDate(g.start_at);
  if (!d) return title;
  const dateStr = d.toLocaleDateString("ru-RU", { day: "numeric", month: "short" });
  const timeStr = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${dateStr}, ${timeStr} · ${title}`;
}

function formatGameDateTime(isoString?: string): string {
  const d = parseUtcDate(isoString);
  if (!d) return "";
  const datePart = d.toLocaleDateString("ru-RU", {
    weekday: "short",
    day: "numeric",
    month: "long",
  });
  const timePart = d.toLocaleTimeString("ru-RU", { hour: "2-digit", minute: "2-digit" });
  return `${datePart}, ${timePart}`;
}

export function CabinetPage({ initialGameId, inviteToken, onSelectGame }: CabinetPageProps) {
  const { user, loading: authLoading, isAdmin, loginWithWidget } = useAuth();
  const { hapticImpact, hapticNotification } = useTelegram();
  const { bot_username, loaded: configLoaded } = useAppConfig();

  const [games, setGames] = useState<any[]>([]);
  const [gamesLoading, setGamesLoading] = useState(true);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(initialGameId || null);
  const [game, setGame] = useState<any | null>(null);
  const [loading, setLoading] = useState(true);
  const [actionLoading, setActionLoading] = useState(false);
  const [rosterActionBusy, setRosterActionBusy] = useState(false);
  const [showFriendsModal, setShowFriendsModal] = useState(false);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [widgetError, setWidgetError] = useState<string | null>(null);

  const detailReqSeqRef = React.useRef(0);

  const activeInviteFor = useCallback(
    (id: string) => (inviteToken && id === initialGameId ? inviteToken : null),
    [inviteToken, initialGameId]
  );

  // Sync selectedGameId whenever initialGameId prop changes (deep-link or schedule click)
  useEffect(() => {
    if (initialGameId) {
      setSelectedGameId(initialGameId);
    }
  }, [initialGameId]);

  // Reset state when logged out
  useEffect(() => {
    if (!user) {
      setGames([]);
      setGamesLoading(true);
      setGame(null);
      setLoading(true);
      setErrorMsg(null);
      setSelectedGameId(initialGameId || null);
    }
  }, [user, initialGameId]);

  // Load authenticated user's games list
  const loadGames = useCallback(
    async (overrideGameId?: string | null) => {
      if (!user) return [];
      setGamesLoading(true);
      try {
        const data = await apiRequest<any[]>("/games?scope=my");
        setGames(data);
        if (overrideGameId) {
          setSelectedGameId(overrideGameId);
        } else {
          setSelectedGameId((prev) => {
            if (prev) return prev;
            if (data.length > 0) return data[0].id;
            setGame(null);
            setLoading(false);
            return null;
          });
        }
        return data;
      } catch (e: any) {
        console.error(e);
        setErrorMsg((prev) => prev || e?.message || "Ошибка загрузки списка игр");
        setLoading(false);
        return [];
      } finally {
        setGamesLoading(false);
      }
    },
    [user]
  );

  // Load game detail with out-of-order response protection
  const loadGameDetail = useCallback(
    async (id: string) => {
      const seq = ++detailReqSeqRef.current;
      setLoading(true);
      setErrorMsg(null);
      try {
        const token = activeInviteFor(id);
        const query = token ? `?invite=${encodeURIComponent(token)}` : "";
        const detail = await apiRequest<any>(`/games/${id}${query}`);
        if (seq !== detailReqSeqRef.current) return;
        setGame(detail);
      } catch (e: any) {
        if (seq !== detailReqSeqRef.current) return;
        setGame(null);
        setErrorMsg(e.message || "Ошибка загрузки матча");
      } finally {
        if (seq === detailReqSeqRef.current) {
          setLoading(false);
        }
      }
    },
    [activeInviteFor]
  );

  useEffect(() => {
    if (user) {
      loadGames();
    }
  }, [user, loadGames]);

  useEffect(() => {
    if (!user) return;
    if (selectedGameId) {
      loadGameDetail(selectedGameId);
    }
  }, [user, selectedGameId, loadGameDetail]);

  // Telegram Login Widget setup for desktop browser
  const widgetRef = React.useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (authLoading || user || !configLoaded || !widgetRef.current) return;

    (window as any).onTelegramAuth = (telegramUser: any) => {
      setWidgetError(null);
      loginWithWidget(telegramUser).catch((err: any) => {
        setWidgetError(err?.message || "Не удалось войти через Telegram");
      });
    };

    const container = widgetRef.current;
    container.innerHTML = "";
    const script = document.createElement("script");
    script.id = "telegram-login-script";
    script.src = "https://telegram.org/js/telegram-widget.js?22";
    script.async = true;
    script.setAttribute("data-telegram-login", bot_username);
    script.setAttribute("data-size", "large");
    script.setAttribute("data-radius", "12");
    script.setAttribute("data-onauth", "onTelegramAuth(user)");
    script.setAttribute("data-request-access", "write");
    container.appendChild(script);

    return () => {
      delete (window as any).onTelegramAuth;
      container.innerHTML = "";
    };
  }, [authLoading, user, configLoaded, loginWithWidget, bot_username]);

  if (authLoading) {
    return (
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400">Авторизация через Telegram...</p>
      </div>
    );
  }

  // Guest / Unauthenticated screen
  if (!user) {
    return (
      <div className="max-w-md mx-auto px-4 py-12">
        <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 sm:p-8 text-center shadow-2xl">
          <div className="w-14 h-14 rounded-2xl bg-emerald-500/10 text-emerald-400 flex items-center justify-center text-2xl mx-auto mb-4 border border-emerald-500/20">
            🔐
          </div>
          <h2 className="text-lg font-bold text-white mb-2">Вход в Личный Кабинет</h2>
          <p className="text-xs text-slate-400 mb-6 leading-relaxed">
            Для записи на матчи, добавления друзей и отметки оплат авторизуйтесь через ваш Telegram-аккаунт.
          </p>

          <div className="space-y-4">
            {widgetError && (
              <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs">
                {widgetError}
              </div>
            )}
            <div className="flex justify-center py-2" ref={widgetRef} />

            <div className="relative flex py-2 items-center">
              <div className="flex-grow border-t border-slate-800"></div>
              <span className="flex-shrink mx-4 text-slate-500 text-[11px] uppercase">или</span>
              <div className="flex-grow border-t border-slate-800"></div>
            </div>

            <a
              href={`https://t.me/${bot_username}`}
              target="_blank"
              rel="noreferrer"
              className="w-full py-3 px-4 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-500 text-white font-bold text-xs flex items-center justify-center gap-2 shadow-lg shadow-emerald-500/20 hover:brightness-110 active:scale-95 transition"
            >
              <LogIn className="w-4 h-4" />
              Открыть в Telegram (@{bot_username})
            </a>

            <p className="text-[11px] text-slate-500 pt-2">
              Внутри Telegram Mini App вход происходит мгновенно без подтверждений.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const canManage = Boolean(game?.can_manage);
  const isOwner = Boolean(game?.is_owner);

  // Find current user's participant entry
  const myParticipant: Participant | undefined = game?.participants?.find(
    (p: Participant) => !p.is_masked && p.user_id === user.id && p.type === "player"
  );

  // Find user's friends
  const myFriends: Participant[] = (game?.participants || []).filter(
    (p: Participant) => !p.is_masked && p.type === "friend" && p.added_by_user_id === user.id
  );

  // Handlers
  const handleJoin = async () => {
    if (!game) return;
    setActionLoading(true);
    setErrorMsg(null);
    hapticImpact("medium");
    try {
      const token = activeInviteFor(game.id);
      const query = token ? `?invite=${encodeURIComponent(token)}` : "";
      await apiRequest(`/games/${game.id}/join${query}`, { method: "POST" });
      hapticNotification("success");
      await Promise.all([loadGameDetail(game.id), loadGames()]);
    } catch (err: any) {
      setErrorMsg(err.message || "Ошибка записи");
      hapticNotification("error");
    } finally {
      setActionLoading(false);
    }
  };

  const handleLeave = async () => {
    if (!game) return;
    setActionLoading(true);
    setErrorMsg(null);
    hapticImpact("medium");
    try {
      await apiRequest(`/games/${game.id}/leave`, { method: "POST" });
      hapticNotification("success");
      await Promise.all([loadGameDetail(game.id), loadGames()]);
    } catch (err: any) {
      setErrorMsg(err.message || "Ошибка отмены записи");
      hapticNotification("error");
    } finally {
      setActionLoading(false);
    }
  };

  const handleAddFriend = async (friendName: string) => {
    if (!game) return;
    hapticImpact("light");
    const token = activeInviteFor(game.id);
    const query = token ? `?invite=${encodeURIComponent(token)}` : "";
    await apiRequest(`/games/${game.id}/friends${query}`, {
      method: "POST",
      body: JSON.stringify({ friend_name: friendName }),
    });
    hapticNotification("success");
    await loadGameDetail(game.id);
  };

  const handleRemoveFriend = async (participantId: string) => {
    if (!game) return;
    hapticImpact("light");
    await apiRequest(`/games/${game.id}/friends/${participantId}`, {
      method: "DELETE",
    });
    hapticNotification("success");
    await loadGameDetail(game.id);
  };

  const handleTogglePayment = async (paymentMethod: "card" | "cash") => {
    if (!game) return;
    await apiRequest(`/games/${game.id}/payment/status`, {
      method: "POST",
      body: JSON.stringify({ payment_method: paymentMethod }),
    });
    await loadGameDetail(game.id);
  };

  const handleFriendTogglePayment = async (participantId: string, paymentMethod: "card" | "cash") => {
    if (!game) return;
    hapticImpact("light");
    await apiRequest(`/games/${game.id}/payment/status`, {
      method: "POST",
      body: JSON.stringify({ participant_id: participantId, payment_method: paymentMethod }),
    });
    await loadGameDetail(game.id);
  };

  const handleAdminParticipantAction = async (p: Participant, action: string) => {
    if (!game || !canManage || rosterActionBusy) return;
    const newStatus = action === "toggle_reserve" ? "reserve" : "confirmed";
    setRosterActionBusy(true);
    try {
      await apiRequest(`/admin/games/${game.id}/participants/${p.id}`, {
        method: "PATCH",
        body: JSON.stringify({ status: newStatus }),
      });
      await loadGameDetail(game.id);
    } catch (err: any) {
      setErrorMsg(err.message || "Не удалось обновить статус участника");
    } finally {
      setRosterActionBusy(false);
    }
  };

  const showGameSwitcher =
    games.length > 1 || (games.length === 1 && Boolean(selectedGameId) && games[0].id !== selectedGameId);

  const formattedStartAt = formatGameDateTime(game?.start_at);

  return (
    <div className="max-w-4xl mx-auto px-4 py-6 space-y-6">
      {/* Header bar */}
      <div className="flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-lg font-bold text-white flex items-center gap-2 truncate">
            Привет, {user.display_name || user.first_name || "Игрок"}!
          </h2>
          <p className="text-xs text-slate-400">
            {isAdmin
              ? "Супер-администратор"
              : canManage
              ? "Организатор матча"
              : "Личный кабинет игрока"}
          </p>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={() => setShowCreateModal(true)}
            className="px-3.5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white text-xs font-bold shadow-lg shadow-emerald-500/20 active:scale-95 transition flex items-center gap-1.5"
          >
            ➕ Создать игру
          </button>

          {game && (
            <button
              onClick={() => {
                void Promise.all([loadGameDetail(game.id), loadGames()]);
              }}
              disabled={loading || gamesLoading}
              className="p-2 rounded-xl bg-slate-800 text-slate-400 hover:text-white transition active:rotate-180"
              title="Обновить данные"
            >
              <RefreshCw className={`w-4 h-4 ${loading || gamesLoading ? "animate-spin" : ""}`} />
            </button>
          )}
        </div>
      </div>

      {/* Compact Horizontal Game Switcher Chips */}
      {showGameSwitcher && (
        <div className="flex items-center gap-2 overflow-x-auto pb-1">
          {games.map((g) => {
            const isSelected = g.id === selectedGameId;
            return (
              <button
                key={g.id}
                onClick={() => {
                  setSelectedGameId(g.id);
                  onSelectGame?.(g.id);
                }}
                className={`shrink-0 px-3 py-1.5 rounded-xl border text-xs transition whitespace-nowrap flex items-center gap-1.5 ${
                  isSelected
                    ? "bg-emerald-500/20 border-emerald-500/40 text-emerald-300 font-bold"
                    : "bg-slate-900 border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700"
                }`}
              >
                <span>{formatChipLabel(g)}</span>
              </button>
            );
          })}
        </div>
      )}

      {errorMsg && (
        <div className="p-3 rounded-2xl bg-red-500/10 border border-red-500/20 text-red-400 text-xs flex items-center gap-2">
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {/* Organizer Controls Panel */}
      {canManage && game && (
        <AdminControls
          gameId={game.id}
          gameStatus={game.status}
          friendsAllowed={game.friends_allowed}
          hourlyRate={game.hourly_rate}
          initialDurationMinutes={game.duration_minutes}
          initialCardNumber={game.payment_details?.card_number}
          initialRecipient={game.payment_details?.recipient}
          isPublic={Boolean(game.is_public)}
          isOwner={isOwner}
          inviteToken={game.invite_token}
          createdBy={game.created_by}
          coOrganizers={game.co_organizers || []}
          participants={game.participants || []}
          onRefresh={async () => {
            await Promise.all([loadGameDetail(game.id), loadGames()]);
          }}
        />
      )}

      {/* Main Game Detail Card */}
      {(loading || (!selectedGameId && gamesLoading)) && !game ? (
        <div className="flex items-center justify-center p-12 text-slate-400 text-xs gap-2">
          <div className="w-5 h-5 border-2 border-emerald-500 border-t-transparent rounded-full animate-spin" />
          Загрузка матча...
        </div>
      ) : !game ? (
        <div className="p-8 rounded-3xl bg-slate-900 border border-slate-800 text-center space-y-4">
          <div className="space-y-1">
            <p className="text-sm font-semibold text-slate-200">У вас пока нет активных игр</p>
            <p className="text-xs text-slate-400">
              Создайте свой первый матч или перейдите по приглашению организатора.
            </p>
          </div>
          <button
            onClick={() => setShowCreateModal(true)}
            className="inline-flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-white font-bold text-xs shadow-lg shadow-emerald-500/20 active:scale-95 transition"
          >
            ➕ Создать игру
          </button>
        </div>
      ) : (
        <div className="space-y-6">
          {/* My Status Card */}
          <div className="rounded-3xl p-6 bg-slate-900 border border-slate-800 shadow-xl">
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 mb-5">
              <div>
                <div className="flex flex-wrap items-center gap-1.5 mb-2">
                  <span className="text-[10px] px-2.5 py-0.5 rounded-full bg-emerald-500/10 text-emerald-400 font-bold uppercase tracking-wider border border-emerald-500/20 inline-block">
                    {game.status_label}
                  </span>
                  {game.club_name && (
                    game.club_id ? (
                      <Link
                        to={`/cabinet/clubs/${game.club_id}`}
                        className="inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded-full bg-indigo-500/10 hover:bg-indigo-500/20 text-indigo-300 border border-indigo-500/20 font-semibold transition"
                      >
                        <Shield className="w-3 h-3" />
                        {game.club_name}
                      </Link>
                    ) : (
                      <span className="inline-flex items-center gap-1 text-[10px] px-2.5 py-0.5 rounded-full bg-indigo-500/10 text-indigo-300 border border-indigo-500/20 font-semibold">
                        <Shield className="w-3 h-3" />
                        {game.club_name}
                      </span>
                    )
                  )}
                </div>
                <h3 className="text-xl font-extrabold text-white">{game.title}</h3>
                <p className="text-xs text-emerald-400 font-medium mt-0.5">{game.format_description}</p>
                {formattedStartAt && (
                  <p className="text-xs text-slate-400 mt-1 flex items-center gap-1.5">
                    <Calendar className="w-3.5 h-3.5 text-slate-500 shrink-0" />
                    <span>{formattedStartAt}</span>
                  </p>
                )}
                {game.location && (game.location.title || game.location.address) && (
                  <div className="flex items-center gap-1.5 text-xs text-slate-300 mt-2">
                    <MapPin className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                    <span>
                      <strong className="text-white">{game.location.title || "Стадион"}</strong>
                      {game.location.address ? ` (${game.location.address})` : ""}
                    </span>
                    {game.location.latitude && game.location.longitude && (
                      <a
                        href={`https://maps.google.com/?q=${game.location.latitude},${game.location.longitude}`}
                        target="_blank"
                        rel="noreferrer"
                        className="ml-1.5 inline-flex items-center gap-1 text-[11px] text-emerald-400 hover:text-emerald-300 underline"
                      >
                        На карте
                        <ExternalLink className="w-2.5 h-2.5" />
                      </a>
                    )}
                  </div>
                )}
              </div>

              {/* Status Badge */}
              <div className="flex items-center gap-2">
                {myParticipant?.status === "confirmed" ? (
                  <div className="px-3.5 py-2 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 text-emerald-400 text-xs font-bold flex items-center gap-1.5">
                    <CheckCircle2 className="w-4 h-4" />
                    Вы в основе (№{" "}
                    {(game.participants || [])
                      .filter((p: Participant) => p.status === "confirmed")
                      .findIndex((p: Participant) => p.id === myParticipant.id) + 1}
                    )
                  </div>
                ) : myParticipant?.status === "reserve" ? (
                  <div className="px-3.5 py-2 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-400 text-xs font-bold flex items-center gap-1.5">
                    <Clock className="w-4 h-4" />
                    Вы в резерве (№{" "}
                    {(game.participants || [])
                      .filter((p: Participant) => p.status === "reserve")
                      .findIndex((p: Participant) => p.id === myParticipant.id) + 1}
                    )
                  </div>
                ) : (
                  <div className="px-3.5 py-2 rounded-2xl bg-slate-800 text-slate-400 text-xs font-medium">
                    Вы ещё не записаны
                  </div>
                )}
              </div>
            </div>

            {/* Action Buttons */}
            {game.status === "game_started" ? (
              <div className="pt-4 border-t border-slate-800 text-center py-2.5 bg-teal-500/10 rounded-2xl border border-teal-500/20">
                <p className="text-xs font-bold text-teal-300 flex items-center justify-center gap-2">
                  <span>⚽</span> Матч начался! Запись и отмены заблокированы.
                </p>
              </div>
            ) : game.status === "finished" ? (
              <div className="pt-4 border-t border-slate-800 text-center py-2.5 bg-amber-500/10 rounded-2xl border border-amber-500/20">
                <p className="text-xs font-bold text-amber-300 flex items-center justify-center gap-2">
                  <span>🏁</span> Матч завершён. Ожидайте запуск сбора оплат.
                </p>
                {game.finish_note && (
                  <p className="text-xs text-slate-300 mt-1 italic">
                    "{game.finish_note}"
                  </p>
                )}
              </div>
            ) : game.status === "payment_collection" ? (
              <div className="pt-4 border-t border-slate-800 text-center py-2.5 bg-sky-500/10 rounded-2xl border border-sky-500/20">
                <p className="text-xs font-bold text-sky-300 flex items-center justify-center gap-2">
                  <span>💳</span> Идёт сбор оплат. Отметьте оплату ниже.
                </p>
              </div>
            ) : game.status === "registration_closed" ? (
              <div className="pt-4 border-t border-slate-800 text-center py-2.5 bg-slate-800/60 rounded-2xl border border-slate-700/60">
                <p className="text-xs font-bold text-slate-300 flex items-center justify-center gap-2">
                  <span>🔒</span> Запись закрыта организатором.
                </p>
              </div>
            ) : game.status === "cancelled" ? (
              <div className="pt-4 border-t border-slate-800 text-center py-2.5 bg-red-500/10 rounded-2xl border border-red-500/20">
                <p className="text-xs font-bold text-red-300 flex items-center justify-center gap-2">
                  <span>❌</span> Игра отменена{game.cancel_reason ? `: ${game.cancel_reason}` : "."}
                </p>
              </div>
            ) : game.status === "closed" ? (
              <div className="pt-4 border-t border-slate-800 text-center py-2.5 bg-slate-800/40 rounded-2xl border border-slate-700/40">
                <p className="text-xs font-bold text-slate-300 flex items-center justify-center gap-2">
                  <span>✅</span> Сбор оплат завершён. Игра в архиве.
                </p>
                {game.finish_note && (
                  <p className="text-xs text-slate-400 mt-1 italic">
                    "{game.finish_note}"
                  </p>
                )}
              </div>
            ) : REGISTRATION_OPEN_STATUSES.has(game.status) ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-4 border-t border-slate-800">
                {myParticipant?.status === "confirmed" || myParticipant?.status === "reserve" ? (
                  <button
                    onClick={handleLeave}
                    disabled={actionLoading}
                    className="w-full py-3 rounded-2xl bg-slate-800 hover:bg-red-500/10 hover:border-red-500/30 hover:text-red-400 text-slate-300 border border-slate-700 font-bold text-xs transition flex items-center justify-center gap-2"
                  >
                    <XCircle className="w-4 h-4" />
                    {actionLoading ? "Отменяем..." : "Отказаться от участия"}
                  </button>
                ) : (
                  <button
                    onClick={handleJoin}
                    disabled={actionLoading}
                    className="w-full py-3 rounded-2xl bg-emerald-500 hover:bg-emerald-400 text-white font-extrabold text-xs shadow-lg shadow-emerald-500/20 active:scale-95 transition flex items-center justify-center gap-2"
                  >
                    ⚽ {actionLoading ? "Записываем..." : "Буду играть (Записаться)"}
                  </button>
                )}

                {/* Friends Button (when allowed) */}
                {game.friends_allowed && (
                  <button
                    onClick={() => setShowFriendsModal(true)}
                    className="w-full py-3 rounded-2xl bg-slate-800 hover:bg-slate-700 text-slate-200 border border-slate-700 font-bold text-xs transition flex items-center justify-center gap-2"
                  >
                    <UserPlus className="w-4 h-4 text-emerald-400" />
                    Добавить друга {myFriends.length > 0 && `(${myFriends.length}/3)`}
                  </button>
                )}
              </div>
            ) : null}
          </div>

          {/* Payment Box (if open) */}
          {game.status === "payment_collection" && (
            <PaymentBox
              pricePerPlayer={game.price}
              totalCost={game.total_cost}
              cardNumber={game.payment_details?.card_number}
              recipient={game.payment_details?.recipient}
              myStatus={myParticipant?.payment_status || "pending"}
              myPaymentMethod={myParticipant?.payment_method}
              canPaySelf={myParticipant?.status === "confirmed" || myParticipant?.status === "reserve"}
              participants={game.participants || []}
              onTogglePayment={handleTogglePayment}
              myFriends={myFriends.filter((f) => f.status === "confirmed" || f.status === "reserve")}
              onFriendTogglePayment={handleFriendTogglePayment}
            />
          )}

          {/* Roster Breakdown */}
          <div className="rounded-3xl p-6 bg-slate-900 border border-slate-800 shadow-xl">
            <h4 className="text-base font-bold text-white mb-4">Текущий состав матча</h4>
            <RosterList
              participants={game.participants || []}
              maxPlayers={game.max_players}
              showPayments={game.status === "payment_collection" || game.status === "closed"}
              isAdmin={canManage && REGISTRATION_OPEN_STATUSES.has(game.status)}
              canLinkPlayers={Boolean(user)}
              onParticipantAction={handleAdminParticipantAction}
            />
          </div>
        </div>
      )}

      {/* Friends Modal */}
      <FriendsModal
        isOpen={showFriendsModal}
        onClose={() => setShowFriendsModal(false)}
        myFriends={myFriends}
        onAddFriend={handleAddFriend}
        onRemoveFriend={handleRemoveFriend}
      />

      {/* Create Game Modal */}
      <CreateGameModal
        isOpen={showCreateModal}
        onClose={() => setShowCreateModal(false)}
        onCreated={async (newGameId) => {
          setShowCreateModal(false);
          await loadGames(newGameId);
        }}
      />
    </div>
  );
}
