import { useState } from "react";
import { ChartColumn, CircleCheck, Pencil, Share2 } from "lucide-react";
import type { Live, Match, Team } from "../../types/live";
import { copyToClipboard } from "../../utils/clipboard";
import { clockText } from "../../utils/liveClock";
import { periodScores, playerStats } from "../../utils/football";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { Jersey } from "./Scenes";

export function MatchScore({ match, teams }: { match: Match; teams: Team[] }) {
  const label = (t: Team) => (
    <span>
      <Jersey team={t} />
      {t.name}
    </span>
  );
  return (
    <div className="arena-score" aria-live="polite">
      {label(teams[0])}
      <strong>{match.score.join(" : ")}</strong>
      {label(teams[1])}
    </div>
  );
}

export function Periods({ live, match }: { live: Live; match: Match }) {
  return (
    <div className="arena-periods">
      {periodScores(match, live.goals).map((r) => (
        <div key={r.name}>
          <span>{r.name}</span>
          <b>{r.score.join(" : ")}</b>
        </div>
      ))}
    </div>
  );
}

export function MatchReport({
  live,
  match,
  teams,
  stats,
  showStats,
  check,
}: {
  live: Live;
  match: Match;
  teams: Team[];
  stats: boolean;
  showStats: (open: boolean) => void;
  check: () => void;
}) {
  const [index, setIndex] = useState(0);
  const [notice, setNotice] = useState("");
  const people = new Map(live.people.map((p) => [p.id, p]));
  const team = teams[index];
  const rows = playerStats(match, team.id, live.goals);
  const winner =
    match.score[0] === match.score[1] ? null : teams[match.score[0] > match.score[1] ? 0 : 1];
  async function share() {
    const text = teams[0].name + " " + match.score.join(" : ") + " " + teams[1].name;
    try {
      if (navigator.share) await navigator.share({ text });
      else setNotice((await copyToClipboard(text)) ? "Счёт скопирован" : "Не удалось скопировать счёт");
    } catch (error) {
      if (error.name !== "AbortError") setNotice("Не удалось поделиться счётом");
    }
  }
  if (stats)
    return (
      <>
        <h2>Статистика игроков</h2>
        <div className="arena-pair">
          {teams.map((t, i) => (
            <button key={t.id} aria-pressed={i === index} onClick={() => setIndex(i)}>
              <Jersey team={t} />
              {t.name}
            </button>
          ))}
        </div>
        <table className="arena-stats">
          <thead>
            <tr>
              <th>Игрок</th>
              <th>Голы</th>
              <th>Пасы</th>
              {match.minutes_ms && <th>Время</th>}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => {
              const p = people.get(r.id);
              return (
                <tr key={r.id}>
                  <th scope="row">
                    <span>
                      <PlayerAvatar name={p?.display_name} avatarUrl={p?.avatar_url} size={30} />
                      {p?.display_name ?? "Бывший участник"}
                    </span>
                  </th>
                  <td>{r.goals}</td>
                  <td>{r.assists}</td>
                  {match.minutes_ms && (
                    <td>{r.time == null ? "—" : clockText(Math.floor(r.time / 1000) * 1000)}</td>
                  )}
                </tr>
              );
            })}
          </tbody>
        </table>
        <small>Пасы — голевые передачи</small>
        {live.goals.some(
          (g) => g.match_id === match.id && !g.void && g.team_id === team.id && !g.scorer_id,
        ) && (
          <button onClick={check}>
            <Pencil />
            Есть голы без автора
          </button>
        )}
        <button className="main-action" onClick={() => showStats(false)}>
          К итогам
        </button>
      </>
    );
  return (
    <>
      <b className="arena-success">
        <CircleCheck />
        Итог подтверждён
      </b>
      <h2>{winner ? "Победа · " + winner.name : "Ничья"}</h2>
      <MatchScore match={match} teams={teams} />
      <div className="arena-scorers">
        {teams.map((t) => {
          const names = live.goals
            .filter((g) => g.match_id === match.id && g.team_id === t.id && !g.void)
            .map((g) =>
              g.scorer_id
                ? (people.get(g.scorer_id)?.display_name ?? "Бывший участник")
                : "Автор не указан",
            );
          return (
            <div key={t.id}>
              <Jersey team={t} />
              {names.join(", ") || "Без голов"}
            </div>
          );
        })}
      </div>
      <button className="main-action" onClick={() => showStats(true)}>
        <ChartColumn />
        Статистика игроков
      </button>
      <button onClick={share}>
        <Share2 />
        Поделиться
      </button>
      {notice && <small role="status">{notice}</small>}
    </>
  );
}
