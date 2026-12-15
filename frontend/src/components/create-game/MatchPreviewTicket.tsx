// frontend/src/components/create-game/MatchPreviewTicket.tsx
import type { GameSummary } from "../../types/domain";
import { calculateMatchCost } from "../../utils/createGame";
import { MatchEventCard } from "../home/MatchEventCard";

export interface MatchPreviewTicketProps {
  title: string;
  date: string;
  time: string;
  venue: string;
  city: string;
  clubId?: string | null;
  clubName: string | null;
  playersPerTeam: string;
  teamsCount: string;
  maxPlayers: string;
  durationMinutes: string;
  hourlyRate: string;
  isPublic?: boolean;
}

function parseSafeInt(raw: string, fallback: number, min: number): number {
  const n = Number(raw);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.trunc(n));
}

function buildPreviewStartAt(date: string, time: string): string {
  if (!date || !time) return "";
  const dt = new Date(`${date}T${time}:00`);
  return Number.isNaN(dt.getTime()) ? "" : dt.toISOString();
}

const noop = () => {};

export function MatchPreviewTicket({
  title,
  date,
  time,
  venue,
  city,
  clubId = null,
  clubName,
  playersPerTeam,
  teamsCount,
  maxPlayers,
  durationMinutes,
  hourlyRate,
  isPublic = false,
}: MatchPreviewTicketProps) {
  const displayTitle = title.trim() || "Футбол";
  const parsedPlayers = parseSafeInt(playersPerTeam, 5, 2);
  const parsedTeams = parseSafeInt(teamsCount, 2, 2);
  const parsedMax = parseSafeInt(maxPlayers, parsedPlayers * parsedTeams, 2);
  const parsedDuration = parseSafeInt(durationMinutes, 90, 0);
  const parsedRate = parseSafeInt(hourlyRate, 0, 0);

  const { totalRent, perPlayer } = calculateMatchCost(
    hourlyRate,
    durationMinutes,
    maxPlayers
  );

  const trimmedVenue = venue.trim();
  const previewGame: GameSummary = {
    id: "preview-match",
    club_id: clubId || null,
    club_name: clubName || null,
    city: clubId ? null : city.trim() || null,
    title: displayTitle,
    start_at: buildPreviewStartAt(date, time),
    status: "registration_open",
    status_label: "Идёт набор",
    max_players: parsedMax,
    teams_count: parsedTeams,
    players_per_team: parsedPlayers,
    confirmed_count: 0,
    reserve_count: 0,
    format_description: `${parsedTeams} команды · ${parsedPlayers}×${parsedPlayers}`,
    friends_allowed: false,
    duration_minutes: parsedDuration,
    hourly_rate: parsedRate,
    price: 0,
    location: trimmedVenue ? { title: trimmedVenue, address: "" } : null,
    co_organizers: [],
    is_public: isPublic,
    can_manage: true,
    is_owner: true,
    linked_chats: [],
    participants: [],
  };

  return (
    <aside className="cg-preview-panel" aria-label="Превью матча">
      <div className="cg-divider cg-preview-head" aria-hidden="true">
        <span className="cg-divider-slashes">//</span>
        <span className="cg-divider-label">ПРЕВЬЮ МАТЧА</span>
        <span className="cg-divider-line" />
      </div>

      <div className="cg-preview-card-wrap">
        <MatchEventCard
          game={previewGame}
          currentUserId={null}
          expanded={false}
          onToggleExpand={noop}
          onOpen={noop}
        />
      </div>

      <div className="cg-preview-costs">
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
