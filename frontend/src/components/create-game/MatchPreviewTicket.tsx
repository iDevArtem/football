// frontend/src/components/create-game/MatchPreviewTicket.tsx
import { Clock, MapPin, UserRound, Users } from "lucide-react";
import {
  calculateMatchCost,
  formatPreviewDate,
  pluralizeRu,
} from "../../utils/createGame";

export interface MatchPreviewTicketProps {
  title: string;
  date: string;
  time: string;
  venue: string;
  city: string;
  clubName: string | null;
  playersPerTeam: string;
  teamsCount: string;
  maxPlayers: string;
  durationMinutes: string;
  hourlyRate: string;
}

function parseSafeInt(raw: string, fallback: number, min: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.trunc(n));
}

export function MatchPreviewTicket({
  title,
  date,
  time,
  venue,
  city,
  clubName,
  playersPerTeam,
  teamsCount,
  maxPlayers,
  durationMinutes,
  hourlyRate,
}: MatchPreviewTicketProps) {
  const displayTitle = title.trim() || "Футбол";
  const parsedPlayers = parseSafeInt(playersPerTeam, 5, 2);
  const parsedTeams = parseSafeInt(teamsCount, 2, 2);
  const parsedMax = parseSafeInt(maxPlayers, parsedPlayers * parsedTeams, 2);
  const parsedDuration = parseSafeInt(durationMinutes, 0, 0);

  const { totalRent, perPlayer } = calculateMatchCost(
    hourlyRate,
    durationMinutes,
    maxPlayers
  );

  const locationParts = [venue.trim(), clubName ? null : city.trim()].filter(
    Boolean
  );
  const locationText =
    locationParts.length > 0
      ? locationParts.join(" · ")
      : clubName || "Площадка не указана";

  return (
    <aside className="cg-ticket" aria-label="Превью матча">
      <div className="cg-ticket-hero">
        <div className="cg-ticket-badge">
          <span>ПРЕВЬЮ МАТЧА</span>
        </div>

        <div className="cg-ticket-ball-wrap" aria-hidden="true">
          <div className="cg-ticket-ball-ring" />
          <img
            src="/assets/gold/ball.webp"
            alt=""
            className="cg-ticket-ball"
            draggable={false}
          />
          <span className="cg-ticket-ball-format">
            {parsedPlayers}×{parsedPlayers}
          </span>
        </div>
      </div>

      <div className="cg-ticket-body">
        <div className="cg-ticket-title">
          <span>{displayTitle}</span>{" "}
          <em>
            {parsedPlayers}×{parsedPlayers}
          </em>
        </div>

        <div className="cg-ticket-schedule">
          <strong className="cg-ticket-time">{time || "19:00"}</strong>
          <div className="cg-ticket-where">
            <span className="cg-ticket-date">{formatPreviewDate(date)}</span>
            <span className="cg-ticket-place">
              <MapPin size={12} strokeWidth={2.2} aria-hidden="true" />
              <span>{locationText}</span>
            </span>
          </div>
        </div>

        <div className="cg-ticket-telemetry">
          <span>
            <Users size={13} strokeWidth={2} aria-hidden="true" />
            {parsedTeams}{" "}
            {pluralizeRu(parsedTeams, "команда", "команды", "команд")}
          </span>
          <i aria-hidden="true" />
          <span>
            <UserRound size={13} strokeWidth={2} aria-hidden="true" />
            {parsedMax}{" "}
            {pluralizeRu(parsedMax, "игрок", "игрока", "игроков")}
          </span>
          <i aria-hidden="true" />
          <span>
            <Clock size={13} strokeWidth={2} aria-hidden="true" />
            {parsedDuration} мин
          </span>
        </div>
      </div>

      <div className="cg-ticket-cut" aria-hidden="true">
        <span className="cg-notch cg-notch-l" />
        <span className="cg-dashed" />
        <span className="cg-notch cg-notch-r" />
      </div>

      <div className="cg-ticket-costs">
        <div className="cg-cost-row">
          <span className="cg-cost-label">Аренда поля</span>
          <strong className="cg-cost-val">{totalRent} ₴</strong>
        </div>
        <div className="cg-cost-row">
          <span className="cg-cost-label">При полном составе</span>
          <strong className="cg-cost-val cg-cost-gold">
            {perPlayer} ₴ <em>/ чел.</em>
          </strong>
        </div>
      </div>
    </aside>
  );
}

export interface MobileCostTicketProps {
  hourlyRate: string;
  durationMinutes: string;
  maxPlayers: string;
}

export function MobileCostTicket({
  hourlyRate,
  durationMinutes,
  maxPlayers,
}: MobileCostTicketProps) {
  const { totalRent, perPlayer } = calculateMatchCost(
    hourlyRate,
    durationMinutes,
    maxPlayers
  );

  return (
    <div className="cg-mobile-ticket" aria-label="Расчёт стоимости">
      <span className="cg-m-notch cg-m-notch-l" aria-hidden="true" />
      <div className="cg-m-col">
        <span className="cg-m-label">Аренда поля</span>
        <strong className="cg-m-val">{totalRent} ₴</strong>
      </div>
      <span className="cg-m-divider" aria-hidden="true" />
      <div className="cg-m-col">
        <span className="cg-m-label">При полном составе</span>
        <strong className="cg-m-val cg-m-gold">
          {perPlayer} ₴ <em>/ чел.</em>
        </strong>
      </div>
      <span className="cg-m-notch cg-m-notch-r" aria-hidden="true" />
    </div>
  );
}
