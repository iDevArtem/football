import { lazy, Suspense } from "react";
import { Link } from "react-router-dom";
import { Check, LockKeyhole, Share2, Users, X } from "lucide-react";
import { apiRequest } from "../../api/client";
import { useTelegram } from "../../hooks/useTelegram";
import type { FieldLimits, GameSummary } from "../../types/domain";
import { GameHeroBanner } from "../GameHeroBanner";
import { PaymentBox } from "../PaymentBox";
import { RosterList } from "../RosterList";
import { GAME_STATE_MAP } from "../ui/Badges";
import { LoadingState } from "../ui/Feedback";
import { MatchProgress } from "../ui/MatchMeter";
import { countLabel, hasTeams, isFreeGame, type gameRoster, placeLabel, closedRegistration, registrationStatuses } from "./lobby";

const AdminControls = lazy(() =>
  import("../AdminControls").then(({ AdminControls }) => ({ default: AdminControls })),
);

interface GameDetailsProps {
  game: GameSummary;
  userId: string;
  limits?: FieldLimits;
  roster: ReturnType<typeof gameRoster>;
  registrationOpen: boolean;
  loading: boolean;
  isFull: boolean;
  friendCount: string;
  join: () => void;
  leave: () => void;
  friends?: () => void;
  share: () => void;
  publish: () => void;
  openLive: () => void;
  refresh: () => Promise<void>;
}

function Participation({
  game,
  roster,
  registrationOpen,
  loading: actionLoading,
  isFull,
  friendCount,
  join,
  leave,
  friends,
}: GameDetailsProps) {
  const { mine: myParticipant, base, reserve } = roster;
  if (!registrationOpen) {
    if (!game.finish_note && ["finished", "payment_collection", "closed"].includes(game.status)) return null;
    return (
      <div className="panel stack summaryPass">
        {game.status === "cancelled" ? (
          <>
            <h3 className="red">Причина отмены</h3>
            <p>{game.cancel_reason || "Игра отменена организатором."}</p>
          </>
        ) : closedRegistration.includes(game.status) ? (
          <p>Организатор остановил запись. Состав зафиксирован.</p>
        ) : registrationStatuses.includes(game.status) ? (
          <p>Время начала игры наступило. Запись и отмена закрыты.</p>
        ) : game.status === "game_started" ? (
          <>
            <b className="red">Идёт игра</b>
            <p>Запись и отмена участия закрыты.</p>
          </>
        ) : (
          <p>{game.finish_note}</p>
        )}
      </div>
    );
  }

  const dockHeadingText = myParticipant
    ? placeLabel(myParticipant, base, reserve).replace(/^В /, "Вы в ")
    : isFull
      ? "Можно встать в очередь"
      : "Сможете сыграть?";

  return (
    <div className="dock panel stack">
      <div className="row between wrap">
        <b>{dockHeadingText}</b>
        {!game.friends_allowed ? (
          <small className="row tiny">
            <LockKeyhole size={14} aria-hidden="true" />
            <span>Добавление друзей закрыто</span>
          </small>
        ) : null}
      </div>

      <div className="dockbuttons">
        {myParticipant ? (
          <button className="btn secondary" disabled={actionLoading} onClick={leave}>
            <X size={18} aria-hidden="true" /> Отменить запись
          </button>
        ) : (
          <button className="btn primary" disabled={actionLoading} onClick={join}>
            <Check size={18} aria-hidden="true" /> {isFull ? "В резерв" : "Буду"}
          </button>
        )}
        {friends && (
          <button className="btn secondary" disabled={actionLoading} onClick={friends}>
            <Users size={18} aria-hidden="true" /> Друзья ({friendCount})
          </button>
        )}
      </div>
    </div>
  );
}

export function GameDetails(props: GameDetailsProps) {
  const { game, userId, limits, roster, share, publish, openLive, refresh: onRefresh } = props;
  const { mine: myParticipant, friends: myFriends } = roster;
  const { hapticImpact } = useTelegram();
  const statusIndex = GAME_STATE_MAP[game.status]?.index ?? 0;
  const hasPayments =
    game.is_owner ||
    game.co_organizers?.includes(userId) ||
    myParticipant?.payment_status ||
    myFriends.some((p) => p.payment_status);

  async function markPayment(payment_method: "card" | "cash", participant_id?: string) {
    if (participant_id) hapticImpact("light");
    await apiRequest(`/games/${game.id}/payment/status`, {
      method: "POST",
      body: JSON.stringify({ payment_method, participant_id }),
    });
    await onRefresh();
  }

  return (
    <>
      <GameHeroBanner game={game} />
      {(game.can_collect_advance || !!game.advance_minor) && !game.payment_summary && (
        <Link className="btn secondary" to={"/cabinet/finance?game=" + game.id}>
          {game.can_collect_advance ? "Предоплаты игроков" : "Моя предоплата"}
        </Link>
      )}
      {game.payment_summary && (
        <Link
          className="btn secondary"
          to={hasPayments ? "/cabinet/finance?game=" + game.id : "/cabinet/finance"}
        >
          Расчёты и возвраты
        </Link>
      )}
      <div className={`gameCols s${statusIndex}`}>
        <div className="stack mainCol">
          {game.payment_summary ? (
            <PaymentBox
              summary={game.payment_summary}
              personal={game.my_payment}
              gameStatus={game.status}
              pricePerPlayer={game.price}
              totalCost={game.total_cost}
              cardNumber={game.payment_details?.card_number}
              recipient={game.payment_details?.recipient}
              myStatus={myParticipant?.payment_status || "pending"}
              myPaymentMethod={myParticipant?.payment_method}
              confirmedByAdmin={myParticipant?.confirmed_by_admin}
              canPaySelf={Boolean(myParticipant?.payment_status)}
              managerRoster={game.can_manage ? (game.participants ?? []) : undefined}
              onTogglePayment={(method) => markPayment(method)}
              myFriends={myFriends.filter((f) => f.payment_status)}
              onFriendTogglePayment={(id, method) => markPayment(method, id)}
            />
          ) : null}

          <Participation {...props} />
          <RosterList
            game={game}
            canManage={game.can_manage && (game.status !== "finished" || !isFreeGame(game))}
            canLinkPlayers
            onRefresh={onRefresh}
          />
        </div>
        <aside className="stack">
          <div className="panel stack">
            {game.flexible_capacity ? (
              <b>{countLabel(game)}</b>
            ) : (
              <MatchProgress
                confirmed={game.confirmed_count}
                reserve={game.reserve_count}
                maxPlayers={game.max_players}
                playersPerTeam={hasTeams(game) ? game.players_per_team : undefined}
                status={game.status}
                formatDescription={hasTeams(game) ? game.format_description : ""}
              />
            )}
            <button className="btn secondary" onClick={share} aria-haspopup="dialog">
              <Share2 size={18} aria-hidden="true" /> Поделиться
            </button>
          </div>
          {game.can_manage && (
            <Suspense fallback={<LoadingState>Загружаем настройки игры…</LoadingState>}>
              <AdminControls
                key={game.id}
                game={game}
                limits={limits}
                onPublish={publish}
                onLive={openLive}
                onRefresh={onRefresh}
              />
            </Suspense>
          )}
        </aside>
      </div>
    </>
  );
}
