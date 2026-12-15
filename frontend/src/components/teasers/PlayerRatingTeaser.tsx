import { useState } from "react";
import { Link } from "react-router-dom";
import { ChartNoAxesCombined, Check, Trophy } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import type { ClubRole, ClubSummary, User } from "../../types/domain";
import { PlayerShieldCard } from "../PlayerShieldCard";
import { Badge } from "../ui/Badges";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { DEMO_CLUB, DEMO_SEASON_STATS, DEMO_SKILLS } from "./demoData";

export interface PlayerRatingTeaserProps {
  user?: User | null;
  primaryClub?: ClubSummary | null;
  primaryClubRoles?: ClubRole[] | null;
}

const RADAR_RINGS = [20, 40, 60, 80, 100] as const;

function radarPoint(index: number, value: number): string {
  const angle = (Math.PI * index) / 3;
  const x = 160 + Math.sin(angle) * value;
  const y = 140 - Math.cos(angle) * value;
  return `${x.toFixed(1)},${y.toFixed(1)}`;
}

function radarPolygon(values: number[]): string {
  return values.map((val, idx) => radarPoint(idx, val)).join(" ");
}

export function PlayerRatingTeaser({
  user: propUser,
  primaryClub = null,
  primaryClubRoles = null,
}: PlayerRatingTeaserProps) {
  const { user: authUser } = useAuth();
  const { toast } = useToast();

  const profile = propUser ?? authUser;
  const baseValues = DEMO_SKILLS.map(([, , value]) => value);

  const [selfVotes, setSelfVotes] = useState<number[] | null>(null);
  const [rateModalOpen, setRateModalOpen] = useState(false);
  const [draftVotes, setDraftVotes] = useState<number[]>(baseValues);

  const displayName =
    profile?.display_name ||
    [profile?.first_name, profile?.last_name].filter(Boolean).join(" ") ||
    "Игрок";

  const cardClub = primaryClub
    ? {
        id: primaryClub.id,
        name: primaryClub.name,
        logoUrl: primaryClub.logo_url,
      }
    : {
        id: null,
        name: DEMO_CLUB.name,
        logoUrl: null,
      };

  const openRateModal = () => {
    setDraftVotes(selfVotes ? [...selfVotes] : [...baseValues]);
    setRateModalOpen(true);
  };

  const handleApplySelfRate = () => {
    setSelfVotes([...draftVotes]);
    setRateModalOpen(false);
    toast("Самооценка добавлена на радар");
  };

  return (
    <>
      <div className="pl-layout">
        <div className="pl-left">
          <PlayerShieldCard
            name={displayName}
            avatarUrl={profile?.avatar_url}
            primaryPosition={profile?.player_profile?.primary_position ?? null}
            secondaryPositions={
              profile?.player_profile?.secondary_positions ?? []
            }
            preferredFoot={profile?.player_profile?.preferred_foot ?? null}
            city={profile?.city ?? null}
            club={cardClub}
            roles={primaryClubRoles}
            foilMode={{
              ovr: 84,
              mvp: true,
              skills: DEMO_SKILLS,
            }}
          />
          <p className="pl-future">
            Пример будущей карточки. Рейтинг и статистика демонстрационные.
          </p>
        </div>

        <section className="stack">
          <div className="panel stack">
            <div className="row between wrap">
              <h2>Характеристики</h2>
              <Badge color="gold">Этап 2 · скоро</Badge>
            </div>

            <svg
              className="pl-radar"
              viewBox="0 0 320 284"
              role="img"
              aria-label="Радар шести навыков футболиста"
            >
              <g stroke="#4e356a" strokeWidth="1" fill="none">
                {RADAR_RINGS.map((r) => (
                  <polygon
                    key={r}
                    points={radarPolygon(baseValues.map(() => r))}
                  />
                ))}
                {baseValues.map((_, i) => (
                  <path key={i} d={`M160 140L${radarPoint(i, 100)}`} />
                ))}
              </g>

              <polygon
                points={radarPolygon(baseValues)}
                fill="rgba(255, 206, 72, 0.24)"
                stroke="var(--lime)"
                strokeWidth="2.5"
              />

              {selfVotes ? (
                <polygon
                  points={radarPolygon(selfVotes)}
                  fill="#6ec8ff15"
                  stroke="var(--blue)"
                  strokeWidth="2"
                  strokeDasharray="4 3"
                />
              ) : null}

              {DEMO_SKILLS.map(([code, , score], i) => (
                <g key={code}>
                  <g transform={`translate(${radarPoint(i, score)})`}>
                    <circle r="4" fill="var(--lime)" />
                  </g>
                  <g transform={`translate(${radarPoint(i, 122)})`}>
                    <text
                      x="0"
                      y="6"
                      textAnchor="middle"
                      fill="#e7edf1"
                      fontSize="15"
                      fontWeight="700"
                    >
                      {code}
                    </text>
                  </g>
                </g>
              ))}
            </svg>

            {selfVotes ? (
              <div className="row wrap">
                <Badge color="lime">Оценка клуба</Badge>
                <Badge color="blue">Самооценка</Badge>
              </div>
            ) : null}

            <div className="pl-skillgrid">
              {DEMO_SKILLS.map(([code, label, score]) => (
                <div key={code} className="row between">
                  <span>{label}</span>
                  <b>{score}</b>
                </div>
              ))}
            </div>

            <div className="row wrap">
              <button
                type="button"
                className="btn secondary"
                onClick={openRateModal}
              >
                <ChartNoAxesCombined
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>
                  {selfVotes ? "Изменить самооценку" : "Оценить себя"}
                </span>
              </button>

              <Link to="/cabinet/profile/votes" className="btn primary">
                <Trophy
                  size={18}
                  strokeWidth={1.85}
                  className="i"
                  aria-hidden="true"
                />
                <span>Голосование MVP · Этап 2</span>
              </Link>
            </div>
          </div>

          <section className="panel stack">
            <div className="row between wrap">
              <h2>За сезон</h2>
              <Badge color="blue">Этап 3 · скоро</Badge>
            </div>
            <div className="pl-season">
              {DEMO_SEASON_STATS.map((stat) => (
                <span key={stat.label}>
                  <b>{stat.value}</b>
                  {stat.label}
                </span>
              ))}
            </div>
            <small className="muted">
              Демонстрационные данные. Статистика сезона появится на этапе 3.
            </small>
          </section>
        </section>
      </div>

      <ModalSheet
        open={rateModalOpen}
        onClose={() => setRateModalOpen(false)}
        title="Самооценка"
      >
        <div className="stack" id="pl-rate">
          <p className="muted">
            Отметьте, как вы оцениваете каждый навык по шкале от 0 до 99.
          </p>
          {DEMO_SKILLS.map(([code, label], i) => (
            <label key={code} className="pl-slider">
              <span>{label}</span>
              <input
                type="range"
                min={0}
                max={99}
                value={draftVotes[i]}
                onChange={(e) => {
                  const val = Number(e.target.value);
                  setDraftVotes((prev) =>
                    prev.map((item, idx) => (idx === i ? val : item))
                  );
                }}
              />
              <output>{draftVotes[i]}</output>
            </label>
          ))}
          <div className="row wrap">
            <button
              type="button"
              className="btn primary"
              onClick={handleApplySelfRate}
            >
              <Check
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
              <span>Сравнить с оценкой клуба</span>
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => setRateModalOpen(false)}
            >
              Отмена
            </button>
          </div>
        </div>
      </ModalSheet>
    </>
  );
}
