import { useGameData } from "../hooks/useGameData";
// frontend/src/pages/CabinetPage.tsx
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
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
import { AdminControls } from "../components/AdminControls";
import { FriendsModal } from "../components/FriendsModal";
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
  const [showLive, setShowLive] = useState<boolean | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [declinedByGameId, setDeclinedByGameId] = useState<
    Record<string, boolean>
  >({});
  const [actionError, setErrorMsg] = useState<string | null>(null);

  const navigate = useNavigate();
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
  const { data: game, loading, error: detailError, refresh: refreshDetail } =
    useGameData<GameSummary>(
      user && selectedGameId ? `/games/${selectedGameId}${query}` : null,
      gameInterval,
    );
  const errorMsg = detailError || actionError || listError;
  const registrationOpen = Boolean(game && ["registration_open", "friends_allowed", "full"].includes(game.status));

  useEffect(() => {
    setShowLive(null);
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
  const confirmedRoster = useMemo(
    () => participants.filter((p) => p.status === "confirmed"),
    [participants]
  );
  const reserveRoster = useMemo(
    () => participants.filter((p) => p.status === "reserve"),
    [participants]
  );

  const myParticipant: GameParticipant | undefined = user
    ? participants.find(
        (p) => !p.is_masked && p.user_id === user.id && p.type === "player"
      )
    : undefined;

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
      toast(msg);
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
      toast(msg);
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
      toast("Не удалось скопировать ссылку");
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

  if (authLoading) {
    return <div className="panel quiet">Загрузка профиля...</div>;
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
  const liveOpen = !!game?.live_summary?.can_open && (showLive ??
    !["aborted", "final"].includes(game.live_summary.state));
  const statusIndex = game ? (GAME_STATE_MAP[game.status]?.index ?? 0) : 0;

  const isConfirmed = myParticipant?.status === "confirmed";
  const isReserve = myParticipant?.status === "reserve";
  const isJoined = isConfirmed || isReserve;
  const isFull = Boolean(
    game &&
      (game.status === "full" || game.confirmed_count >= game.max_players)
  );
  const userDeclined = Boolean(game && !isJoined && declinedByGameId[game.id]);

  const myConfirmedPos = isConfirmed
    ? confirmedRoster.findIndex((p) => p.id === myParticipant?.id) + 1
    : 0;
  const myReservePos = isReserve
    ? reserveRoster.findIndex((p) => p.id === myParticipant?.id) + 1
    : 0;

  const dockHeadingText = isReserve
    ? `Вы в резерве · № ${myReservePos}`
    : isConfirmed
      ? `Вы в основе · № ${myConfirmedPos}`
      : userDeclined
        ? "Вы отказались"
        : isFull
          ? "Можно встать в очередь"
          : "Сможете сыграть?";

  return (
    <>
      <div className="row between wrap gamesHeading">
        <SectionHeading as="h1">{liveOnly ? "Live" : "Мои игры"}</SectionHeading>
        <button
          type="button"
          className="btn primary"
          onClick={() => navigate("/games/new")}
        >
          <Plus size={18} strokeWidth={1.85} className="i" aria-hidden="true" />
          <span>Создать игру</span>
        </button>
      </div>

      <div className="tabs gametabs" aria-label="Выбор матча">
        {tabGames.map((m) => {
          const when = formatMatchWhen(m.start_at, m.duration_minutes);
          const isSelected = m.id === selectedGameId;
          return (
            <button
              key={m.id}
              type="button"
              title={m.title}
              className={`btn ${isSelected ? "active" : "secondary"}`}
              onClick={() => {
                setSelectedGameId(m.id);
                onSelectGame?.(m.id);
              }}
            >
              {liveOnly && m.title ? m.title + " · " : ""}{when.dayLabel} · {when.time}
            </button>
          );
        })}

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
      </div>

      {configLoaded && !limits && (
        <div className="panel stack" role="alert">
          Не удалось загрузить ограничения матча.
          <button type="button" className="btn secondary" onClick={retryConfig}>Повторить</button>
        </div>
      )}

      {errorMsg ? (
        <div className="panel stack" role="alert">
          <p className="red">{errorMsg}</p>
        </div>
      ) : null}

      {(loading || (!selectedGameId && gamesLoading)) && !game ? (
        <div className="panel quiet">Загружаем матч...</div>
      ) : !game ? (
        <EmptyState
          icon={CalendarPlus}
          title={liveOnly ? "Пока нет доступных табло" : "Активных игр пока нет"}
          description={liveOnly
            ? "Здесь появятся ваши матчи, когда организатор откроет подготовку Live."
            : "Выберите открытый матч поблизости или организуйте свой."}
          action={
            <Link to="/games" className="btn primary">
              Найти игру
            </Link>
          }
        />
      ) : (
        <>
          {game.live_summary && (
            <Suspense fallback={<div className="panel quiet">Загружаем табло…</div>}>
              <LivePanel key={user.id + game.id} game={game} open={liveOpen}
                toggle={() => setShowLive(!liveOpen)} refresh={refreshCurrentGame} />
            </Suspense>
          )}
          {!liveOpen && <>
          <GameHeroBanner game={game} />
          {game.payment_summary && (
            <Link className="btn secondary" to={game.is_owner
              ? "/cabinet/finance?game=" + game.id
              : "/cabinet/finance"}>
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

                    {(game.friends_allowed && friendLimit > 0) || myFriends.length > 0 ? (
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
              ) : null}
            </aside>
          </div>
          </>}
        </>
      )}

      {/* Decline Confirmation Modal */}
      <ModalSheet
        open={showDeclineModal && registrationOpen}
        onClose={() => {
          if (!actionLoading) setShowDeclineModal(false);
        }}
        title="Отменить участие?"
      >
        <p className="muted">
          Ваше место освободится, и первый игрок из резерва перейдёт в основу.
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
}
