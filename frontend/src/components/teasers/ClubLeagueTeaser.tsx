import type { CSSProperties } from "react";
import { Link } from "react-router-dom";
import { LayoutGrid } from "lucide-react";
import type { ClubDetail } from "../../types/domain";
import { Badge } from "../ui/Badges";
import { ClubCrest } from "../ui/ClubCrest";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import {
  DEMO_LEAGUE_EVENTS,
  DEMO_LEAGUE_STANDINGS,
  DEMO_PLAYERS,
} from "./demoData";

export interface ClubLeagueTeaserProps {
  club?: ClubDetail | null;
}

export function ClubLeagueTeaser({ club = null }: ClubLeagueTeaserProps) {
  const heroStyle = {
    "--pic": `url(${new URL("../../../assets/pitch1.webp", import.meta.url).href})`,
  } as CSSProperties;

  return (
    <div className="cl-stack">
      <div className="row between wrap">
        <h2>Таблица клуба</h2>
        <Badge color="blue">Демо</Badge>
      </div>

      <p className="muted">
        Демонстрация будущего этапа. Турнирная таблица и хронология событий
        показаны на тестовых данных.
      </p>

      <div className="gamehero" style={heroStyle}>
        <span className="kicker">Последний матч · 13 декабря</span>
        <div className="row wrap">
          <ClubCrest
            clubId={club?.id ?? "demo-team-0"}
            name={club?.name || "Команда А"}
            logoUrl={club?.logo_url}
            size={56}
          />
          <h2>Команда А</h2>
          <b className="time">3 : 2</b>
          <h2>Команда Б</h2>
          <ClubCrest clubId="demo-team-1" name="Команда Б" size={56} />
        </div>
        <div>
          <Link to="/cabinet/games/pitch" className="btn secondary">
            <LayoutGrid
              size={18}
              strokeWidth={1.85}
              className="i"
              aria-hidden="true"
            />
            <span>Расстановка</span>
          </Link>
        </div>
      </div>

      <div className="panel stack">
        <h2>Декабрь</h2>
        <div className="tableScroll">
          <table>
            <thead>
              <tr>
                <th>Команда</th>
                <th>И</th>
                <th>В</th>
                <th>Н</th>
                <th>П</th>
                <th>Мячи</th>
                <th>Очки</th>
              </tr>
            </thead>
            <tbody>
              {DEMO_LEAGUE_STANDINGS.map((row, idx) => (
                <tr key={row.team}>
                  <td>
                    <ClubCrest
                      clubId={`demo-team-${idx}`}
                      name={`Команда ${row.team}`}
                      size={32}
                    />{" "}
                    {row.team}
                  </td>
                  <td>{row.played}</td>
                  <td>{row.won}</td>
                  <td>{row.drawn}</td>
                  <td>{row.lost}</td>
                  <td>{row.goals}</td>
                  <td>{row.points}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      <div className="panel stack">
        <h2>Голы и передачи</h2>
        {DEMO_LEAGUE_EVENTS.map((ev) => {
          const scorer = DEMO_PLAYERS[ev.scorerIndex] ?? DEMO_PLAYERS[0];
          const assist = DEMO_PLAYERS[ev.assistIndex] ?? DEMO_PLAYERS[0];
          return (
            <div key={`${ev.minute}-${ev.scorerIndex}`} className="row eventLine">
              <b className="lime">{ev.minute}′</b>
              <PlayerAvatar
                name={scorer.name}
                avatarUrl={scorer.avatarUrl}
                size={40}
              />
              <span>
                {scorer.name}
                <small>Пас · {assist.name}</small>
              </span>
              <b className="right">{ev.score}</b>
            </div>
          );
        })}
      </div>
    </div>
  );
}
