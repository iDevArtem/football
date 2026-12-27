import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useGameData } from "../hooks/useGameData";
// frontend/src/pages/CabinetPage.tsx
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import {
  Archive,
  CalendarPlus,
  Check,
  Copy,
  LayoutGrid,
  LockKeyhole,
  Plus,
  Send,
  Share2,
  Users,
  X,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { FriendsModal } from "../components/FriendsModal";
import { beforeKickoff, gameRoster, placeLabel, registrationStatuses } from "../components/game/lobby";
import { GameHeroBanner } from "../components/GameHeroBanner";
import { formatMatchWhen } from "../components/MatchCard";
import { PaymentBox } from "../components/PaymentBox";
import { RosterList } from "../components/RosterList";
import { GAME_STATE_MAP } from "../components/ui/Badges";
import { EmptyState } from "../components/ui/EmptyState";
import { MatchProgress } from "../components/ui/MatchMeter";
import { ModalSheet } from "../components/ui/ModalSheet";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { GameParticipant, GameSummary } from "../types/domain";
import { copyToClipboard } from "../utils/clipboard";
import { shareOrOpenTelegram } from "../utils/pwa";

const AdminControls = lazy(() =>
  import("../components/AdminControls").then(({ AdminControls }) => ({ default: AdminControls }))
);
const GameCreated = lazy(() =>
  import("../components/create-game/GameCreated").then(({ GameCreated }) => ({ default: GameCreated }))
);
const GameLobby = lazy(() =>
  import("../components/game/GameLobby").then(({ GameLobby }) => ({ default: GameLobby }))
);
const LivePanel = lazy(() => import("../components/live/LivePanel").then(({ LivePanel }) => ({ default: LivePanel })));

function gameInterval(game: GameSummary) {
  return game.live_summary?.can_open && ["running", "paused", "break_time", "review"].includes(game.live_summary.state)
    ? 20_000 : 5_000;
}

export interface CabinetPageProps {
  liveOnly?: boolean;
  initialGameId?: string | null;
  inviteToken?: string | null;
  onSelectGame?: (gameId: string) => void;
}

export function CabinetPage({
  liveOnly = false,
  initialGameId,
  inviteToken,
  onSelectGame,
}: CabinetPageProps) {
  const { limits, loaded: configLoaded, retry: retryConfig } = useAppConfig();
  const { user, loading: authLoading } = useAuth();
  const { isTma, switchInlineQuery, hapticImpact, hapticNotification } =
    useTelegram();
  const { toast } = useToast();

  const listPath = liveOnly ? "/games/my?live_only=true" : "/games?scope=my";
  const { data: games = [], loading: gamesLoading, error: listError, refresh: refreshList } =
    useGameData<GameSummary[]>(user ? listPath : null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(
    initialGameId || null
  );
  const [lobby, setLobby] = useState<boolean | null>(null);
  const [showLive, setShowLive] = useState<boolean | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [declinedByGameId, setDeclinedByGameId] = useState<
    Record<string, boolean>
  >({});
  const [actionError, setErrorMsg] = useState<string | null>(null);

  const navigate = useNavigate();
  const location = useLocation();
  const created = location.state?.createdGameId;
  const enterGame = () => navigate(location.pathname + location.search, { replace: true, state: null });
  const [showFriendsModal, setShowFriendsModal] = useState(false);
  const [showDeclineModal, setShowDeclineModal] = useState(false);
  const [showShareModal, setShowShareModal] = useState(false);

  const activeInviteFor = useCallback(
    (id: string) => (inviteToken && id === initialGameId ? inviteToken : null),
    [inviteToken, initialGameId]
  );

  useEffect(() => {
    setSelectedGameId(initialGameId || null);
    setDeclinedByGameId({});
  }, [initialGameId, user?.id]);

  useEffect(() => {
    if (!selectedGameId && games.length) setSelectedGameId(games[0].id);
  }, [selectedGameId, games]);

  const token = selectedGameId && activeInviteFor(selectedGameId);
  const query = token ? `?invite=${encodeURIComponent(token)}` : "";
  const { data: game, loading, error: detailError, errorStatus, refresh: refreshDetail } =
    useGameData<GameSummary>(
      user && selectedGameId ? `/games/${selectedGameId}${query}` : null,
      gameInterval,
    );
  const errorMsg = detailError || actionError || listError;
  const registrationOpen = Boolean(game && registrationStatuses.includes(game.status));

  useEffect(() => {
    setShowLive(null);
    setLobby(null);
    setErrorMsg(null);
    setShowShareModal(false);
    setShowDeclineModal(false);
    setShowFriendsModal(false);
  }, [selectedGameId, user?.id]);

  useEffect(() => {
    if (!registrationOpen) {
      setShowDeclineModal(false);
      setShowFriendsModal(false);
    }
  }, [registrationOpen]);

  const refreshCurrentGame = useCallback(async () => {
    await Promise.all([refreshDetail(), refreshList()]);
  }, [refreshDetail, refreshList]);

  const tabGames = useMemo(() => {
    if (!game) return games;
    if (!games.some((m) => m.id === game.id)) return [...games, game];
    return games.map((m) => m.id === game.id ? game : m);
  }, [games, game]);

  const participants = game?.participants ?? [];
  const roster = gameRoster(game, user?.id);
  const { base, reserve, mine: myParticipant } = roster;

  const myFriends: GameParticipant[] = user
    ? participants.filter(
        (p) =>
          !p.is_masked && p.type === "friend" && p.added_by_user_id === user.id &&
          (p.status === "confirmed" || p.status === "reserve")
      )
    : [];

  const friendLimit = game?.max_friends_per_game;
  const friendCount = friendLimit == null ? String(myFriends.length) : `${myFriends.length}/${friendLimit}`;

  const handleJoin = async () => {
    if (!game) return;
    setActionLoading(true);
    setErrorMsg(null);
    hapticImpact("medium");
    try {
      const token = activeInviteFor(game.id);
      const query = token ? `?invite=${encodeURIComponent(token)}` : "";
      const res = await apiRequest<{ status?: string }>(
        `/games/${game.id}/join${query}`,
        { method: "POST" }
      );
      setDeclinedByGameId((prev) => ({ ...prev, [game.id]: false }));
      hapticNotification("success");
      toast(
        res?.status === "reserve"
          ? "Вы в резерве"
          : "Вы в основном составе"
      );
      await refreshCurrentGame();
    } catch (err: any) {
      hapticNotification("error");
      const msg = err?.message || "Ошибка записи";
      setErrorMsg(msg);
      toast(msg, "error");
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
      setDeclinedByGameId((prev) => ({ ...prev, [game.id]: true }));
      setShowDeclineModal(false);
      hapticNotification("success");
      toast(myParticipant ? "Запись отменена" : "Отказ отмечен");
      await refreshCurrentGame();
    } catch (err: any) {
      hapticNotification("error");
      const msg = err?.message || "Ошибка отмены записи";
      setErrorMsg(msg);
      toast(msg, "error");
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
    await refreshCurrentGame();
  };

  const handleRemoveFriend = async (participantId: string) => {
    if (!game) return;
    hapticImpact("light");
    await apiRequest(`/games/${game.id}/friends/${participantId}`, {
      method: "DELETE",
    });
    await refreshCurrentGame();
  };

  const handleTogglePayment = async (paymentMethod: "card" | "cash") => {
    if (!game) return;
    await apiRequest(`/games/${game.id}/payment/status`, {
      method: "POST",
      body: JSON.stringify({ payment_method: paymentMethod }),
    });
    await refreshCurrentGame();
  };

  const handleFriendTogglePayment = async (
    participantId: string,
    paymentMethod: "card" | "cash"
  ) => {
    if (!game) return;
    hapticImpact("light");
    await apiRequest(`/games/${game.id}/payment/status`, {
      method: "POST",
      body: JSON.stringify({
        participant_id: participantId,
        payment_method: paymentMethod,
      }),
    });
    await refreshCurrentGame();
  };

  const shareUrl = useMemo(() => {
    if (!game) return "";
    const origin =
      typeof window !== "undefined" ? window.location.origin : "";
    const inviteSuffix =
      !game.is_public && game.invite_token
        ? `&invite=${encodeURIComponent(game.invite_token)}`
        : "";
    return `${origin}/app?game_id=${game.id}${inviteSuffix}`;
  }, [game]);

  const handleCopyShareUrl = async () => {
    if (!shareUrl) return;
    const ok = await copyToClipboard(shareUrl);
    if (ok) {
      hapticNotification("success");
      toast("Ссылка скопирована");
    } else {
      hapticNotification("error");
      toast("Не удалось скопировать ссылку", "error");
    }
  };

  const handleTelegramShare = async () => {
    if (!game) return;
    if (isTma && switchInlineQuery(`game_${game.id}`, ["groups", "users"])) {
      return;
    }
    const tgShareUrl = `https://t.me/share/url?url=${encodeURIComponent(
      shareUrl
    )}&text=${encodeURIComponent(game.title)}`;
    const outcome = await shareOrOpenTelegram({
      title: game.title,
      text: game.title,
      url: shareUrl,
      tgShareUrl,
      isTma,
      copyToClipboard,
    });
    if (outcome === "copied") {
      hapticNotification("success");
      toast("Ссылка скопирована");
    }
  };

  // Keep the result open when the game refresh switches review to finished.
  useEffect(() => {
    if (game?.live_summary?.state === "review") setShowLive((open) => open ?? true);
  }, [game?.id, game?.live_summary?.state]);

  if (authLoading) {
    return <LoadingState>Загрузка профиля…</LoadingState>;
  }

  if (!user) {
    return (
      <EmptyState
        icon={LockKeyhole}
        title="Вход в личный кабинет"
        description="Войдите или создайте аккаунт, чтобы записываться на матчи, управлять клубами и отмечать оплаты."
        action={
          <Link to="/login" className="btn primary">
            Войти или зарегистрироваться
          </Link>
        }
      />
    );
  }

  const canManage = Boolean(game?.can_manage);
  const isOwner = Boolean(game?.is_owner);
  const canUseLobby = !liveOnly && beforeKickoff(game);
  const lobbyWanted = canUseLobby && (lobby ?? (game?.id === initialGameId));
  const liveOpen = !!game?.live_summary?.can_open && (showLive ??
    (!lobbyWanted && game.live_summary.state !== "aborted" && (liveOnly || game.live_summary.state !== "final")));
  const lobbyOpen = lobbyWanted && !liveOpen;
  const statusIndex = game ? (GAME_STATE_MAP[game.status]?.index ?? 0) : 0;

  const isConfirmed = myParticipant?.status === "confirmed";
  const isReserve = myParticipant?.status === "reserve";
  const isJoined = isConfirmed || isReserve;
  const isFull = Boolean(
    game &&
      (game.status === "full" || game.confirmed_count >= game.max_players)
  );
  const userDeclined = Boolean(game && !isJoined && declinedByGameId[game.id]);

  const dockHeadingText = myParticipant
    ? placeLabel(myParticipant, base, reserve).replace(/^В /, "Вы в ")
    : userDeclined
      ? "Вы отказались"
      : isFull
        ? "Можно встать в очередь"
        : "Сможете сыграть?";
  const friendsAvailable = (game?.friends_allowed && friendLimit > 0) || myFriends.length > 0;

  const dialogs = (
    <>
      {/* Decline Confirmation Modal */}
      <ModalSheet
        open={showDeclineModal && registrationOpen}
        onClose={() => {
          if (!actionLoading) setShowDeclineModal(false);
        }}
        title="Отменить участие?"
      >
        <p className="muted">
          {isReserve ? "Вы покинете резерв." : "Ваше место освободится для первого игрока в очереди."}{" "}
          Приглашённых друзей при необходимости отмените отдельно в разделе
          «Друзья».
        </p>

        <button
          type="button"
          className="btn danger"
          disabled={actionLoading}
          onClick={() => void handleLeave()}
        >
          {actionLoading ? "Отменяем..." : "Не буду играть"}
        </button>

        <button
          type="button"
          className="btn secondary"
          disabled={actionLoading}
          onClick={() => setShowDeclineModal(false)}
        >
          Остаться
        </button>
      </ModalSheet>

      {/* Share Modal */}
      <ModalSheet
        open={showShareModal}
        onClose={() => setShowShareModal(false)}
        title="Поделиться игрой"
      >
        {game ? (
          <>
            <p className="muted">
              {game.title} ·{" "}
              {formatMatchWhen(game.start_at, game.duration_minutes).dayLabel} ·{" "}
              {formatMatchWhen(game.start_at, game.duration_minutes).time}
            </p>

            <button
              type="button"
              className="btn secondary"
              onClick={() => void handleCopyShareUrl()}
            >
              <Copy
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Скопировать ссылку</span>
            </button>

            <button
              type="button"
              className="btn primary"
              onClick={handleTelegramShare}
            >
              <Send
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Отправить в Telegram</span>
            </button>
          </>
        ) : null}
      </ModalSheet>

      <FriendsModal
        isOpen={showFriendsModal && registrationOpen}
        canAdd={Boolean(game?.friends_allowed)}
        friendCount={friendCount}
        friendLimit={friendLimit}
        limits={limits}
        onClose={() => setShowFriendsModal(false)}
        myFriends={myFriends}
        onAddFriend={handleAddFriend}
        onRemoveFriend={handleRemoveFriend}
      />
    </>
  );

  return (
    <div className={game ? "cab-match" : "cab-overview"}>
      <div className="row between wrap gamesHeading">
        <SectionHeading as="h1">{liveOnly ? "Мои табло" : "Мои игры"}</SectionHeading>
        <button
          type="button"
          className="btn primary"
          onClick={() => navigate("/games/new")}
        >
          <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
          <span>Создать игру</span>
        </button>
      </div>

      <nav className="tabs gametabs" aria-label="Выбор матча">
        {(tabGames.length > 1 || (tabGames.length === 1 && tabGames[0].id !== selectedGameId)) && (
          <select
            aria-label="Матч"
            value={selectedGameId ?? ""}
            onChange={(event) => {
              const id = event.currentTarget.value;
              setSelectedGameId(id);
              setLobby(true);
              onSelectGame?.(id);
            }}
          >
            {!tabGames.some((m) => m.id === selectedGameId) && (
              <option value={selectedGameId ?? ""} disabled>Выберите матч</option>
            )}
            {tabGames.map((m) => {
              const when = formatMatchWhen(m.start_at, m.duration_minutes);
              return (
                <option key={m.id} value={m.id}>
                  {when.dayLabel} · {when.time}{m.title ? " · " + m.title : ""}
                </option>
              );
            })}
          </select>
        )}

        <Link to="/cabinet/games/history" className="btn ghost">
          <Archive
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>История</span>
        </Link>

        {!liveOnly && !game?.live_summary?.can_open && <Link to="/cabinet/games/pitch" className="btn ghost">
          <LayoutGrid
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Расстановка · Демо</span>
        </Link>}
      </nav>

      {configLoaded && !limits && (
        <ErrorState retry={retryConfig}>Не удалось загрузить ограничения матча.</ErrorState>
      )}
      {errorStatus === 403 ? (
        <>
          <ErrorState>{detailError}</ErrorState>
          <Link className="btn primary" to="/cabinet/community">Вернуться к кличам</Link>
        </>
      ) : errorMsg && (
        <ErrorState retry={detailError || (!actionError && listError) ? refreshCurrentGame : undefined}>
          {errorMsg}
        </ErrorState>
      )}

      <Presence>{game && lobbyOpen && (canManage && created === game.id ? (
        <Suspense fallback={<LoadingState>Игра создана…</LoadingState>}>
          <GameCreated
            game={game}
            copy={handleCopyShareUrl}
            invite={handleTelegramShare}
            enter={enterGame}
            venueId={location.state.bookingVenue}
          />
        </Suspense>
      ) : (
        <Suspense fallback={<LoadingState>Открываем поле…</LoadingState>}>
          <GameLobby
            key={user.id + game.id}
            game={game}
            roster={roster}
            loading={actionLoading}
            error={errorMsg}
            declined={userDeclined}
            close={() => { setLobby(false); setShowLive(false); }}
            refresh={refreshCurrentGame}
            share={() => setShowShareModal(true)}
            join={handleJoin}
            leave={() => isJoined ? setShowDeclineModal(true) : void handleLeave()}
            friends={registrationOpen && friendsAvailable ? () => setShowFriendsModal(true) : undefined}
            guestLimit={limits?.max_guest_name_length}
            live={game.live_summary && (
              <LivePanel
                game={game}
                compact
                open={false}
                toggle={() => setShowLive(true)}
                refresh={refreshCurrentGame}
              />
            )}
          >
            {dialogs}
          </GameLobby>
        </Suspense>
      ))}</Presence>

      {(loading || (!selectedGameId && (gamesLoading || games.length > 0))) && !game ? (
        <LoadingState>{liveOnly && !selectedGameId ? "Загружаем табло…" : "Загружаем матч…"}</LoadingState>
      ) : !game && errorMsg ? null : !game ? (
        <EmptyState
          icon={CalendarPlus}
          title={liveOnly ? "Табло пока нет" : "Активных игр пока нет"}
          description={liveOnly
            ? "Здесь появятся ваши матчи, когда организатор начнёт подготовку в LIVE."
            : "Выберите открытый матч поблизости или организуйте свой."}
          action={
            <Link to="/games" className="btn primary">
              Найти игру
            </Link>
          }
        />
      ) : lobbyOpen ? null : (
        <>
          {game.live_summary && (
            <Suspense fallback={<LoadingState>Загружаем табло…</LoadingState>}>
              <LivePanel
                key={user.id + game.id}
                game={game}
                open={liveOpen}
                startAtAttendance={lobbyWanted && canManage}
                toggle={() => setShowLive(!liveOpen)}
                refresh={refreshCurrentGame}
              />
            </Suspense>
          )}
          {!liveOpen && <>
          {canUseLobby && (
            <button className="btn primary" onClick={() => { setLobby(true); setShowLive(false); }}>
              <LayoutGrid size={18} />Открыть поле игры
            </button>
          )}
          <GameHeroBanner game={game} />
          {game.payment_summary && (
            <Link
              className="btn secondary"
              to={isOwner || game.co_organizers?.includes(user.id) || myParticipant?.payment_status ||
                myFriends.some((p) => p.payment_status)
                ? "/cabinet/finance?game=" + game.id
                : "/cabinet/finance"}
            >
              Расчёты и возвраты
            </Link>
          )}

          <div className={`gameCols s${statusIndex}`}>
            <div className="stack mainCol">
              {game.payment_summary ? (
                <PaymentBox
                  summary={game.payment_summary}
                  gameStatus={game.status}
                  pricePerPlayer={game.price}
                  totalCost={game.total_cost}
                  cardNumber={game.payment_details?.card_number}
                  recipient={game.payment_details?.recipient}
                  myStatus={myParticipant?.payment_status || "pending"}
                  myPaymentMethod={myParticipant?.payment_method}
                  canPaySelf={isJoined && Boolean(myParticipant?.payment_status)}
                  managerRoster={game.can_manage ? participants : undefined}
                  onTogglePayment={handleTogglePayment}
                  myFriends={myFriends.filter((f) => f.payment_status)}
                  onFriendTogglePayment={handleFriendTogglePayment}
                />
              ) : null}

              {statusIndex > 2 ? (
                <div className="panel stack summaryPass">
                  {game.status === "cancelled" ? (
                    <>
                      <h3 className="red">Причина отмены</h3>
                      <p>
                        {game.cancel_reason || "Матч отменён организатором."}
                      </p>
                    </>
                  ) : game.status === "registration_closed" ? (
                    <p>Организатор остановил запись. Состав зафиксирован.</p>
                  ) : game.status === "game_started" ? (
                    <>
                      <b className="red">Идёт игра</b>
                      <p>
                        Изменить участие можно будет после финального свистка.
                      </p>
                    </>
                  ) : (
                    <>
                      <h3>Итоги матча</h3>
                      <p>{game.finish_note || "Игра завершена"}</p>
                    </>
                  )}
                </div>
              ) : (
                <div className="dock panel stack">
                  <div className="row between wrap">
                    <b>{dockHeadingText}</b>
                    {!game.friends_allowed ? (
                      <small className="row tiny">
                        <LockKeyhole
                          size={14}
                          strokeWidth={1.85}
                          className="i"
                          aria-hidden="true"
                        />
                        <span>Добавление друзей закрыто</span>
                      </small>
                    ) : null}
                  </div>

                  <div className="dockbuttons">
                    <button
                      type="button"
                      className={`btn ${isJoined ? "active" : "primary"}`}
                      disabled={actionLoading}
                      aria-pressed={isJoined}
                      onClick={() => {
                        if (!isJoined) {
                          void handleJoin();
                        }
                      }}
                    >
                      <Check
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>
                        {isReserve
                          ? "В резерве"
                          : !isJoined && isFull
                            ? "В резерв"
                            : "Буду"}
                      </span>
                    </button>

                    <button
                      type="button"
                      className={`btn ${userDeclined ? "danger" : "secondary"}`}
                      disabled={actionLoading}
                      onClick={() => {
                        if (isJoined) {
                          setShowDeclineModal(true);
                        } else {
                          void handleLeave();
                        }
                      }}
                    >
                      <X
                        size={18}
                        strokeWidth={1.85}
                        className="i"
                        aria-hidden="true"
                      />
                      <span>Не буду</span>
                    </button>

                    {friendsAvailable ? (
                      <button
                        type="button"
                        className="btn secondary"
                        disabled={actionLoading}
                        onClick={() => setShowFriendsModal(true)}
                      >
                        <Users
                          size={18}
                          strokeWidth={1.85}
                          className="i"
                          aria-hidden="true"
                        />
                        <span>Друзья ({friendCount})</span>
                      </button>
                    ) : null}
                  </div>
                </div>
              )}

              <RosterList
                game={game}
                canManage={canManage}
                canLinkPlayers={Boolean(user)}
                onRefresh={refreshCurrentGame}
              />
            </div>

            <aside className="stack">
              <div className="panel stack">
                <MatchProgress
                  confirmed={game.confirmed_count}
                  reserve={game.reserve_count}
                  maxPlayers={game.max_players}
                  playersPerTeam={game.players_per_team}
                  status={game.status}
                  formatDescription={game.format_description}
                />
                <button
                  type="button"
                  className="btn secondary"
                  onClick={() => setShowShareModal(true)}
                >
                  <Share2
                    size={18}
                    strokeWidth={1.85}
                    className="i"
                    aria-hidden="true"
                  />
                  <span>Поделиться</span>
                </button>
              </div>

              {canManage ? (
                <Suspense fallback={<LoadingState>Загружаем настройки игры…</LoadingState>}>
                  <AdminControls
                    limits={limits}
                    gameId={game.id}
                    gameTitle={game.title}
                    liveSummary={game.live_summary}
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
                    coOrganizerLimit={game.max_co_organizers_per_game}
                    participants={participants}
                    onRefresh={refreshCurrentGame}
                  />
                </Suspense>
              ) : null}
            </aside>
          </div>
          </>}
        </>
      )}

      {!lobbyOpen && dialogs}
    </div>
  );
}
