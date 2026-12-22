// frontend/src/App.tsx
import { lazy, Suspense, useCallback, useEffect, useRef, useState, type ReactNode } from "react";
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
import { Shield } from "lucide-react";
import { CabinetLayout } from "./components/CabinetLayout";
import { ProfileArenaLayout } from "./components/ProfileArenaLayout";
import { GameTopNavigation } from "./components/home/GameTopNavigation";
import { GameBottomNavigation } from "./components/home/GameBottomNavigation";
import { OfflineNotice, OfflinePage } from "./components/OfflineNotice";
import { EmptyState } from "./components/ui/EmptyState";
import { ToastProvider } from "./components/ui/ToastContext";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { CityFilterProvider } from "./hooks/useCityFilter";
import { useOnlineStatus } from "./hooks/useOnlineStatus";
import { useTelegram } from "./hooks/useTelegram";
import { useTelegramShell } from "./hooks/useTelegramShell";
import { CabinetPage } from "./pages/CabinetPage";
import { ClubWorkspacePage } from "./pages/ClubWorkspacePage";
import { CreateGamePage } from "./pages/CreateGamePage";
import { GamesHistoryPage } from "./pages/GamesHistoryPage";
import { HomePage } from "./pages/HomePage";
import { InviteAcceptPage } from "./pages/InviteAcceptPage";
import { LoginPage } from "./pages/LoginPage";
import { MyClubsPage } from "./pages/MyClubsPage";
import { MyProfilePage } from "./pages/MyProfilePage";
import { PitchPreviewPage } from "./pages/PitchPreviewPage";
import { PlayerProfilePage } from "./pages/PlayerProfilePage";
import { ProfileEditPage } from "./pages/ProfileEditPage";
import { PublicClubDetailPage } from "./pages/PublicClubDetailPage";
import { PublicClubsPage } from "./pages/PublicClubsPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { isStandalonePwa } from "./utils/pwa";

const CallField = lazy(() => import("./components/field/CallField"));
const DemoField = lazy(() => import("./components/field/DemoField"));
const FieldPage = lazy(() => import("./pages/FieldPage"));
const FinancePage = lazy(() => import("./pages/FinancePage"));
const TrainingPage = lazy(() => import("./pages/TrainingPage"));
const VenuesPage = lazy(() => import("./pages/VenuesPage"));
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

function parseStartParamDeepLink(startParam: string | null): {
  gameId: string | null;
  inviteToken: string | null;
} {
  if (!startParam) {
    return { gameId: null, inviteToken: null };
  }
  const withToken = startParam.match(/^game_([a-f0-9]{24})_([A-Za-z0-9_-]+)$/i);
  if (withToken) {
    return { gameId: withToken[1], inviteToken: withToken[2] };
  }
  const idOnly = startParam.match(/^game_([a-f0-9]{24})$/i);
  if (idOnly) {
    return { gameId: idOnly[1], inviteToken: null };
  }
  return { gameId: null, inviteToken: null };
}

function resolvePageTitle(pathname: string): string {
  if (pathname === "/") return "Поле";
  if (pathname === "/my-field") return "Моё поле";
  if (pathname === "/games") return "Игры";
  if (pathname.startsWith("/cabinet/live")) return "Live";
  if (pathname.startsWith("/training")) return "Тренировки и услуги";
  if (pathname.startsWith("/venues")) return "Площадки";
  if (pathname === "/games/new") return "Создать игру";
  if (pathname.startsWith("/clubs/")) return "Страница клуба";
  if (pathname.startsWith("/clubs")) return "Каталог клубов";
  if (pathname.startsWith("/invite/")) return "Приглашение";
  if (pathname === "/login") return "Вход";
  if (pathname === "/register") return "Регистрация";
  if (pathname === "/verify-email") return "Проверка почты";
  if (pathname === "/reset-password") return "Сброс пароля";
  if (pathname === "/cabinet") return "Матчи";
  if (pathname.startsWith("/cabinet/clubs/")) return "Клуб";
  if (pathname.startsWith("/cabinet/clubs")) return "Мои клубы";
  if (pathname === "/cabinet/games/history") return "История игр";
  if (pathname === "/cabinet/games/pitch") return "Расстановка";
  if (pathname.startsWith("/cabinet/games")) return "Матч";
  if (pathname.startsWith("/cabinet/players/")) return "Карточка игрока";
  if (pathname === "/cabinet/profile/edit") return "Изменить профиль";
  if (pathname === "/cabinet/finance") return "Финансы";
  if (pathname === "/cabinet/community") return "Сообщество";
  if (pathname === "/cabinet/profile/votes") return "Голосование";
  if (pathname.startsWith("/cabinet/profile")) return "Профиль";
  return "Матчи";
}

function PublicLayout() {
  return (
    <div className="layout content">
      <main className="public">
        <Outlet />
      </main>
    </div>
  );
}

function HomeRoute({ onCreateGame }: { onCreateGame: () => void }) {
  const navigate = useNavigate();
  return (
    <HomePage
      onCreateGame={onCreateGame}
      onGoToCabinet={(gameId) => {
        if (gameId) {
          navigate(`/cabinet/games/${gameId}`);
        } else {
          navigate("/");
        }
      }}
    />
  );
}

