import { Link } from "react-router-dom";
import { EmailVerifyTrigger } from "../EmailVerifyTrigger";
import { ChevronRight, Pencil, MapPin } from "lucide-react";
import { TacticalPitchSvg } from "../TacticalPitchSvg";
import { FOOT_LABELS, POSITION_LABELS, CLUB_ROLE_LABELS } from "../ui/Badges";
import { ClubCrest } from "../ui/ClubCrest";
import { levels, type Football } from "../../types/football";
import type {
  User,
  PublicPlayerProfile,
  ClubSummary,
  SharedClubInfo,
  PlayerProfile,
} from "../../types/domain";
import { VoteLinks } from "./FootballProfile";

export function Positions({ player, limited = false }: { player?: PlayerProfile; limited?: boolean }) {
  const main = player?.primary_position;
  const other = limited ? [] : (player?.secondary_positions || []).filter((x) => x !== main);
  return (
    <div className="pf-positions">
      <TacticalPitchSvg stadium primaryPosition={main} secondaryPositions={other} />
      <dl>
        <div data-mark={main || undefined}>
          <dt>Позиция</dt>
          <dd>{POSITION_LABELS[main] || "Не указана"}</dd>
        </div>
        {!limited && (
          <>
            <div data-mark={other.length || undefined}>
              <dt>Другие позиции</dt>
              <dd>{other.map((x) => POSITION_LABELS[x]).join(", ") || "—"}</dd>
            </div>
            <div>
              <dt>Рабочая нога</dt>
              <dd>{FOOT_LABELS[player?.preferred_foot] || "Не указана"}</dd>
            </div>
          </>
        )}
      </dl>
    </div>
  );
}
export function PlayerOverview({
  person,
  data,
  clubs,
  own,
}: {
  person: User | PublicPlayerProfile;
  data?: Football;
  clubs: (ClubSummary | SharedClubInfo)[];
  own: boolean;
}) {
  const info = own ? data?.settings : data?.profile;
  const coach = own && "show_coach" in person && person.show_coach === false ? null : person.coach_profile;
  return (
    <>
      {own && data?.history && <VoteLinks history={data.history} first />}
      <div className="pf-heading">
        <h2>На поле</h2>
        {own && <EmailVerifyTrigger />}
        {own && (
          <Link to="/cabinet/profile/edit#position" aria-label="Изменить позиции" className="pf-icon">
            <Pencil size={16} />
          </Link>
        )}
      </div>
      <Positions player={person.player_profile} />
      {info && (info.formats.length > 0 || info.level) && (
        <div className="pf-pills">
          {info.level && <strong>{levels[info.level]}</strong>}
          {info.formats.map((n) => (
            <span key={n}>
              {n}×{n}
            </span>
          ))}
        </div>
      )}
      {person.bio?.trim() && <p className="pf-bio">{person.bio}</p>}
      <div className="pf-heading">
        <h2>{own ? "Мои клубы" : "Общие клубы"}</h2>
        {own && (
          <Link className="pf-inline" to="/cabinet/clubs">
            Все клубы <ChevronRight size={16} />
          </Link>
        )}
      </div>
      {!clubs.length && (
        <p>
          {own ? (
            <Link to="/clubs" className="games-secondary">
              <MapPin size={16} /> Найти клуб
            </Link>
          ) : (
            "Нет общих активных клубов."
          )}
        </p>
      )}
      <div className="pf-links">
        {clubs.map((c) => {
          const roles = ("my_roles" in c && c.my_roles?.length ? c.my_roles : c.roles) ?? [];
          return (
            <Link key={c.id} to={"/cabinet/clubs/" + c.id}>
              <ClubCrest clubId={c.id} size={41} name={c.name} logoUrl={c.logo_url} />
              <span>
                {c.name}
                <small>
                  {[c.city, ...roles.map((r) => CLUB_ROLE_LABELS[r])].filter(Boolean).join(" · ")}
                </small>
              </span>
              <ChevronRight size={18} />
            </Link>
          );
        })}
      </div>
      {(coach?.bio || coach?.experience_years != null || coach?.specialization) && (
        <details className="pf-coach">
          <summary>О тренере</summary>
          {coach.specialization && <p>{coach.specialization}</p>}
          {coach.experience_years != null && <p>Стаж в годах · {coach.experience_years}</p>}
          {coach.bio && <p>{coach.bio}</p>}
        </details>
      )}
    </>
  );
}
