import { Presence } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { CalendarDays, ChevronRight, Plus, Settings, Wallet } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useCompactBoard } from "../../hooks/useCompactBoard";
import { useGameData } from "../../hooks/useGameData";
import type { ClubDetail, GameSummary } from "../../types/domain";
import type { ScheduledLesson } from "../../types/training";
import { formatHomeMatchWhen, sortGamesByStartAt } from "../home/homeUtils";
import { LessonRow, MatchEventCard } from "../home/MatchEventCard";
import { MatchPreview, MatchRoster } from "../home/MatchPreview";
import { ModalSheet } from "../ui/ModalSheet";
import { ClubCrest } from "../ui/ClubCrest";
import { isTraining } from "../../utils/createGame";
import { withLessons } from "../home/schedule";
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
  const training = tab === "training";
  const create =
    manage && club.my_status === "active"
      ? {
          label: training ? "Создать тренировку" : "Создать игру",
          onClick: () => navigate("/games/new?club_id=" + encodeURIComponent(club.id) + (training ? "&kind=training" : "")),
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
          {(Object.keys(sections) as (keyof typeof sections)[]).filter(k => k !== "training").map((k) => (
            <button key={k} aria-pressed={tab === k} onClick={() => change(k)}>
              {training && k === "games" ? "К играм" : sections[k]}
            </button>
          ))}
        </nav>
        <div className="games-list club-content" key={tab} tabIndex={0} aria-label="Содержимое раздела">
          {training && compact && <h2>Тренировки клуба</h2>}
          {(tab === "games" || training) && <ClubGames club={club.id} training={training} create={create?.onClick} />}
          {tab === "games" && <button className="games-text club-training" onClick={() => change("training")}>
            Тренировки клуба <ChevronRight size={15} />
          </button>}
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

function ClubGames({ club, training, create }: { club: string; training: boolean; create?: () => void }) {
  const { user } = useAuth();
  const navigate = useNavigate();
  const feed = useGameData<GameSummary[]>("/games/my?club_id=" + encodeURIComponent(club));
  const [selection, pick] = useState<string>();
  const [roster, showRoster] = useState(false);
  const now = Date.now();
  const prior = useGameData<ScheduledLesson[]>(training ? "/training/schedule?player=1" : null, 60000);
  const games = sortGamesByStartAt((feed.data ?? []).filter(g => isTraining(g.kind) === training), now);
  const entries = withLessons(games, training ? clubLessons(prior.data ?? [], club, now) : [], now);
  const selected = games.find((g) => g.id === selection);
  const labels = entries.map(g => formatHomeMatchWhen(g.start_at,
    "game" in g ? g.game.duration_minutes : g.lesson.duration, new Date(now)));
  if (feed.error)
    return (
      <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
    );
  if (feed.loading || prior.loading) return <LoadingState>Загружаем расписание…</LoadingState>;
  return (
    <>
      {prior.error && <ErrorState retry={prior.refresh}>{prior.error}</ErrorState>}
      {!entries.length && !prior.error && (
        <div className="games-empty">
          <CalendarDays />
          <b>{training ? "Пока нет тренировок" : "Пока нет игр"}</b>
        </div>
      )}
      {feed.stale && <ErrorState retry={feed.refresh}>{feed.stale}</ErrorState>}
      {entries.map((entry, i) => (
        <div key={entry.id}>
          {labels[i - 1]?.dayLabel !== labels[i].dayLabel && <h2>{labels[i].dayLabel}</h2>}
          {"lesson" in entry ? <LessonRow lesson={entry.lesson} now={now} /> : <MatchEventCard
            game={entry.game}
            uid={user?.id}
            selected={entry.game.id === selection}
            now={now}
            when={labels[i]}
            onSelect={() => {
              showRoster(false);
              pick(entry.game.id);
            }}
          />}
        </div>
      ))}
      {create && (
        <button className="games-secondary club-add" onClick={create}>
          <Plus size={18} />
          {training ? "Создать тренировку" : "Создать игру"}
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