function CabinetGameRoute({ liveOnly = false }: { liveOnly?: boolean }) {
  const { gameId } = useParams<{ gameId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const inviteToken = searchParams.get("invite")?.trim() || null;

  return (
    <CabinetPage
      key={liveOnly ? "live" : "games"}
      liveOnly={liveOnly}
      initialGameId={gameId || null}
      inviteToken={inviteToken}
      onSelectGame={(id) => {
        navigate(`/cabinet/${liveOnly ? "live" : "games"}/${id}`);
      }}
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
      <div className="layout content">
        <main className="public">
          <EmptyState
            icon={Shield}
            title={
              isTma
                ? "Авторизация через Telegram..."
                : "Загрузка профиля..."
            }
            description="Проверяем текущую сессию."
          />
        </main>
      </div>
    );
  }

  if (!user) {
    if (isTma) {
      return (
        <div className="layout content">
          <main className="public">
            <div className="centerstage">
              <section className="panel stack ticket">
                <h2>Ошибка входа в Telegram Mini App</h2>
                <p className="muted">
                  Не удалось автоматически подтвердить сессию Telegram.
                  Повторите вход. Если ошибка останется, откройте приложение заново из Telegram.
                </p>
                <button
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
                  className="btn primary"
                >
                  {retrying ? "Повторяем..." : "Повторить"}
                </button>
              </section>
            </div>
          </main>
        </div>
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

function RequireProfileArenaAuth() {
  return (
    <RequireAuth>
      <ProfileArenaLayout />
    </RequireAuth>
  );
}

function AppShell() {
  const overhead = useMatch("/");
  useTelegramShell();
  const { user } = useAuth();
  const { isTma, startParam } = useTelegram();
  const location = useLocation();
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

  useEffect(() => {
    const syncStandalone = () => {
      document.body.classList.toggle(
        "pwa-standalone",
        isStandalonePwa() && !isTma
      );
    };
    syncStandalone();
    const mq =
      typeof window !== "undefined" && typeof window.matchMedia === "function"
        ? window.matchMedia("(display-mode: standalone)")
        : null;
    mq?.addEventListener?.("change", syncStandalone);
    return () => {
      mq?.removeEventListener?.("change", syncStandalone);
      document.body.classList.remove("pwa-standalone");
    };
  }, [isTma]);

  useEffect(() => {
    document.title = `${resolvePageTitle(location.pathname)} · Футбол`;
  }, [location.pathname]);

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

    // The SDK restores the original start_param on WebView reload. Keep an
    // explicit destination, including a new invitation, ahead of that value.
    if (parseQueryDeepLink(location.search).gameId) return;
    if (location.pathname !== "/" && location.pathname !== "/app") return;
    const { gameId, inviteToken } = parseStartParamDeepLink(startParam);
    if (gameId) {
      const targetPath = `/cabinet/games/${gameId}`;
      const targetSearch = inviteToken
        ? `?invite=${encodeURIComponent(inviteToken)}`
        : "";
      navigate(`${targetPath}${targetSearch}`, { replace: true });
    }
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
          <Suspense fallback={<p role="status">Открываем поле…</p>}>
            {new URLSearchParams(location.search).get("mode") === "demo" ? <DemoField /> : <CallField />}
          </Suspense>
        } />
        <Route path="/field" element={<Navigate to={{ pathname: "/", search: location.search, hash: location.hash }} replace />} />
        <Route path="/my-field" element={
          <Suspense fallback={<p role="status">Открываем поле…</p>}><FieldPage /></Suspense>
        } />
        <Route path="/games" element={<HomeRoute onCreateGame={handleCreateGame} />} />

        <Route element={<ProfileArenaLayout />}>
          <Route path="/training" element={
            <Suspense fallback={<p>Загружаем тренировки…</p>}><TrainingPage /></Suspense>
          } />
          <Route path="/venues/:id?" element={
            <Suspense fallback={<p>Загружаем площадки…</p>}><VenuesPage /></Suspense>
          } />
        </Route>

        {/* Public & Auth Routes */}
        <Route element={<PublicLayout />}>
          <Route path="/clubs" element={<PublicClubsPage />} />
          <Route path="/clubs/:slug" element={<PublicClubDetailPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/invite/:token" element={<InviteAcceptPage />} />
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

        {/* Shared Console Arena Layer for all Profile Routes */}
        <Route element={<RequireProfileArenaAuth />}>
          <Route path="/cabinet/finance" element={
            <Suspense fallback={<p>Открываем расчёты…</p>}><FinancePage /></Suspense>
          } />
          <Route
            path="/cabinet/community"
            element={<Suspense fallback={<p>Открываем сообщество…</p>}><CommunityPage /></Suspense>}
          />
          <Route path="/cabinet/profile" element={<MyProfilePage />} />
          <Route path="/cabinet/profile/edit" element={<ProfileEditPage />} />
          <Route
            path="/cabinet/profile/votes"
            element={
              <Suspense fallback={<p>Загружаем голосование…</p>}>
                <VotesPage />
              </Suspense>
            }
          />
          <Route path="/cabinet/players/:userId" element={<PlayerProfilePage />} />
        </Route>

        {/* Protected Cabinet Routes */}
        <Route path="/cabinet" element={<RequireCabinetAuth />}>
          <Route index element={<Navigate to="/" replace />} />
          <Route path="clubs" element={<MyClubsPage />} />
          <Route path="clubs/:clubId" element={<ClubWorkspacePage />} />
          <Route path="live/:gameId?" element={<CabinetGameRoute liveOnly />} />
          <Route path="games" element={<CabinetGameRoute />} />
          <Route path="games/history" element={<GamesHistoryPage />} />
          <Route path="games/pitch" element={<PitchPreviewPage />} />
          <Route path="games/:gameId" element={<CabinetGameRoute />} />
        </Route>

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      {!overhead && <GameBottomNavigation onCreateGame={handleCreateGame} />}
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <ToastProvider>
          <CityFilterProvider>
            <AppShell />
          </CityFilterProvider>
        </ToastProvider>
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
