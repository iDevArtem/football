import "../styles/cabinet.css";
import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useGameData } from "../hooks/useGameData";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { Link, useLocation, useNavigate } from "react-router-dom";
import { Archive, CalendarPlus, LayoutGrid, LockKeyhole, Plus } from "lucide-react";
import { apiRequest } from "../api/client";
import { leaveGame } from "../api/gameRoster";
import { useGameJoin } from "../hooks/useGameJoin";
import { FriendsModal } from "../components/FriendsModal";
import { GameDetails } from "../components/game/GameDetails";
import { ShareGame, useGameShare } from "../components/game/ShareGame";
import { beforeKickoff, canRegister, gameRoster, liveInProgress } from "../components/game/lobby";
import { formatMatchWhen } from "../utils/dates";
import { EmptyState } from "../components/ui/EmptyState";
import { ModalSheet } from "../components/ui/ModalSheet";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useToast } from "../components/ui/ToastContext";
import { useAppConfig } from "../hooks/useAppConfig";
import { useAuth } from "../hooks/useAuth";
import { useTelegram } from "../hooks/useTelegram";
import type { GameSummary } from "../types/domain";

type GameDialog = "leave" | "friends" | "share" | "publish";

const GameCreated = lazy(() =>
  import("../components/create-game/GameCreated").then(({ GameCreated }) => ({ default: GameCreated }))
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
  const { hapticImpact, hapticNotification } = useTelegram();
  const { toast } = useToast();

  const listPath = liveOnly ? "/games/my?live_only=true" : "/games?scope=my";
  const { data: games = [], loading: gamesLoading, error: listError, refresh: refreshList } =
    useGameData<GameSummary[]>(user ? listPath : null);
  const [selectedGameId, setSelectedGameId] = useState<string | null>(
    initialGameId || null
  );
  const [lobby, setLobby] = useState<boolean | null>(null);
  const [showLive, setShowLive] = useState<boolean | null>(null);
  const [leaving, setActionLoading] = useState(false);
  const [actionError, setErrorMsg] = useState<string | null>(null);

  const navigate = useNavigate();
  const location = useLocation();
  const created = location.state?.createdGameId;
  const enterGame = () => navigate(location.pathname + location.search, { replace: true, state: null });
  const [dialog, setDialog] = useState<GameDialog | null>(null);

  useEffect(() => {
    setSelectedGameId(initialGameId || null);
  }, [initialGameId, user?.id]);

  useEffect(() => {
    if (!selectedGameId && games.length) setSelectedGameId(games[0].id);
  }, [selectedGameId, games]);

  const token = selectedGameId === initialGameId ? inviteToken : null;
  const query = token ? `?invite=${encodeURIComponent(token)}` : "";
  const { data: game, loading, error: detailError, errorStatus, stale, refresh: refreshDetail } =
    useGameData<GameSummary>(
      user && selectedGameId ? `/games/${selectedGameId}${query}` : null,
      gameInterval,
    );
  const errorMsg = detailError || actionError || listError || stale;
  const registrationOpen = Boolean(game && canRegister(game));
  const share = useGameShare(game);

  useEffect(() => {
    setShowLive(null);
    setLobby(null);
    setErrorMsg(null);
    setDialog(null);
  }, [selectedGameId, user?.id]);

  useEffect(() => {
    if (!registrationOpen) {
      setDialog((current) => current === "leave" || current === "friends" ? null : current);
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
  const canUseLobby = !liveOnly && beforeKickoff(game);
  const lobbyWanted = canUseLobby && (lobby ?? (game?.id === initialGameId));
  const liveOpen = !!game?.live_summary?.can_open && (showLive ??
    (!lobbyWanted && game.live_summary.state !== "aborted" && (liveOnly || game.live_summary.state !== "final")));
  const lobbyOpen = lobbyWanted && !liveOpen;
  const playerActions = {
    roster,
    loading: actionLoading,
    join: handleJoin,
    leave: () => setDialog("leave"),
    friends: openFriends,
    share: () => setDialog("share"),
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
        <ErrorState retry={detailError || stale || (!actionError && listError) ? refreshCurrentGame : undefined}>
          {errorMsg}
        </ErrorState>
      )}

      <Presence>{game && lobbyOpen && (canManage && created === game.id ? (
        <Suspense fallback={<LoadingState>Игра создана…</LoadingState>}>
          <GameCreated
            game={game}
            copy={share.copy}
            invite={share.invite}
            enter={enterGame}
            venueId={location.state.bookingVenue}
          />
        </Suspense>
      ) : (
        <Suspense fallback={<LoadingState>Открываем поле…</LoadingState>}>
          <GameLobby
            key={user.id + game.id}
            game={game}
            {...playerActions}
            error={errorMsg}
            close={() => { setLobby(false); setShowLive(false); }}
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
    </div>
  );
}
