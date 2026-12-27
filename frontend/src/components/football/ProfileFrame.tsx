import type { ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowLeft, Goal, CalendarDays, MapPin, Shield } from "lucide-react";
import { playersPath } from "../home/navigation";
import { BoardFrame } from "../home/BoardFrame";
import { useAuth } from "../../hooks/useAuth";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { POSITION_LABELS } from "../ui/Badges";
import type { PositionCode } from "../../types/domain";
import "./football.css";
import "../../styles/boardForms.css";
import "./profile.css";

export function ProfileFrame({
  children,
  shortcut,
  back,
  other = false,
}: {
  children: ReactNode;
  shortcut?: ReactNode;
  back?: string;
  other?: boolean;
}) {
  const { user } = useAuth();
  const navigate = useNavigate();
  return (
    <BoardFrame
      className="pf-page"
      city={user.city}
      location={
        other ? (
          <button
            className="call-location"
            onClick={() => window.history.state?.idx > 0 ? navigate(-1) : navigate(playersPath(user.city), { replace: true })}
          >
            <ArrowLeft size={18} />
            Назад
          </button>
        ) : back ? (
          <Link className="call-location" to={back}>
            <ArrowLeft size={18} />
            <span>К профилю</span>
          </Link>
        ) : (
          <Link className="call-location" to="/my-field">
            <Goal size={19} />
            <span>Моё поле</span>
          </Link>
        )
      }
      shortcut={
        shortcut ?? (
          <Link className="games-history" aria-label="Мои игры" title="Мои игры" to="/cabinet/games">
            <CalendarDays size={20} />
          </Link>
        )
      }
      action={{ label: "Создать игру", onClick: () => navigate("/games/new") }}
    >
      {children}
    </BoardFrame>
  );
}
export function Identity({
  name,
  avatar,
  city,
  position,
  club,
  actions,
  children,
}: {
  name: string;
  avatar?: string;
  city?: string;
  position?: PositionCode;
  club?: string;
  actions?: ReactNode;
  children?: ReactNode;
}) {
  return (
    <header className="pf-identity">
      <div className="pf-user">
        <PlayerAvatar name={name} avatarUrl={avatar} size={82} />
        <div>
          <h1 title={name} data-long={name.length > 17 || undefined}>
            {name}
          </h1>
          <p>
            {position && <strong>{POSITION_LABELS[position]}</strong>}{" "}
            {city && (
              <span title={city}>
                <MapPin size={14} />
                <span className="pf-city">{city}</span>
              </span>
            )}
          </p>
          {club && (
            <p className="pf-club">
              <Shield size={15} />
              {club}
            </p>
          )}
        </div>
        {actions}
      </div>
      {children}
    </header>
  );
}
