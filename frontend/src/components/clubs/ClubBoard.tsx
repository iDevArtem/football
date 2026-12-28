import { Presence } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarDays, ChevronRight, Dumbbell, Plus, Settings, Wallet } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useCompactBoard } from "../../hooks/useCompactBoard";
import { useGameData } from "../../hooks/useGameData";
import type { ClubDetail, GameSummary } from "../../types/domain";
import type { Dashboard } from "../../types/training";
import { formatHomeMatchWhen, sortGamesByStartAt } from "../home/homeUtils";
import { MatchEventCard } from "../home/MatchEventCard";
import { MatchPreview, MatchRoster } from "../home/MatchPreview";
import { ModalSheet } from "../ui/ModalSheet";
import { ClubCrest } from "../ui/ClubCrest";
import { when } from "../venues/shared";
import { ClubFrame } from "./ClubFrame";
import { ClubPreview } from "./ClubPreview";
import { clubLessons, sections, type WorkspaceTab } from "./clubs";

export function ClubBoard({
  club,
  requests,
  manage,
  tab,
  change,
  children,
}: {
  club: ClubDetail;
  requests: number;
  manage: boolean;
  tab: WorkspaceTab;
  change: (next: WorkspaceTab) => void;
  children: ReactNode;
}) {
  const compact = useCompactBoard();
  const [info, setInfo] = useState(false);
  const navigate = useNavigate();
  const create =
    manage && club.my_status === "active"
      ? {
          label: "Создать игру",
          onClick: () => navigate("/games/new?club_id=" + encodeURIComponent(club.id)),
        }
      : undefined;
  const card = <ClubPreview club={club} workspace />;
  return (
    <ClubFrame city={club.city} action={create}>
      <Presence>{!compact && card}</Presence>
      <section className="games-board club-board">
        <header className="games-heading">
          {compact ? (
            <h1>
              <button
                className="club-title"
                onClick={() => setInfo(true)}
                aria-label={"О клубе «" + club.name + "»"}
                aria-haspopup="dialog"
              >
                <ClubCrest clubId={club.id} logoUrl={club.logo_url} name={club.name} size={40} />
                <span>{club.name}</span>
                <ChevronRight size={17} />
              </button>
            </h1>
          ) : (
            <h1>
              {tab === "manage" ? "Управление" : tab === "economy" ? "Касса" : sections[tab] + " клуба"}
            </h1>
          )}
          <button
            className="games-adjust"
            aria-label="Касса"
            title="Касса"
            data-active={tab === "economy"}
            aria-pressed={tab === "economy"}
            onClick={() => change("economy")}
          >
            <Wallet size={20} />
          </button>
          {manage && (
            <button
              className="games-adjust"
              aria-label={requests ? "Управление · Заявки " + requests : "Управление"}
              title="Управление"
              aria-pressed={tab === "manage"}
              data-active={tab === "manage"}
              onClick={() => change("manage")}
            >
              <Settings size={20} />
              {requests > 0 && <i>{requests}</i>}
            </button>
          )}
        </header>
        <nav className="games-tabs" aria-label="Разделы клуба">
          {(Object.keys(sections) as (keyof typeof sections)[]).map((k) => (
            <button key={k} aria-pressed={tab === k} onClick={() => change(k)}>
              {sections[k]}
            </button>
          ))}
        </nav>
        <div className="games-list club-content" key={tab} tabIndex={0} aria-label="Содержимое раздела">
          {tab === "games" && <ClubGames club={club.id} create={create?.onClick} />}
          {tab === "training" && <ClubTraining club={club.id} />}
          {children}
        </div>
      </section>
      <Presence>{compact && info && (
        <ModalSheet
          open
          className="games-sheet games-picked"
          ariaLabel="О клубе"
          onClose={() => setInfo(false)}
        >
          {card}
        </ModalSheet>
      )}</Presence>
    </ClubFrame>
  );
}

