import { Badge } from "./ui/Badges";
import "../styles/players.css";

export interface CoachCardProps {
  specialization?: string | null;
  experienceYears?: number | null;
  bio?: string | null;
}

function formatYearsLabel(years: number): string {
  const mod100 = Math.abs(years) % 100;
  const mod10 = Math.abs(years) % 10;
  if (mod100 >= 11 && mod100 <= 14) return "лет";
  if (mod10 === 1) return "год";
  if (mod10 >= 2 && mod10 <= 4) return "года";
  return "лет";
}

export function CoachCard({
  specialization,
  experienceYears,
  bio,
}: CoachCardProps) {
  const trimmedSpec = specialization?.trim() || "";
  const trimmedBio = bio?.trim() || "";
  const hasYears =
    typeof experienceYears === "number" && Number.isFinite(experienceYears);

  if (!trimmedSpec && !hasYears && !trimmedBio) {
    return null;
  }

  const normalizedYears = hasYears ? Math.max(0, Math.trunc(experienceYears)) : 0;

  return (
    <div className="panel pl-coach">
      <div className="row between wrap">
        <h2>Тренер</h2>
        {hasYears ? (
          <Badge color="purple">
            {`Стаж ${normalizedYears} ${formatYearsLabel(normalizedYears)}`}
          </Badge>
        ) : null}
      </div>
      {trimmedSpec ? <h3>{trimmedSpec}</h3> : null}
      {trimmedBio ? <p className="pl-text">{trimmedBio}</p> : null}
    </div>
  );
}
