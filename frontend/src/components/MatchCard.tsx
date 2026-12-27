import { Disclosure } from "./ui/Presence";
import { LoadingState } from "./ui/Feedback";
// frontend/src/components/MatchCard.tsx
import { gameLabel } from "./game/lobby";
import type { CSSProperties } from "react";
import { LockKeyhole, MapPin } from "lucide-react";
import type { GameSummary } from "../types/domain";
import { parseUtcDate } from "../utils/dates";
import { MemberRow } from "./MemberRow";
import { Badge, GameStateBadge } from "./ui/Badges";
import { ClubCrest } from "./ui/ClubCrest";
import { MatchProgress } from "./ui/MatchMeter";

export function getPitchAsset(gameId: string): string {
  if (!gameId) return new URL("../../assets/pitch0.webp", import.meta.url).href;
  let hash = 2166136261;
  for (let i = 0; i < gameId.length; i += 1) {
    hash ^= gameId.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  const index = (hash >>> 0) % 3;
  return new URL(`../../assets/pitch${index}.webp`, import.meta.url).href;
}

export function getLocalDayDiff(
  target: Date,
  now: Date = new Date()
): number {
  const todayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const targetStart = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate()
  );
  return Math.round(
    (targetStart.getTime() - todayStart.getTime()) / 86_400_000
  );
}

function formatShortDate(date: Date): string {
  const raw = date
    .toLocaleDateString("ru-RU", {
      weekday: "short",
      day: "numeric",
      month: "short",
    })
    .replace(/\.$/, "");
  return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : "";
}

export function formatMatchWhen(
  startAt: string,
  durationMinutes: number
): { time: string; dayLabel: string; subLabel: string } {
  const dt = parseUtcDate(startAt);
  if (!dt) {
    return {
      time: "--:--",
      dayLabel: "Дата уточняется",
      subLabel: `${durationMinutes} мин`,
    };
  }

  const time = dt.toLocaleTimeString("ru-RU", {
    hour: "2-digit",
    minute: "2-digit",
  });
  const shortDate = formatShortDate(dt);
  const diffDays = getLocalDayDiff(dt);

  if (diffDays === 0) {
    return {
      time,
      dayLabel: "Сегодня",
      subLabel: `${shortDate} · ${durationMinutes} мин`,
    };
  }
  if (diffDays === 1) {
    return {
      time,
      dayLabel: "Завтра",
      subLabel: `${shortDate} · ${durationMinutes} мин`,
    };
  }
  return {
    time,
    dayLabel: shortDate,
    subLabel: `${durationMinutes} мин`,
  };
}

export interface MatchCardProps {
  game: GameSummary;
  currentUserId?: string | null;
  expanded?: boolean;
  onToggleExpand?: () => void;
  onOpen: () => void;
  isPublicView?: boolean;
}

const OPEN_REGISTRATION_STATUSES = new Set([
  "registration_open",
  "friends_allowed",
  "full",
]);

export function MatchCard({
  game,
  currentUserId = null,
  expanded = false,
  onToggleExpand,
  onOpen,
  isPublicView = false,
}: MatchCardProps) {
  const { time, dayLabel, subLabel } = formatMatchWhen(
    game.start_at,
    game.duration_minutes
  );

  const venue =
    game.location?.title?.trim() ||
    game.location?.address?.trim() ||
    game.city?.trim() ||
    "Площадка не указана";

  const activeRoster = (game.participants ?? []).filter(
    (p) => p.status === "confirmed" || p.status === "reserve"
  );

  const isJoined = Boolean(
    currentUserId &&
      activeRoster.some((p) => p.user_id === currentUserId)
  );

  const isRegistrationOpen = OPEN_REGISTRATION_STATUSES.has(game.status);
  const isFull =
    game.status === "full" || game.confirmed_count >= game.max_players;

  const ctaLabel =
    game.status === "payment_collection" && (isJoined || game.can_manage)
      ? "К оплате"
      : !isRegistrationOpen
        ? "Открыть матч"
        : isJoined
          ? "Вы в игре"
          : isFull
            ? "В резерв"
            : "Записаться";

  const isPrimaryCta =
    !isJoined &&
    (game.status === "registration_open" || game.status === "friends_allowed") &&
    !isFull;

  const clubBadgeLabel = gameLabel(game);

  return (
    <article
      className="match"
      style={{ "--pic": `url(${getPitchAsset(game.id)})` } as CSSProperties}
    >
      <button type="button" className="matchPic" onClick={onOpen}>
        <span className="row between">
          <GameStateBadge status={game.status} label={game.status_label} />
          {!game.is_public ? (
            <span title="Приватная игра" aria-label="Приватная игра">
              <LockKeyhole
                size={18}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />
            </span>
          ) : (
            <Badge color="gray">{clubBadgeLabel}</Badge>
          )}
        </span>

        <span className="when">
          <strong>{time}</strong>
          <span>
            {dayLabel}
            <small>{subLabel}</small>
          </span>
        </span>
      </button>

      <div className="matchCopy">
        <button type="button" className="row matchTitle" onClick={onOpen}>
          <span>
            {game.title}
            <small>
              <MapPin
                size={15}
                strokeWidth={1.85}
                className="i"
                aria-hidden="true"
              />{" "}
              {venue}
            </small>
          </span>
          {game.club_id || game.club_name ? (
            <span className="mcrest" title={game.club_name || undefined}>
              <ClubCrest
                clubId={game.club_id}
                name={game.club_name || "Клуб"}
                size={42}
              />
            </span>
          ) : null}
        </button>

        <MatchProgress
          confirmed={game.confirmed_count}
          reserve={game.reserve_count}
          maxPlayers={game.max_players}
          playersPerTeam={game.players_per_team}
          status={game.status}
          formatDescription={game.format_description}
          expanded={expanded}
          onToggle={onToggleExpand}
        />

        <Disclosure open={expanded}>
          <div className="brief">
            {game.participants === undefined ? (
              <LoadingState>Загрузка состава…</LoadingState>
            ) : activeRoster.length === 0 ? (
              <div className="quiet">Пока никого нет</div>
            ) : (
              activeRoster.map((participant, index) => (
                <MemberRow
                  key={participant.id}
                  participant={participant}
                  index={index}
                  game={game}
                  brief
                  canLinkPlayers={isPublicView ? Boolean(currentUserId) : true}
                />
              ))
            )}
          </div>
        </Disclosure>

        <div className="row foot between">
          <b className="fee">
            {game.price > 0 ? (
              <>
                {game.price} ₴ <small>/ чел.</small>
              </>
            ) : (
              <>
                {game.hourly_rate} ₴ <small>/ час</small>
              </>
            )}
          </b>
          <button
            type="button"
            className={isPrimaryCta ? "btn primary" : "btn secondary"}
            onClick={onOpen}
          >
            {ctaLabel}
          </button>
        </div>
      </div>
    </article>
  );
}
