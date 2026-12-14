// frontend/src/App.tsx
import { useEffect, useRef, useState } from "react";
import {
  BrowserRouter,
  Navigate,
  Route,
  Routes,
  useLocation,
  useNavigate,
  useParams,
  useSearchParams,
} from "react-router-dom";
import { CabinetLayout } from "./components/CabinetLayout";
import { Navbar } from "./components/Navbar";
import { AuthProvider, useAuth } from "./hooks/useAuth";
import { useTelegram } from "./hooks/useTelegram";
import { CabinetDashboardPage } from "./pages/CabinetDashboardPage";
import { CabinetPage } from "./pages/CabinetPage";
import { ClubWorkspacePage } from "./pages/ClubWorkspacePage";
import { InviteAcceptPage } from "./pages/InviteAcceptPage";
import { LoginPage } from "./pages/LoginPage";
import { MyClubsPage } from "./pages/MyClubsPage";
import { MyProfilePage } from "./pages/MyProfilePage";
import { PlayerProfilePage } from "./pages/PlayerProfilePage";
import { PublicClubDetailPage } from "./pages/PublicClubDetailPage";
import { PublicClubsPage } from "./pages/PublicClubsPage";
import { PublicSchedule } from "./pages/PublicSchedule";
import { RegisterPage } from "./pages/RegisterPage";
import { ResetPasswordPage } from "./pages/ResetPasswordPage";
import { VerifyEmailPage } from "./pages/VerifyEmailPage";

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

function PublicScheduleRoute() {
  const navigate = useNavigate();
  return (
    <PublicSchedule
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
      <div className="flex flex-col items-center justify-center min-h-[60vh] gap-3">
        <div className="w-8 h-8 rounded-full border-2 border-emerald-500 border-t-transparent animate-spin" />
        <p className="text-xs text-slate-400">
          {isTma ? "Авторизация через Telegram..." : "Загрузка профиля..."}
        </p>
      </div>
    );
  }

  if (!user) {
    if (isTma) {
      return (
        <div className="max-w-md mx-auto px-4 py-12">
          <div className="bg-slate-900 border border-slate-800 rounded-3xl p-6 text-center space-y-4">
            <h2 className="text-base font-bold text-white">Ошибка входа в Telegram Mini App</h2>
            <p className="text-xs text-slate-400">
              Не удалось автоматически подтвердить сессию Telegram. Попробуйте обновить экран.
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
              className="px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-50 text-white text-xs font-bold transition"
            >
              {retrying ? "Повторяем..." : "Повторить"}
            </button>
          </div>
        </div>
      );
    }

    const nextTarget = `${location.pathname}${location.search}`;
    return <Navigate to={`/login?next=${encodeURIComponent(nextTarget)}`} replace />;
  }

  return <CabinetLayout />;
}

function AppShell() {
  const { isTma, startParam } = useTelegram();
  const location = useLocation();
  const navigate = useNavigate();
  const handledStartParamRef = useRef<string | null>(null);
  const tmaInitialRedirectDoneRef = useRef(false);

  // Query-string ?game_id=... deep-link (only fires when location.search actually contains game_id)
  useEffect(() => {
    const { gameId, inviteToken } = parseQueryDeepLink(location.search);
    if (!gameId) return;

    tmaInitialRedirectDoneRef.current = true;
    const targetPath = `/cabinet/games/${gameId}`;
    const targetSearch = inviteToken ? `?invite=${encodeURIComponent(inviteToken)}` : "";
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
      const targetSearch = inviteToken ? `?invite=${encodeURIComponent(inviteToken)}` : "";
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

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <Navbar />

      <main className="flex-1">
        <Routes>
          {/* Public Routes */}
          <Route path="/" element={<PublicScheduleRoute />} />
          <Route path="/clubs" element={<PublicClubsPage />} />
          <Route path="/clubs/:slug" element={<PublicClubDetailPage />} />
          <Route path="/login" element={<LoginPage />} />
          <Route path="/register" element={<RegisterPage />} />
          <Route path="/verify-email" element={<VerifyEmailPage />} />
          <Route path="/reset-password" element={<ResetPasswordPage />} />
          <Route path="/invite/:token" element={<InviteAcceptPage />} />
          <Route path="/app" element={<Navigate to="/cabinet" replace />} />

          {/* Protected Cabinet Routes */}
          <Route path="/cabinet" element={<RequireCabinetAuth />}>
            <Route index element={<CabinetDashboardPage />} />
            <Route path="clubs" element={<MyClubsPage />} />
            <Route path="clubs/:clubId" element={<ClubWorkspacePage />} />
            <Route path="games" element={<CabinetGameRoute />} />
            <Route path="games/:gameId" element={<CabinetGameRoute />} />
            <Route path="players/:userId" element={<PlayerProfilePage />} />
            <Route path="profile" element={<MyProfilePage />} />
          </Route>

          {/* Fallback */}
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </main>

      <footer className="py-6 border-t border-slate-900 text-center text-xs text-slate-500">
        <p>⚽ Football Telegram Bot & Platform</p>
      </footer>
    </div>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <AuthProvider>
        <AppShell />
      </AuthProvider>
    </BrowserRouter>
  );
}

export default App;
