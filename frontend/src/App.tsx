// frontend/src/App.tsx
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import {
  BrowserRouter,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useMatch,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { EntryScene, EntryStatus } from "./components/entry/EntryScene";
import { isEntryPath } from "./components/entry/entry";
import { CabinetLayout } from "./components/CabinetLayout";
import { LoadingState, SceneLoading } from "./components/ui/Feedback";
import { GameTopNavigation } from "./components/home/GameTopNavigation";
import { personalGamesPath, scenePath, sceneTitle, transitionScene } from "./components/home/navigation";
import { useSceneTransition } from "./components/home/useSceneTransition";
import { GameDock } from "./components/home/GameBottomNavigation";
import { OfflineNotice, OfflinePage } from "./components/OfflineNotice";
import { ToastProvider } from "./components/ui/ToastContext";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { CityFilterProvider } from "./hooks/useCityFilter";
import { useOnlineStatus } from "./hooks/useOnlineStatus";
import { useTelegram } from "./hooks/useTelegram";
import { useTelegramShell } from "./hooks/useTelegramShell";
import { accountSection } from "./components/account/settings";
import { isIosDevice, isStandalonePwa } from "./utils/pwa";
import { telegramStartPath } from "./utils/telegramLinks";

const HomePage = lazy(() => import("./pages/HomePage").then(m => ({ default: m.HomePage })));
const CabinetPage = lazy(() => import("./pages/CabinetPage").then(m => ({ default: m.CabinetPage })));
const PitchPreviewPage = lazy(() => import("./pages/PitchPreviewPage").then(m => ({ default: m.PitchPreviewPage })));
const LoginPage = lazy(() => import("./pages/LoginPage").then(m => ({ default: m.LoginPage })));
const RegisterPage = lazy(() => import("./pages/RegisterPage").then(m => ({ default: m.RegisterPage })));
const VerifyEmailPage = lazy(() => import("./pages/VerifyEmailPage").then(m => ({ default: m.VerifyEmailPage })));
const ResetPasswordPage = lazy(() => import("./pages/ResetPasswordPage").then(m => ({ default: m.ResetPasswordPage })));
const SchedulePage = lazy(() => import("./pages/SchedulePage"));
const MyProfilePage = lazy(() => import("./pages/MyProfilePage").then(m => ({ default: m.MyProfilePage })));
const PlayerProfilePage = lazy(() => import("./pages/PlayerProfilePage").then(m => ({ default: m.PlayerProfilePage })));
const ProfileEditPage = lazy(() => import("./pages/ProfileEditPage").then(m => ({ default: m.ProfileEditPage })));
const ClubsPage = lazy(() => import("./pages/ClubsPage"));
const ClubWorkspacePage = lazy(() => import("./pages/ClubWorkspacePage"));
const InviteAcceptPage = lazy(() => import("./pages/InviteAcceptPage"));
const CreateGamePage = lazy(() => import("./pages/CreateGamePage"));
const CallField = lazy(() => import("./components/field/CallField"));
const DemoField = lazy(() => import("./components/field/DemoField"));
function LegacyField() {
  const [params] = useSearchParams();
  const match = params.get("match");
  return <Navigate replace to={match ? "/cabinet/games/" + encodeURIComponent(match) + "?lineup=1" : "/cabinet/profile"} />;
}
const InboxPage = lazy(() => import("./pages/InboxPage"));
const FinancePage = lazy(() => import("./pages/FinancePage"));
const TrainingPage = lazy(() => import("./pages/TrainingPage"));
const VenuesPage = lazy(() => import("./pages/VenuesPage"));
const CityMap = lazy(() => import("./components/city/CityMap"));
const CommunityPage = lazy(() => import("./pages/CommunityPage"));
const VotesPage = lazy(() => import("./pages/VotesPage"));

function parseQueryDeepLink(search: string): {
  gameId: string | null;
  inviteToken: string | null;
} {
  const params = new URLSearchParams(search);
  const queryGameId = params.get("game_id")?.trim() || null;
  const queryInvite = params.get("invite")?.trim() || null;

  if (queryGameId) {
    return { gameId: queryGameId, inviteToken: queryInvite };
  }
  return { gameId: null, inviteToken: null };
}

function resolvePageTitle(pathname: string): string {
  if (pathname.startsWith("/cabinet/live")) return "Live";
  if (pathname.startsWith("/training")) return "Специалисты и записи";
  if (pathname.startsWith("/venues")) return "Площадки";
  if (pathname === "/games/new") return "Создать игру";
  if (pathname.startsWith("/clubs/")) return "Страница клуба";
  if (pathname.startsWith("/clubs")) return "Каталог клубов";
  if (pathname.startsWith("/invite/")) return "Приглашение";
  if (pathname === "/verify-email") return "Проверка почты";
  if (pathname === "/reset-password") return "Сброс пароля";
  if (pathname === "/cabinet") return "Матчи";
  if (pathname.startsWith("/cabinet/clubs/")) return "Клуб";
  if (pathname.startsWith("/cabinet/clubs")) return "Мои клубы";
  if (pathname === "/cabinet/games/pitch") return "Расстановка";
  if (pathname.startsWith("/cabinet/games")) return "Матч";
  if (pathname.startsWith("/cabinet/players/")) return "Карточка игрока";
  if (pathname === "/cabinet/profile/edit") return "Изменить профиль";
  if (pathname === "/cabinet/profile/votes") return "Голосование";
  if (pathname.startsWith("/cabinet/profile")) return "Профиль";
  return "Матчи";
}

function HomeRoute({ onCreateGame }: { onCreateGame: () => void }) {
  const [params] = useSearchParams();
  if (params.get("tab") === "my") return <Navigate replace to={personalGamesPath(params)} />;
  return <HomePage onCreateGame={onCreateGame} />;
}

function CabinetGameRoute({ liveOnly = false }: { liveOnly?: boolean }) {
  const { gameId } = useParams<{ gameId?: string }>();
  const [searchParams] = useSearchParams();
  const inviteToken = searchParams.get("invite")?.trim() || null;

  return (
    <CabinetPage
      key={liveOnly ? "live" : "games"}
      liveOnly={liveOnly}
      initialGameId={gameId || null}
      inviteToken={inviteToken}
    />
  );
}

function RequireAuth({ children }: { children?: ReactNode }) {
  const { user, loading, refreshUser } = useAuth();
  const { isTma } = useTelegram();
  const location = useLocation();
  const [retrying, setRetrying] = useState(false);

  if (loading) {
    return (
      <EntryStatus>
        <h1>{isTma ? "Вход через Telegram" : "Вход в игру"}</h1>
        <LoadingState>Проверяем сессию…</LoadingState>
      </EntryStatus>
    );
  }

  if (!user) {
    if (isTma) {
      return (
        <EntryStatus>
          <h1>Вход через Telegram</h1>
          <p role="alert">Не удалось подтвердить вход. Повторите попытку или откройте приложение заново из Telegram.</p>
          <button
            className="entry-primary"
            type="button"
            disabled={retrying}
            onClick={async () => {
              setRetrying(true);
              try {
                await refreshUser();
              } finally {
                setRetrying(false);
              }
            }}
          >
            {retrying ? "Повторяем…" : "Повторить"}
          </button>
        </EntryStatus>
      );
    }

    const nextTarget = `${location.pathname}${location.search}`;
    return (
      <Navigate to={`/login?next=${encodeURIComponent(nextTarget)}`} replace />
    );
  }

  return <>{children}</>;
}

function RequireCabinetAuth() {
  return (
    <RequireAuth>
      <CabinetLayout />
    </RequireAuth>
  );
}

function AppShell() {
  const home = useMatch("/");
  useTelegramShell();
  const { user } = useAuth();
  const { isTma, startParam } = useTelegram();
  const location = useLocation();
  const scene = scenePath(location.pathname, location.search);
  useSceneTransition(transitionScene(scene));
  const profile = useMatch("/cabinet/profile");
  const profileEdit = useMatch("/cabinet/profile/edit");
  const profileVote = useMatch("/cabinet/profile/votes");
  const otherPlayer = useMatch("/cabinet/players/:userId");
  const profileSettings = accountSection(new URLSearchParams(location.search).get("tab"));
  const inboxBoard = useMatch("/cabinet/notifications");
  const financeBoard = useMatch("/cabinet/finance");
  const scheduleBoard = useMatch("/cabinet/schedule");
  const playerBoard = scheduleBoard || profileEdit || profileVote || otherPlayer || profile;
  const myField = useMatch("/my-field");
  const personalGames = useMatch("/cabinet/games");
  const gameHistory = useMatch("/cabinet/games/history");
  const trainingBoard = useMatch("/training");
  const venuesBoard = useMatch("/venues/:id?");
  const cityMap = /^\/venues\/?$/.test(location.pathname) && new URLSearchParams(location.search).get("map") === "1";
  const liveBoard = useMatch("/cabinet/live");
  const gamesBoard = useMatch("/games") || liveBoard;
  const communityBoard = useMatch("/cabinet/community");
  const catalog = useMatch("/clubs/:slug?");
  const club = useMatch("/cabinet/clubs/:clubId?");
  const invitation = useMatch("/invite/:token");
  const overhead = isEntryPath(location.pathname) || home || inboxBoard || financeBoard || playerBoard || myField || personalGames || gameHistory || trainingBoard || venuesBoard || gamesBoard || communityBoard || catalog || club || invitation;
  const navigate = useNavigate();
  const handledStartParamRef = useRef<string | null>(null);
  const online = useOnlineStatus();
  const [loadedLocation, setLoadedLocation] = useState(location);

  // Keep the current screen and unsaved edits when connectivity drops.
  useEffect(() => {
    if (online) setLoadedLocation(location);
  }, [online, location]);

  const handleCreateGame = useCallback(() => {
    if (user) {
      if (location.pathname !== "/games/new") {
        navigate("/games/new");
      }
    } else {
      navigate("/login?next=%2Fgames%2Fnew");
    }
  }, [user, location.pathname, navigate]);

  useLayoutEffect(() => {
    const { body } = document;
    const ios = isIosDevice();
    const syncStandalone = () => {
      const standalone = isStandalonePwa() && !isTma;
      body.classList.toggle("pwa-standalone", standalone);
      if (standalone && ios && window.innerWidth === screen.width) {
        body.style.setProperty("--pwa-screen-height", `${screen.height}px`);
      } else {
        body.style.removeProperty("--pwa-screen-height");
      }
    };
    syncStandalone();
    const mq = window.matchMedia?.("(display-mode: standalone)");
    mq?.addEventListener?.("change", syncStandalone);
    if (ios) window.addEventListener("resize", syncStandalone);
    return () => {
      mq?.removeEventListener?.("change", syncStandalone);
      window.removeEventListener("resize", syncStandalone);
      body.style.removeProperty("--pwa-screen-height");
      body.classList.remove("pwa-standalone");
    };
  }, [isTma]);

  useEffect(() => {
    document.title = `${sceneTitle(scene) ?? resolvePageTitle(location.pathname)} · Футбол`;
  }, [location.pathname, scene]);

  // Query-string ?game_id=... deep-link (only fires when location.search actually contains game_id)
  useEffect(() => {
    const { gameId, inviteToken } = parseQueryDeepLink(location.search);
    if (!gameId) return;

    const targetPath = `/cabinet/games/${gameId}`;
    const targetSearch = inviteToken
      ? `?invite=${encodeURIComponent(inviteToken)}`
      : "";
    navigate(`${targetPath}${targetSearch}`, { replace: true });
  }, [location.search, navigate]);

  // TMA start_param deep-link (runs at most once per distinct startParam)
  useEffect(() => {
    if (!startParam || handledStartParamRef.current === startParam) return;
    handledStartParamRef.current = startParam;

    const target = telegramStartPath(startParam, location);
    if (target) navigate(target, { replace: true });
  }, [startParam, location.pathname, location.search, navigate]);

  if (!online && location !== loadedLocation) {
    return <OfflinePage />;
  }

  // Don't expose guest actions or start page requests before Telegram login.
  if (isTma && !user) return <RequireAuth />;

  return (
    <>
      <div className="pwa-status-scrim" aria-hidden="true" />
      {!online && <OfflineNotice />}
      {!overhead && <GameTopNavigation key={location.key} user={user} />}
      <Routes>
        <Route path="/" element={
          new URLSearchParams(location.search).get("mode") === "demo" ? <DemoField /> : <CallField />
        } />
        <Route path="/field" element={<Navigate to={{ pathname: "/", search: location.search, hash: location.hash }} replace />} />
        <Route path="/my-field" element={<LegacyField />} />
        <Route path="/games" element={<HomeRoute onCreateGame={handleCreateGame} />} />

        <Route path="/training" element={<TrainingPage />} />
        <Route path="/venues/:id?" element={
          cityMap ? <CityMap /> : <VenuesPage />
        } />

        {/* Public & Auth Routes */}
        <Route path="/clubs/:slug?" element={<ClubsPage />} />
        <Route path="/invite/:token" element={<InviteAcceptPage />} />
        <Route path="/cabinet/clubs" element={<RequireAuth><Outlet /></RequireAuth>}>
          <Route index element={<ClubsPage mine />} />
          <Route path=":clubId" element={<ClubWorkspacePage key={user?.id} />} />
        </Route>
        <Route element={<EntryScene />}>
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/app" element={<Navigate to="/" replace />} />
        </Route>

        {/* Dedicated Full-Screen Create Game Route */}
        <Route
          path="/games/new"
          element={
            <RequireAuth>
              <CreateGamePage />
            </RequireAuth>
          }
        />

        <Route element={<RequireAuth><Outlet /></RequireAuth>}>
          <Route path="/cabinet/notifications" element={<InboxPage key={user?.id} />} />
          <Route path="/cabinet/schedule" element={<SchedulePage />} />
          <Route path="/cabinet/finance" element={<FinancePage />} />
          <Route path="/cabinet/community" element={<CommunityPage />} />
          <Route path="/cabinet/profile" element={
            profileSettings ? <MyProfilePage key={user?.id} activeTab={profileSettings} /> : <PlayerProfilePage />
          } />
          <Route path="/cabinet/profile/edit" element={<ProfileEditPage key={user?.id} />} />
          <Route path="/cabinet/profile/votes" element={<VotesPage key={user?.id} />} />
          <Route path="/cabinet/players/:userId" element={<PlayerProfilePage />} />
          <Route path="/cabinet/live" element={<HomePage mode="boards" onCreateGame={handleCreateGame} />} />
          <Route path="/cabinet/games" element={<HomePage mode="my" onCreateGame={handleCreateGame} />} />
          <Route path="/cabinet/games/history" element={<HomePage mode="archive" onCreateGame={handleCreateGame} />} />
        </Route>

        {/* Protected Cabinet Routes */}
        <Route path="/cabinet" element={<RequireCabinetAuth />}>
          <Route index element={<Navigate to="/" replace />} />
          <Route path="live/:gameId" element={<CabinetGameRoute liveOnly />} />
          <Route path="games/pitch" element={<PitchPreviewPage />} />
          <Route path="games/:gameId" element={<CabinetGameRoute />} />
        </Route>

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      {!overhead && <GameDock standalone action={{ label: "Создать игру", onClick: handleCreateGame }} />}
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <CityFilterProvider>
            <Suspense fallback={<SceneLoading />}>
              <AppShell />
            </Suspense>
          </CityFilterProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
