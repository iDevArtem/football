// frontend/src/App.tsx
import { useState, useEffect } from "react";
import { AuthProvider } from "./hooks/useAuth";
import { useTelegram } from "./hooks/useTelegram";
import { Navbar } from "./components/Navbar";
import { PublicSchedule } from "./pages/PublicSchedule";
import { CabinetPage } from "./pages/CabinetPage";

function parseDeepLink(search: string, startParam: string | null): {
  gameId: string | null;
  inviteToken: string | null;
} {
  const params = new URLSearchParams(search);
  const queryGameId = params.get("game_id")?.trim() || null;
  const queryInvite = params.get("invite")?.trim() || null;

  if (queryGameId) {
    return { gameId: queryGameId, inviteToken: queryInvite };
  }

  if (startParam) {
    const withToken = startParam.match(/^game_([a-f0-9]{24})_([A-Za-z0-9_-]+)$/i);
    if (withToken) {
      return { gameId: withToken[1], inviteToken: withToken[2] };
    }
    const idOnly = startParam.match(/^game_([a-f0-9]{24})$/i);
    if (idOnly) {
      return { gameId: idOnly[1], inviteToken: null };
    }
  }

  return { gameId: null, inviteToken: null };
}

function AppContent() {
  const { isTma, startParam } = useTelegram();
  const [currentTab, setCurrentTab] = useState<"schedule" | "cabinet">("schedule");
  const [selectedGameId, setSelectedGameId] = useState<string | null>(null);
  const [inviteToken, setInviteToken] = useState<string | null>(null);

  useEffect(() => {
    const { gameId, inviteToken: token } = parseDeepLink(window.location.search, startParam);

    if (gameId) {
      setSelectedGameId(gameId);
      setInviteToken(token);
      setCurrentTab("cabinet");
    } else if (isTma || window.location.pathname.startsWith("/app")) {
      setCurrentTab("cabinet");
    }

    const handlePopState = () => {
      const parsed = parseDeepLink(window.location.search, null);
      if (parsed.gameId) {
        setSelectedGameId(parsed.gameId);
        setInviteToken(parsed.inviteToken);
        setCurrentTab("cabinet");
      } else if (window.location.pathname.startsWith("/app")) {
        setCurrentTab("cabinet");
      } else {
        setCurrentTab("schedule");
      }
    };

    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [isTma, startParam]);

  const handleTabChange = (tab: "schedule" | "cabinet") => {
    setCurrentTab(tab);
    const newPath = tab === "cabinet" ? "/app" : "/";
    if (window.location.pathname !== newPath) {
      window.history.pushState({}, "", newPath);
    }
  };

  const handleGoToCabinet = (gameId?: string) => {
    if (gameId) {
      setSelectedGameId(gameId);
      setInviteToken(null);
    }
    handleTabChange("cabinet");
  };

  return (
    <div className="min-h-screen bg-slate-950 text-slate-100 flex flex-col">
      <Navbar currentTab={currentTab} onTabChange={handleTabChange} />

      <main className="flex-1 pb-16">
        {currentTab === "schedule" ? (
          <PublicSchedule onGoToCabinet={handleGoToCabinet} />
        ) : (
          <CabinetPage
            initialGameId={selectedGameId}
            inviteToken={inviteToken}
            onSelectGame={(id) => {
              setSelectedGameId(id);
              if (id !== selectedGameId) {
                setInviteToken(null);
              }
            }}
          />
        )}
      </main>

      <footer className="py-6 border-t border-slate-900 text-center text-xs text-slate-500">
        <p>⚽ Football Telegram Bot & Mini App</p>
      </footer>
    </div>
  );
}

export function App() {
  return (
    <AuthProvider>
      <AppContent />
    </AuthProvider>
  );
}

export default App;
