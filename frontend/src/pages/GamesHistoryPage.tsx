// frontend/src/pages/GamesHistoryPage.tsx
import { useEffect, useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Archive, ArrowLeft } from "lucide-react";
import { apiRequest } from "../api/client";
import { MatchCard } from "../components/MatchCard";
import { EmptyState } from "../components/ui/EmptyState";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useAuth } from "../hooks/useAuth";
import type { GameSummary } from "../types/domain";

export function GamesHistoryPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const [games, setGames] = useState<GameSummary[]>([]);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);

    apiRequest<GameSummary[]>("/games/history")
      .then((data) => {
        if (!cancelled) {
          setGames(Array.isArray(data) ? data : []);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setError(err?.message || "Не удалось загрузить историю игр");
        }
      })
      .finally(() => {
        if (!cancelled) {
          setLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [user?.id]);

  const toggleExpand = (gameId: string) => {
    setExpandedIds((prev) => ({
      ...prev,
      [gameId]: !prev[gameId],
    }));
  };

  return (
    <>
      <div className="row between wrap">
        <SectionHeading as="h1">История игр</SectionHeading>
        <Link to="/cabinet/games" className="btn secondary">
          <ArrowLeft
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Активные матчи</span>
        </Link>
      </div>

      {error ? (
        <div className="panel stack" role="alert">
          <p className="red">{error}</p>
        </div>
      ) : loading ? (
        <div className="panel quiet">Загружаем историю матчей...</div>
      ) : games.length === 0 ? (
        <EmptyState
          icon={Archive}
          title="История игр пуста"
          description="Завершённые и отменённые матчи появятся здесь после окончания сборов."
          action={
            <Link to="/cabinet/games" className="btn primary">
              Активные матчи
            </Link>
          }
        />
      ) : (
        <section className="grid2">
          {games.map((game) => (
            <MatchCard
              key={game.id}
              game={game}
              currentUserId={user?.id ?? null}
              expanded={Boolean(expandedIds[game.id])}
              onToggleExpand={() => toggleExpand(game.id)}
              onOpen={() => navigate(`/cabinet/games/${game.id}`)}
            />
          ))}
        </section>
      )}
    </>
  );
}
