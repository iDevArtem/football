import "../styles/cabinet.css";
import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useGameData } from "../hooks/useGameData";
import { lazy, Suspense, useEffect, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { CalendarPlus, LayoutGrid, LockKeyhole, ChevronLeft } from "lucide-react";
import { apiRequest } from "../api/client";
import { leaveGame } from "../api/gameRoster";
import { useGameJoin } from "../hooks/useGameJoin";
import { FriendsModal } from "../components/FriendsModal";
import { GameDetails } from "../components/game/GameDetails";
import { ShareGame, useGameShare } from "../components/game/ShareGame";
import { beforeKickoff, canRegister, gameRoster, liveInProgress } from "../components/game/lobby";
import { fieldGame } from "../components/home/field";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";

import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { GameSummary } from "../types/domain";

type GameDialog = "leave" | "friends" | "share" | "publish";

const Lineup = lazy(() => import("../components/game/MatchLineup"));
const AdminControls = lazy(() => import("../components/AdminControls").then(m => ({ default: m.AdminControls })));
const ReadyGame = lazy(() =>
  import("../components/game/ReadyGame").then(({ ReadyGame }) => ({ default: ReadyGame }))
);
const GameLobby = lazy(() =>
  import("../components/game/GameLobby").then(({ GameLobby }) => ({ default: GameLobby }))
);
const LivePanel = lazy(() => import("../components/live/LivePanel").then(({ LivePanel }) => ({ default: LivePanel })));

function gameInterval(game: GameSummary) {
  return game.live_summary?.can_open && liveInProgress(game)
    ? 20_000 : 5_000;
}

export interface CabinetPageProps {
  liveOnly?: boolean;
  initialGameId?: string | null;
  inviteToken?: string | null;
}

export function CabinetPage({
  liveOnly = false,
  initialGameId,
  inviteToken,
}: CabinetPageProps) {
  const { limits, bot_username, providers, loaded: configLoaded, retry: retryConfig } = useAppConfig();
  const { user, loading: authLoading } = useAuth();
  const { hapticImpact, hapticNotification } = useTelegram();
  const { toast } = useToast();

  const selectedGameId = initialGameId;
  const [params, setParams] = useSearchParams();
  const setLineup = (open: boolean) => {
    const next = new URLSearchParams(params);
    if (open) next.set("lineup", "1");
    else next.delete("lineup");
    setParams(next, { replace: true, state: location.state });
  };
  const [showLive, setShowLive] = useState<boolean | null>(null);
  const [leaving, setActionLoading] = useState(false);
  const [actionError, setErrorMsg] = useState<string | null>(null);

  const navigate = useNavigate();
  const location = useLocation();
  const created = location.state?.createdGameId;
  const back = () => location.state?.fromSchedule ? navigate(-1) : navigate(liveOnly ? "/cabinet/live" : "/cabinet/games");
  const [dialog, setDialog] = useState<GameDialog | null>(null);

  const token = inviteToken;
  const query = token ? `?invite=${encodeURIComponent(token)}` : "";
  const { data: game, loading, error: detailError, errorStatus, stale, refresh: refreshDetail } =
    useGameData<GameSummary>(
      user && selectedGameId ? `/games/${selectedGameId}${query}` : null,
      gameInterval,
    );
  const errorMsg = detailError || actionError || stale;
  const registrationOpen = Boolean(game && canRegister(game));
  const share = useGameShare(game, configLoaded && providers.telegram ? bot_username : "");

  useEffect(() => {
    setShowLive(null);
    setErrorMsg(null);
    setDialog(null);
  }, [selectedGameId, user?.id]);

  useEffect(() => {
    if (!registrationOpen) {
      setDialog((current) => current === "leave" || current === "friends" ? null : current);
    }
  }, [registrationOpen]);

  const refreshCurrentGame = refreshDetail;
  const roster = gameRoster(game, user?.id);
  const { mine: myParticipant, friends: myFriends } = roster;
  const friendLimit = game?.max_friends_per_game;
  const friendCount = friendLimit == null ? String(myFriends.length) : `${myFriends.length}/${friendLimit}`;
  const friendsAvailable = (game?.friends_allowed && friendLimit > 0) || myFriends.length > 0;
  const openFriends = registrationOpen && friendsAvailable ? () => setDialog("friends") : undefined;
  const isReserve = myParticipant?.status === "reserve";
  const isFull = Boolean(
    game &&
      (game.status === "full" || game.confirmed_count >= game.max_players)
  );

  const { join, joining, confirmation } = useGameJoin(game, refreshCurrentGame, token);
  const actionLoading = joining || leaving;
  const handleJoin = () => {
    setErrorMsg(null);
    return join(isFull);
  };

  const handleLeave = async () => {
    if (!game || !myParticipant) return;
    setActionLoading(true);
    setErrorMsg(null);
    hapticImpact("medium");
    try {
      await leaveGame(game.id);
      setDialog(null);
      hapticNotification("success");
      toast("Запись отменена");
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
  const lobbyWanted = !liveOnly && beforeKickoff(game);
  const canArrange = game && !!fieldGame([game], user.id, Date.now());
  const lineupOpen = canArrange && params.get("lineup") === "1";
  const liveOpen = !lineupOpen && !!game?.live_summary?.can_open && (showLive ??
    (!lobbyWanted && game.live_summary.state !== "aborted" && (liveOnly || game.live_summary.state !== "final")));
  const lobbyOpen = lobbyWanted && !liveOpen && !lineupOpen;
  if (game && lobbyOpen && created === game.id && canManage && !errorMsg) {
    return <Suspense fallback={<LoadingState />}>
      <ReadyGame game={game} edited={location.state.edited}
        close={() => navigate("/", { replace: true })}
        manage={() => navigate(location.pathname, { replace: true, state: null })}>
        {location.state.bookingMessage}
        {location.state.callLink && <Link to={location.state.callLink}>Посмотреть на поле</Link>}
        {location.state.callMessage && <span>{location.state.callMessage}</span>}
        {location.state.bookingLink && <Link to={location.state.bookingLink}>Проверить бронь</Link>}
      </ReadyGame>
    </Suspense>;
  }
  const playerActions = {
    roster,
    loading: actionLoading,
    join: handleJoin,
    leave: () => setDialog("leave"),
    friends: openFriends,
    share: () => setDialog(game?.can_manage ? "publish" : "share"),
    refresh: refreshCurrentGame,
  };

  const dialogs = (
    <>
      {confirmation}
      {/* Decline Confirmation Modal */}
      <ModalSheet
        open={dialog === "leave" && registrationOpen}
        onClose={() => {
          if (!actionLoading) setDialog(null);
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
          onClick={() => setDialog(null)}
        >
          Остаться
        </button>
      </ModalSheet>

      <Presence>
        {game && (dialog === "share" || dialog === "publish") && (
          <ShareGame
            key={game.id}
            game={game}
            share={share}
            limits={limits}
            expanded={dialog === "publish"}
            onExpand={(next) => setDialog(next ? "publish" : "share")}
            onClose={() => setDialog(null)}
            onRefresh={refreshCurrentGame}
          />
        )}
      </Presence>

      <FriendsModal
        isOpen={dialog === "friends" && registrationOpen}
        canAdd={Boolean(game?.friends_allowed)}
        friendCount={friendCount}
        friendLimit={friendLimit}
        limits={limits}
        onClose={() => setDialog(null)}
        myFriends={myFriends}
        onAddFriend={handleAddFriend}
        onRemoveFriend={handleRemoveFriend}
      />
    </>
  );

  return (
    <div className={game ? "cab-match" : "cab-overview"}>
      {!lobbyOpen && <nav className="tabs gametabs" aria-label="Матч">
        <button className="btn ghost" onClick={back}><ChevronLeft size={18} /> Назад</button>
        {canArrange && <button className="btn ghost" onClick={() => setLineup(true)}>
          <LayoutGrid size={18} /> Расстановка
        </button>}
      </nav>}

      {configLoaded && !limits && (
        <ErrorState retry={retryConfig}>Не удалось загрузить ограничения матча.</ErrorState>
      )}
      {errorStatus === 403 ? (
        <>
          <ErrorState>{detailError}</ErrorState>
          <Link className="btn primary" to="/">На поле</Link>
        </>
      ) : errorMsg && (
        <ErrorState retry={detailError || stale ? refreshCurrentGame : undefined}>
          {errorMsg}
        </ErrorState>
      )}

      <Presence>{game && lobbyOpen && (
        <Suspense fallback={<LoadingState>Открываем поле…</LoadingState>}>
          <GameLobby
            invite={token}
            key={user.id + game.id}
            game={game}
            {...playerActions}
            error={errorMsg}
            close={back}
            arrange={canArrange ? () => setLineup(true) : undefined}
            settings={canManage && <Suspense fallback={<LoadingState />}>
              <AdminControls game={game} limits={limits} onPublish={() => setDialog("publish")}
                onLive={() => setShowLive(true)} onRefresh={refreshCurrentGame} />
            </Suspense>}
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
      )}</Presence>

      {loading && !game ? (
        <LoadingState>{liveOnly && !selectedGameId ? "Загружаем табло…" : "Загружаем игру…"}</LoadingState>
      ) : !game && errorMsg ? null : !game ? (
        <EmptyState
          icon={CalendarPlus}
          title={liveOnly ? "Табло пока нет" : "Активных игр пока нет"}
          description={liveOnly
            ? "Здесь появятся ваши матчи, когда организатор начнёт подготовку в LIVE."
            : "Выберите открытую игру поблизости или организуйте свою."}
          action={
            <Link to="/" className="btn primary">
              Найти игру
            </Link>
          }
        />
      ) : lobbyOpen || lineupOpen ? null : (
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
            <GameDetails
              game={game}
              userId={user.id}
              limits={limits}
              {...playerActions}
              registrationOpen={registrationOpen}
              isFull={isFull}
              friendCount={friendCount}
              publish={() => setDialog("publish")}
              openLive={() => setShowLive(true)}
            />
          </>}
        </>
      )}

      {!lobbyOpen && dialogs}
      {lineupOpen && <Suspense fallback={<LoadingState />}>
        <Lineup game={game} user={user} refresh={refreshCurrentGame} close={() => setLineup(false)} />
      </Suspense>}
    </div>
  );
}
