import { useState, type DragEvent } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Minus, Plus, Shuffle } from "lucide-react";
import { DEMO_PLAYERS } from "../components/teasers/demoData";
import { Badge, PositionBadge } from "../components/ui/Badges";
import { PlayerAvatar } from "../components/ui/PlayerAvatar";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useToast } from "../components/ui/ToastContext";

const TEAM_LABELS = ["А", "Б", "В"] as const;

export function PitchPreviewPage() {
  const { toast } = useToast();

  const [teams, setTeams] = useState<2 | 3>(2);
  const [pitch, setPitch] = useState<number[]>(() =>
    Array.from({ length: 15 }, (_, i) => i)
  );
  const [chosen, setChosen] = useState<number | null>(null);
  const [scores, setScores] = useState<[number, number, number]>([3, 2, 1]);

  const swapIndices = (fromIdx: number, toIdx: number) => {
    if (fromIdx === toIdx) {
      setChosen(null);
      return;
    }
    setPitch((prev) => {
      const next = [...prev];
      [next[fromIdx], next[toIdx]] = [next[toIdx], next[fromIdx]];
      return next;
    });
    setChosen(null);
  };

  const handleSlotClick = (slotGlobalIndex: number) => {
    if (chosen === null) {
      setChosen(slotGlobalIndex);
    } else {
      swapIndices(chosen, slotGlobalIndex);
    }
  };

  const handleDragStart = (
    e: DragEvent<HTMLButtonElement>,
    slotGlobalIndex: number
  ) => {
    setChosen(slotGlobalIndex);
    e.dataTransfer.setData("text/plain", String(slotGlobalIndex));
    e.dataTransfer.effectAllowed = "move";
  };

  const handleDragOver = (e: DragEvent<HTMLButtonElement>) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
  };

  const handleDrop = (
    e: DragEvent<HTMLButtonElement>,
    targetGlobalIndex: number
  ) => {
    e.preventDefault();
    const raw = e.dataTransfer.getData("text/plain");
    const fromIdx = raw !== "" ? Number(raw) : chosen;
    if (
      fromIdx !== null &&
      Number.isInteger(fromIdx) &&
      fromIdx >= 0 &&
      fromIdx < pitch.length
    ) {
      swapIndices(fromIdx, targetGlobalIndex);
    } else {
      setChosen(null);
    }
  };

  const handleSetTeams = (count: 2 | 3) => {
    setTeams(count);
    setChosen(null);
  };

  const handleBalance = () => {
    const activeCount = teams * 5;
    const sorted = [...pitch.slice(0, activeCount)].sort((a, b) =>
      DEMO_PLAYERS[a].pos.localeCompare(DEMO_PLAYERS[b].pos)
    );
    const distributed = Array.from({ length: teams }, (_, teamIdx) =>
      sorted.filter((_, idx) => idx % teams === teamIdx)
    ).flat();
    const bench = pitch.slice(activeCount);
    setPitch([...distributed, ...bench]);
    setChosen(null);
    toast("Пример распределения по амплуа");
  };

  const handleScoreDelta = (teamIndex: number, delta: number) => {
    setScores((prev) => {
      const next: [number, number, number] = [...prev];
      next[teamIndex] = Math.max(0, next[teamIndex] + delta);
      return next;
    });
  };

  return (
    <div className="stack">
      <div className="row between wrap">
        <div className="row wrap">
          <SectionHeading as="h1">Расстановка</SectionHeading>
          <Badge color="purple">Этап 3 · скоро</Badge>
        </div>
        <Link to="/cabinet/games" className="btn secondary">
          <ArrowLeft
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>К матчам</span>
        </Link>
      </div>

      <div className="row wrap">
        <button
          type="button"
          className={`btn ${teams === 2 ? "active" : "ghost"}`}
          onClick={() => handleSetTeams(2)}
        >
          2 команды
        </button>
        <button
          type="button"
          className={`btn ${teams === 3 ? "active" : "ghost"}`}
          onClick={() => handleSetTeams(3)}
        >
          3 команды
        </button>
        <button type="button" className="btn primary" onClick={handleBalance}>
          <Shuffle
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Автобаланс</span>
        </button>
      </div>

      <p className="muted">
        Нажмите на двух игроков, чтобы поменять их местами. На компьютере можно
        перетащить игрока. Демонстрация будущего этапа.
      </p>

      <div className={`grid${teams} fields`}>
        {Array.from({ length: teams }, (_, teamIdx) => (
          <div key={TEAM_LABELS[teamIdx]} className="fieldgame">
            <h3>Команда {TEAM_LABELS[teamIdx]}</h3>
            {pitch
              .slice(teamIdx * 5, teamIdx * 5 + 5)
              .map((playerIdx, slotIdx) => {
                const player = DEMO_PLAYERS[playerIdx] ?? DEMO_PLAYERS[0];
                const globalIndex = teamIdx * 5 + slotIdx;
                const isMarked = chosen === globalIndex;
                return (
                  <button
                    key={`${teamIdx}-${slotIdx}`}
                    type="button"
                    draggable
                    className={`pitchPlayer slot${slotIdx}${isMarked ? " marked" : ""}`}
                    onClick={() => handleSlotClick(globalIndex)}
                    onDragStart={(e) => handleDragStart(e, globalIndex)}
                    onDragOver={handleDragOver}
                    onDrop={(e) => handleDrop(e, globalIndex)}
                    onDragEnd={() => setChosen(null)}
                  >
                    <PlayerAvatar
                      name={player.name}
                      avatarUrl={player.avatarUrl}
                      size={45}
                    />
                    <small>{player.name.split(" ")[0]}</small>
                    <PositionBadge code={player.pos} />
                  </button>
                );
              })}
          </div>
        ))}
      </div>

      <div className="panel stack">
        <h2>Протокол игры</h2>
        <div className="row between wrap">
          {Array.from({ length: teams }, (_, teamIdx) => (
            <div key={TEAM_LABELS[teamIdx]} className="row">
              <b>{TEAM_LABELS[teamIdx]}</b>
              <button
                type="button"
                className="ib"
                aria-label={`Убрать гол команде ${TEAM_LABELS[teamIdx]}`}
                title="Убрать гол"
                onClick={() => handleScoreDelta(teamIdx, -1)}
              >
                <Minus
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
              </button>
              <span className="time">{scores[teamIdx]}</span>
              <button
                type="button"
                className="ib"
                aria-label={`Добавить гол команде ${TEAM_LABELS[teamIdx]}`}
                title="Добавить гол"
                onClick={() => handleScoreDelta(teamIdx, 1)}
              >
                <Plus
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
              </button>
            </div>
          ))}
        </div>
        <small>Счёт меняется только в этом макете.</small>
      </div>
    </div>
  );
}