function ClubGames({ club, create }: { club: string; create?: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const feed = useGameData<GameSummary[]>("/games/my?club_id=" + encodeURIComponent(club));
  const [selection, pick] = useState<string>();
  const [roster, showRoster] = useState(false);
  const now = Date.now();
  const games = sortGamesByStartAt(feed.data ?? [], now);
  const selected = games.find((g) => g.id === selection);
  const labels = games.map((g) => formatHomeMatchWhen(g.start_at, g.duration_minutes, new Date(now)));
  if (feed.error)
    return (
      <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
    );
  if (feed.loading) return <LoadingState>Загружаем игры…</LoadingState>;
  return (
    <>
      {!games.length && (
        <div className="games-empty">
          <CalendarDays />
          <b>Пока нет игр</b>
          <p>Здесь появятся матчи клуба, когда организатор объявит сбор.</p>
        </div>
      )}
      {feed.stale && <ErrorState retry={feed.refresh}>{feed.stale}</ErrorState>}
      {games.map((game, i) => (
        <div key={game.id}>
          {labels[i - 1]?.dayLabel !== labels[i].dayLabel && <h2>{labels[i].dayLabel}</h2>}
          <MatchEventCard
            game={game}
            uid={user?.id}
            selected={game.id === selection}
            now={now}
            when={labels[i]}
            onSelect={() => {
              showRoster(false);
              pick(game.id);
            }}
          />
        </div>
      ))}
      {create && (
        <button className="games-secondary club-add" onClick={create}>
          <Plus size={18} />
          Создать игру
        </button>
      )}
      <Presence>{selected && (
        <ModalSheet
          open
          className="games-sheet games-picked"
          ariaLabel="Игра клуба"
          title={roster ? "Состав" : undefined}
          onClose={() => (roster ? showRoster(false) : pick(undefined))}
          key={roster ? "roster" : "game"}
        >
          {roster ? (
            <MatchRoster game={selected} uid={user?.id} />
          ) : (
            <MatchPreview
              game={selected}
              uid={user?.id}
              now={now}
              refresh={feed.refresh}
              stale={feed.stale}
              roster={() => showRoster(true)}
              open={() => navigate("/cabinet/games/" + selected.id)}
            />
          )}
        </ModalSheet>
      )}</Presence>
    </>
  );
}

function ClubTraining({ club }: { club: string }) {
  const feed = useGameData<Dashboard>("/training", 30000);
  if (feed.error)
    return (
      <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
    );
  if (!feed.data) return <LoadingState>Загружаем занятия…</LoadingState>;
  const lessons = clubLessons(feed.data.lessons, club, Date.now());
  const path = "/training?club=" + encodeURIComponent(club);
  return (
    <>
      {!lessons.length && (
        <div className="games-empty">
          <Dumbbell />
          <b>Пока нет тренировок</b>
        </div>
      )}
      {lessons.map((x) => (
        <Link className="games-row club-lesson" key={x.id} to={path + "&lesson=" + encodeURIComponent(x.id)}>
          <Dumbbell size={23} />
          <span className="games-name">
            <small>{when(x.start, x.zone)}</small>
            <b>{x.title}</b>
            <small>{[x.host, x.place].filter(Boolean).join(" · ")}</small>
          </span>
          <span className="games-count">
            <strong>
              {x.state === "running"
                ? "Идёт"
                : x.my?.state === "main"
                  ? "Вы в составе"
                  : x.my?.state === "reserve"
                    ? "В резерве"
                    : x.duration + " мин"}
            </strong>
            <small>
              {x.count} из {x.capacity}
            </small>
          </span>
          <ChevronRight size={17} />
        </Link>
      ))}
      {feed.data.clubs.some((c) => c.id === club) && (
        <Link to={path + "&tab=new"} className="games-secondary club-add">
          <Plus size={18} />
          Создать тренировку
        </Link>
      )}
    </>
  );
}
