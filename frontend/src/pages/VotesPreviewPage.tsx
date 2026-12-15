import { useState } from "react";
import { Link } from "react-router-dom";
import { ArrowLeft, Circle, CircleCheck, Trophy } from "lucide-react";
import { DEMO_PLAYERS, DEMO_SKILLS } from "../components/teasers/demoData";
import { Badge, PositionBadge } from "../components/ui/Badges";
import { PlayerAvatar } from "../components/ui/PlayerAvatar";
import { SectionHeading } from "../components/ui/SectionHeading";
import { useToast } from "../components/ui/ToastContext";

const NOMINEES = DEMO_PLAYERS.slice(1, 6);

export function VotesPreviewPage() {
  const { toast } = useToast();
  const defaultSkills = DEMO_SKILLS.map(([, , value]) => value);

  const [selectedIndex, setSelectedIndex] = useState<number>(NOMINEES[0].id);
  const [skillValues, setSkillValues] = useState<number[]>(defaultSkills);
  const [votedIndex, setVotedIndex] = useState<number | null>(null);
  const [votedSkillsByPlayer, setVotedSkillsByPlayer] = useState<
    Record<number, number[]>
  >({});

  const selectedPlayer =
    NOMINEES.find((p) => p.id === selectedIndex) ?? NOMINEES[0];
  const votedPlayer =
    votedIndex !== null
      ? NOMINEES.find((p) => p.id === votedIndex) ?? null
      : null;

  const handleSelectTeammate = (playerId: number) => {
    setSelectedIndex(playerId);
    setSkillValues(votedSkillsByPlayer[playerId] ?? defaultSkills);
  };

  const handleCastVote = () => {
    setVotedIndex(selectedIndex);
    setVotedSkillsByPlayer((prev) => ({
      ...prev,
      [selectedIndex]: [...skillValues],
    }));
    toast("Голос учтён в демо");
  };

  return (
    <div className="stack">
      <div className="row between wrap">
        <div className="row wrap">
          <SectionHeading as="h1">Голосование</SectionHeading>
          <Badge color="purple">Этап 2 · скоро</Badge>
        </div>
        <Link to="/cabinet/profile?tab=rating" className="btn secondary">
          <ArrowLeft
            size={18}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
          <span>Назад к рейтингу</span>
        </Link>
      </div>

      <p className="muted">
        Демонстрация будущего этапа. Выбор MVP и оценка навыков после матча
        работают локально и не сохраняются на сервере.
      </p>

      <div className="grid2">
        <div className="panel stack">
          <h2>Игрок матча</h2>
          <small>Выберите одного одноклубника</small>
          {NOMINEES.map((player) => {
            const isSelected = selectedIndex === player.id;
            return (
              <button
                key={player.id}
                type="button"
                className={`row voteItem ${isSelected ? "active" : ""}`}
                onClick={() => handleSelectTeammate(player.id)}
              >
                <PlayerAvatar
                  name={player.name}
                  avatarUrl={player.avatarUrl}
                  size={40}
                />
                <b>{player.name}</b>
                <PositionBadge code={player.pos} />
                <span className="right">
                  {isSelected ? (
                    <CircleCheck
                      size={18}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                  ) : (
                    <Circle
                      size={18}
                      strokeWidth={1.85}
                      className="i"
                      aria-hidden="true"
                    />
                  )}
                </span>
              </button>
            );
          })}
        </div>

        <div className="panel stack">
          <h2>Оценка игры</h2>
          <b>{selectedPlayer.name}</b>
          <div id="pl-rate" className="stack">
            {DEMO_SKILLS.map(([code, label], idx) => (
              <label key={code} className="voteSkill">
                <span>{label}</span>
                <input
                  type="range"
                  min={0}
                  max={99}
                  value={skillValues[idx]}
                  onChange={(e) => {
                    const nextVal = Number(e.target.value);
                    setSkillValues((prev) =>
                      prev.map((v, i) => (i === idx ? nextVal : v))
                    );
                  }}
                />
                <output>{skillValues[idx]}</output>
              </label>
            ))}
          </div>

          <button
            type="button"
            className="btn primary"
            onClick={handleCastVote}
          >
            <Trophy
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>Отдать голос</span>
          </button>

          {votedPlayer ? (
            <p className="lime" role="status">
              Ваш выбор MVP · {votedPlayer.name}
            </p>
          ) : null}
        </div>
      </div>
    </div>
  );
}
