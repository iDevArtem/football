// frontend/src/components/MemberRow.tsx
import { Link } from "react-router-dom";
import {
  Banknote,
  Check,
  CreditCard,
  Ellipsis,
  LockKeyhole,
  UserRound,
  UsersRound,
} from "lucide-react";
import type { GameParticipant, GameSummary } from "../types/domain";
import { Badge, PositionBadge } from "./ui/Badges";
import { PlayerAvatar } from "./ui/PlayerAvatar";

export interface MemberRowProps {
  participant: GameParticipant;
  index: number;
  game: GameSummary;
  brief?: boolean;
  canManage?: boolean;
  canLinkPlayers?: boolean;
  onManageClick?: (participant: GameParticipant) => void;
}

const MANAGEABLE_STATUSES = new Set([
  "registration_open",
  "friends_allowed",
  "full",
  "registration_closed",
  "finished",
  "payment_collection",
]);

function renderPaymentBadge(participant: GameParticipant, game: GameSummary) {
  const status = participant.payment_status;

  if (status === "paid") {
    const amount = participant.payment_amount ?? game.price;
    const amountLabel =
      amount != null && amount > 0 ? `${amount} ₴` : "Оплачено";
    const MethodIcon =
      participant.payment_method === "cash"
        ? Banknote
        : participant.payment_method === "card"
          ? CreditCard
          : Check;

    return (
      <Badge color="green">
        <MethodIcon
          size={15}
          strokeWidth={1.85}
          className="i"
          aria-hidden="true"
        />
        <span>{amountLabel}</span>
      </Badge>
    );
  }

  if (status === "not_played") {
    return <Badge color="gray">Не играл</Badge>;
  }

  if (status === "unpaid" && game.status === "closed") {
    return <Badge color="red">Не оплачен</Badge>;
  }

  return <Badge color="gold">Ожидает</Badge>;
}

export function MemberRow({
  participant,
  index,
  game,
  brief = false,
  canManage = false,
  canLinkPlayers = true,
  onManageClick,
}: MemberRowProps) {
  const masked = Boolean(participant.is_masked);
  const isFriend = participant.type === "friend";
  const isGuest = participant.type === "guest";
  const isTagged = isFriend || isGuest;

  const displayName = participant.display_name || `Игрок ${index + 1}`;

  const inviterName =
    !masked && isFriend && participant.added_by_user_id && game.participants
      ? game.participants.find(
          (p) =>
            p.user_id === participant.added_by_user_id &&
            !p.is_masked &&
            p.display_name
        )?.display_name
      : undefined;

  const avatarEl =
    masked || isTagged ? (
      <span className="sil" aria-hidden="true">
        {masked ? (
          <UserRound size={19} strokeWidth={1.85} className="i" />
        ) : (
          <UsersRound size={19} strokeWidth={1.85} className="i" />
        )}
      </span>
    ) : (
      <PlayerAvatar
        name={displayName}
        avatarUrl={participant.avatar_url}
        size={35}
      />
    );

  const identityContent = (
    <>
      {avatarEl}
      <span>
        {displayName}
        {inviterName ? <small>От {inviterName}</small> : null}
      </span>
    </>
  );

  const isClickablePlayer =
    !masked &&
    !isTagged &&
    canLinkPlayers &&
    Boolean(participant.user_id);

  const showPayment =
    !brief && Boolean(game.payment_summary) && Boolean(participant.payment_status) &&
    (game.status === "payment_collection" || game.status === "closed") &&
    (participant.status === "confirmed" ||
      (participant.status === "reserve" && Boolean(participant.payment_status) &&
        participant.payment_status !== "unpaid"));

  const showFinishedNotPlayed =
    !brief &&
    game.status === "finished" &&
    participant.payment_status === "not_played";

  const showManageButton =
    !brief &&
    canManage &&
    Boolean(onManageClick) &&
    MANAGEABLE_STATUSES.has(game.status);

  return (
    <div className={brief ? "member short" : "member"}>
      <span className="num">{String(index + 1).padStart(2, "0")}</span>

      {isClickablePlayer ? (
        <Link
          to={`/cabinet/players/${participant.user_id}`}
          className="memberId"
        >
          {identityContent}
        </Link>
      ) : (
        <span
          className="memberId"
          title={
            masked
              ? "Вступите в общий клуб, чтобы открыть профиль"
              : undefined
          }
        >
          {identityContent}
        </span>
      )}

      {masked ? (
        <LockKeyhole
          size={15}
          strokeWidth={1.85}
          className="i"
          aria-hidden="true"
        />
      ) : isFriend ? (
        <Badge color="purple">Друг</Badge>
      ) : isGuest ? (
        <Badge color="gray">Гость</Badge>
      ) : (
        <PositionBadge code={participant.primary_position} />
      )}

      {showPayment ? (
        renderPaymentBadge(participant, game)
      ) : showFinishedNotPlayed ? (
        <Badge color="gray">Не играл</Badge>
      ) : null}

      {showManageButton ? (
        <button
          type="button"
          className="ib"
          aria-label="Управление участником"
          title="Управление участником"
          onClick={() => onManageClick?.(participant)}
        >
          <Ellipsis
            size={20}
            strokeWidth={1.85}
            className="i"
            aria-hidden="true"
          />
        </button>
      ) : null}
    </div>
  );
}
