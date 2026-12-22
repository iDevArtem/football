import { codes, skills, type Scores } from "../../types/football";

export function ScoreFields({ scores }: { scores?: Scores }) {
  return (
    <div className="fb-inputs">
      {codes.map((code) => (
        <label key={code}>
          {skills[code]}
          <select name={code} required defaultValue={scores?.[code] ?? ""}>
            <option value="" disabled>
              Выбрать
            </option>
            {Array.from({ length: 10 }, (_, i) => (
              <option key={i} value={i + 1}>
                {i + 1}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

export function readScores(data: FormData): Scores {
  return Object.fromEntries(codes.map((k) => [k, Number(data.get(k))])) as Scores;
}

export function SkillBars({ scores }: { scores: Scores }) {
  return (
    <div className="fb-bars">
      {codes.map((code) => (
        <div key={code}>
          <span>{skills[code]}</span>
          <span aria-hidden="true">
            <i style={{ width: scores[code] * 10 + "%" }} />
          </span>
          <b>{scores[code].toLocaleString("ru-RU")}</b>
        </div>
      ))}
    </div>
  );
}

export function deadline(at: number) {
  return new Date(at).toLocaleString("ru-RU", {
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}
