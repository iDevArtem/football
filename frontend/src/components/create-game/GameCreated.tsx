import { ArrowRight, ChevronLeft, CircleCheck, Clock3, Link2, MapPin, Send, Users } from "lucide-react";
import { Link } from "react-router-dom";
import type { GameSummary } from "../../types/domain";
import { endTime } from "../game/lobby";
import { formatMatchWhen } from "../../utils/dates";
import { pluralizeRu, getLocationLabel } from "../../utils/createGame";
import { ArenaDialog } from "../live/ArenaDialog";
import { CreationArt } from "./CreationArt";
import "../live/live.css";
import "../live/arena.css";
import "../live/preparation.css";
import "../../styles/create-game.css";

export function GameCreated({
  game,
  copy,
  invite,
  enter,
  venueId,
}: {
  game: GameSummary;
  copy: () => void;
  invite: () => void;
  enter: () => void;
  venueId?: string;
}) {
  const when = formatMatchWhen(game.start_at, game.duration_minutes);
  const size = game.players_per_team;
  return (
    <ArenaDialog label="Игра создана" back={enter}>
      <div className="arena-stage prep-stage cg-stage" data-step="created">
        <CreationArt step="created" />
        <nav aria-label="Переход к игре">
          <button onClick={enter} aria-label="К игре">
            <ChevronLeft />
          </button>
        </nav>
        <section className="arena-card prep-card cg-card">
          <header>
            <span className="prep-check">
              <CircleCheck />
              Игра создана
            </span>
            <h2>{game.title}</h2>
          </header>
          <div className="cg-review">
            <div>
              <MapPin />
              {getLocationLabel(game.location) || game.city || "Поле уточняется"}
            </div>
            <div>
              <Clock3 />
              {when.dayLabel}, {when.time}
              {endTime(game)}
            </div>
            <div>
              <Users />
              {game.teams_count > 2 ? game.teams_count + " × " + size : size + "×" + size} ·{" "}
              {game.max_players} {pluralizeRu(game.max_players, "место", "места", "мест")}
            </div>
          </div>
          {venueId && (
            <Link className="cg-booking" to={"/venues/" + venueId + "?tab=bookings"}>
              Связать с бронью <ArrowRight />
            </Link>
          )}
          <button onClick={copy}>
            <Link2 />
            Скопировать ссылку
          </button>
          <button className="main-action" onClick={invite}>
            <Send />
            Пригласить игроков
          </button>
          <button className="arena-quiet" onClick={enter}>
            На поле игры <ArrowRight />
          </button>
        </section>
      </div>
    </ArenaDialog>
  );
}
