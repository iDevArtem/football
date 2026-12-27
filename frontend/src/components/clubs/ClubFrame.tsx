import { Link } from "react-router-dom";
import { ChevronLeft, UsersRound } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { playersPath } from "../home/navigation";
import { BoardFrame, type BoardProps } from "../home/BoardFrame";
import "../../styles/clubs.css";
import "./arena.css";

export function ClubFrame({ city, location, ...props }: BoardProps) {
  const { user } = useAuth();
  return (
    <BoardFrame
      {...props}
      city={city}
      className="clubs-page"
      location={
        location ?? (
          <Link className="call-location" to={user ? "/cabinet/clubs" : "/clubs"}>
            <ChevronLeft size={18} />
            <span>{user ? "Мои клубы" : "Клубы"}</span>
          </Link>
        )
      }
      shortcut={
        <Link className="games-history" to={playersPath(city)} aria-label="Игроки" title="Игроки">
          <UsersRound size={20} />
        </Link>
      }
    />
  );
}
