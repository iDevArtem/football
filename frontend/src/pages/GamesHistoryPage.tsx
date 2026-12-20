import { useGameData } from "../hooks/useGameData";
// frontend/src/pages/GamesHistoryPage.tsx
import { useState } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Archive, ArrowLeft } from "lucide-react";
import { MatchCard } from "../components/MatchCard";
import { EmptyState } from "../components/ui/EmptyState";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useAuth } from "../hooks/useAuth";
import type { GameSummary } from "../types/domain";

export function GamesHistoryPage() {
  const { user } = useAuth();
  const navigate = useNavigate();

  const { data: games = [], loading, error } = useGameData<GameSummary[]>(user ? "/games/history" : null);
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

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
