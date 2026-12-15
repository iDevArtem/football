// frontend/src/App.tsx
import { useCallback, useEffect, useRef, useState } from "react";
import {
  BrowserRouter,
  Link,
  Navigate,
  Outlet,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { Send, Shield } from "lucide-react";
import { CabinetLayout } from "./components/CabinetLayout";
import { CreateGameModal } from "./components/CreateGameModal";
import { GameBottomNavigation } from "./components/home/GameBottomNavigation";
import {
  HERO_VIEWS,
  readStoredHeroVariant,
  saveHeroVariant,
  type HeroVariant,
} from "./components/home/homeUtils";
import { EmptyState } from "./components/ui/EmptyState";
import { ModalSheet } from "./components/ui/ModalSheet";
import { ToastProvider } from "./components/ui/ToastContext";
import { useAppConfig } from "./hooks/useAppConfig";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { CityFilterProvider } from "./hooks/useCityFilter";
import { useTelegram } from "./hooks/useTelegram";
import { CabinetDashboardPage } from "./pages/CabinetDashboardPage";
import { CabinetPage } from "./pages/CabinetPage";
import { ClubWorkspacePage } from "./pages/ClubWorkspacePage";
import { GamesHistoryPage } from "./pages/GamesHistoryPage";
import { HomePage } from "./pages/HomePage";
import { InviteAcceptPage } from "./pages/InviteAcceptPage";
import { LoginPage } from "./pages/LoginPage";
import { MyClubsPage } from "./pages/MyClubsPage";
import { MyProfilePage } from "./pages/MyProfilePage";
import { PitchPreviewPage } from "./pages/PitchPreviewPage";
import { PlayerProfilePage } from "./pages/PlayerProfilePage";
import { PublicClubDetailPage } from "./pages/PublicClubDetailPage";
import { PublicClubsPage } from "./pages/PublicClubsPage";
import { RegisterPage } from "./pages/RegisterPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";
import { VotesPreviewPage } from "./pages/VotesPreviewPage";

const IS_DEV = Boolean(
  (import.meta as unknown as { env?: { DEV?: boolean } }).env?.DEV
);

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
  if (pathname === "/") return "Афиша";
  if (pathname.startsWith("/clubs/")) return "Страница клуба";
  if (pathname.startsWith("/clubs")) return "Каталог клубов";
  if (pathname.startsWith("/invite/")) return "Приглашение";
  if (pathname === "/login") return "Вход";
  if (pathname === "/register") return "Регистрация";
  if (pathname === "/verify-email") return "Проверка почты";
  if (pathname === "/reset-password") return "Сброс пароля";
  if (pathname === "/cabinet") return "Обзор";
  if (pathname.startsWith("/cabinet/clubs/")) return "Клуб";
  if (pathname.startsWith("/cabinet/clubs")) return "Мои клубы";
  if (pathname === "/cabinet/games/history") return "История игр";
  if (pathname === "/cabinet/games/pitch") return "Расстановка";
  if (pathname.startsWith("/cabinet/games")) return "Игры";
  if (pathname.startsWith("/cabinet/players/")) return "Карточка игрока";
  if (pathname === "/cabinet/profile/votes") return "Голосование";
  if (pathname.startsWith("/cabinet/profile")) return "Мой профиль";
  return "Афиша";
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

function HomeRoute({
  heroVariant,
  onSelectVariant,
  onCreateGame,
}: {
  heroVariant: HeroVariant;
  onSelectVariant: (variant: HeroVariant) => void;
  onCreateGame: () => void;
}) {
  const navigate = useNavigate();
  return (
    <HomePage
      heroVariant={heroVariant}
      onSelectVariant={onSelectVariant}
      onCreateGame={onCreateGame}
      onGoToCabinet={(gameId) => {
        if (gameId) {
          navigate(`/cabinet/games/${gameId}`);
        } else {
          navigate("/cabinet");
        }
      }}
    />
  );
}

function CabinetGameRoute() {
  const { gameId } = useParams<{ gameId?: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const inviteToken = searchParams.get("invite")?.trim() || null;

  return (
    <CabinetPage
      initialGameId={gameId || null}
      inviteToken={inviteToken}
      onSelectGame={(id) => {
        navigate(`/cabinet/games/${id}`);
      }}
    />
  );
}

function RequireCabinetAuth() {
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
                  Попробуйте обновить экран.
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

  return <CabinetLayout />;
}

function AppShell() {
  const { user } = useAuth();
  const { bot_username } = useAppConfig();
  const { isTma, startParam } = useTelegram();
  const location = useLocation();
  const navigate = useNavigate();
  const handledStartParamRef = useRef<string | null>(null);
  const tmaInitialRedirectDoneRef = useRef(false);

  const [heroVariant, setHeroVariant] = useState<HeroVariant>(
    readStoredHeroVariant
  );
  const [createOpen, setCreateOpen] = useState(false);
  const [devScreensOpen, setDevScreensOpen] = useState(false);

  const handleSelectVariant = useCallback((variant: HeroVariant) => {
    setHeroVariant(variant);
    saveHeroVariant(variant);
    if (window.scrollY > 0) {
      window.scrollTo({ top: 0, behavior: "auto" });
    }
  }, []);

  const handleCreateGame = useCallback(() => {
    if (user) {
      setCreateOpen(true);
    } else {
      navigate("/login?next=/cabinet/games");
    }
  }, [user, navigate]);

  useEffect(() => {
    document.body.classList.toggle("intg", isTma);
    return () => {
      document.body.classList.remove("intg");
    };
  }, [isTma]);

  useEffect(() => {
    document.title = `${resolvePageTitle(location.pathname)} · Футбол`;
  }, [location.pathname]);

  // Query-string ?game_id=... deep-link (only fires when location.search actually contains game_id)
  useEffect(() => {
    const { gameId, inviteToken } = parseQueryDeepLink(location.search);
    if (!gameId) return;

    tmaInitialRedirectDoneRef.current = true;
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

    const { gameId, inviteToken } = parseStartParamDeepLink(startParam);
    if (gameId) {
      tmaInitialRedirectDoneRef.current = true;
      const targetPath = `/cabinet/games/${gameId}`;
      const targetSearch = inviteToken
        ? `?invite=${encodeURIComponent(inviteToken)}`
        : "";
      navigate(`${targetPath}${targetSearch}`, { replace: true });
    }
  }, [startParam, navigate]);

  // Initial TMA redirect from / to /cabinet (runs at most once per session)
  useEffect(() => {
    if (!isTma || tmaInitialRedirectDoneRef.current) return;
    tmaInitialRedirectDoneRef.current = true;

    if (location.pathname === "/" || location.pathname === "/app") {
      navigate("/cabinet", { replace: true });
    }
  }, [isTma, location.pathname, navigate]);

  const cleanBotUsername = (bot_username || "mini_football_robot")
    .trim()
    .replace(/^@+/, "");

  return (
    <>
      <Routes>
        {/* Home Route */}
        <Route
          path="/"
          element={
            <HomeRoute
              heroVariant={heroVariant}
              onSelectVariant={handleSelectVariant}
              onCreateGame={handleCreateGame}
            />
          }
        />

        {/* Public & Auth Routes */}
        <Route element={<PublicLayout />}>
          <Route path="/clubs" element={<PublicClubsPage />} />
          <Route path="/clubs/:slug" element={<PublicClubDetailPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/invite/:token" element={<InviteAcceptPage />} />
          <Route path="/app" element={<Navigate to="/cabinet" replace />} />
        </Route>

        {/* Protected Cabinet Routes */}
        <Route path="/cabinet" element={<RequireCabinetAuth />}>
          <Route index element={<CabinetDashboardPage />} />
          <Route path="clubs" element={<MyClubsPage />} />
          <Route path="clubs/:clubId" element={<ClubWorkspacePage />} />
          <Route path="games" element={<CabinetGameRoute />} />
          <Route path="games/history" element={<GamesHistoryPage />} />
          <Route path="games/pitch" element={<PitchPreviewPage />} />
          <Route path="games/:gameId" element={<CabinetGameRoute />} />
          <Route path="players/:userId" element={<PlayerProfilePage />} />
          <Route path="profile" element={<MyProfilePage />} />
          <Route path="profile/votes" element={<VotesPreviewPage />} />
        </Route>

        {/* Fallback */}
        <Route path="*" element={<Navigate to="/" replace />} />
      </Routes>

      <GameBottomNavigation
        user={user}
        botUsername={bot_username}
        activeVariant={heroVariant}
        onCreateGame={handleCreateGame}
        onOpenDevScreens={IS_DEV ? () => setDevScreensOpen(true) : undefined}
      />

      <CreateGameModal
        isOpen={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={(gameId) => navigate(`/cabinet/games/${gameId}`)}
      />

      {IS_DEV ? (
        <ModalSheet
          open={devScreensOpen}
          onClose={() => setDevScreensOpen(false)}
          title="Экраны (Dev)"
        >
          <p className="muted">
            Переключение вариантов главного баннера и быстрый переход по разделам.
          </p>
          <div className="stack">
            {HERO_VIEWS.map((view) => (
              <button
                key={view.id}
                type="button"
                className={`btn ${heroVariant === view.id ? "active" : "secondary"}`}
                onClick={() => {
                  handleSelectVariant(view.id);
                  setDevScreensOpen(false);
                  if (location.pathname !== "/") {
                    navigate("/");
                  }
                }}
              >
                <span>
                  0{view.id} · {view.label}
                </span>
              </button>
            ))}
          </div>
          <div className="stack">
            <Link
              to="/clubs"
              className="btn secondary"
              onClick={() => setDevScreensOpen(false)}
            >
              Каталог клубов
            </Link>
            <Link
              to="/cabinet"
              className="btn secondary"
              onClick={() => setDevScreensOpen(false)}
            >
              Личный кабинет
            </Link>
            <a
              href={`https://t.me/${cleanBotUsername}`}
              target="_blank"
              rel="noopener noreferrer"
              className="btn secondary"
            >
              <Send size={17} strokeWidth={1.85} className="i" aria-hidden="true" />
              <span>Открыть Telegram-бот</span>
            </a>
          </div>
        </ModalSheet>
      ) : null}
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
