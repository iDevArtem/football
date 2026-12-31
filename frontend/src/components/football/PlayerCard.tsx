import { useMemo, useState, type ReactNode } from "react";
import { Link, useNavigate } from "react-router-dom";
import { Camera, ChevronLeft, ChevronRight, Pencil, Settings, Shield, X } from "lucide-react";
import { useGameData } from "../../hooks/useGameData";
import type {
  GameParticipant,
  GameSummary,
  PlayerProfile,
  PublicPlayerProfile,
  User,
} from "../../types/domain";
import type { Football, Meeting } from "../../types/football";
import { gameTerms } from "../game/lobby";
import { formatHomeMatchWhen } from "../home/homeUtils";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { POSITION_LABELS } from "../ui/Badges";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { ModalSheet } from "../ui/ModalSheet";
import { Achievements, MeetingDetail } from "./FootballProfile";
import "./profile.css";
import "./card.css";

export function PlayerCard({
  name,
  avatar,
  profile,
  club,
  data,
  edit,
}: {
  name: string;
  avatar?: string;
  profile?: PlayerProfile;
  club?: string;
  data?: Football;
  edit?: (field: "number" | "name" | "position" | "club" | "photo") => void;
}) {
  const stats = data?.stats;
  const values = [stats?.matches, stats?.goals, stats?.assists, data?.history?.filter((m) => m.mvp).length];
  const value = (key: Parameters<typeof edit>[0], text: ReactNode) =>
    edit ? (
      <button type="button" onClick={() => edit(key)}>
        {text} <Pencil size={13} />
      </button>
    ) : (
      text
    );
  return (
    <section className="pc-card">
      <div className="pc-face">
        <PlayerAvatar name={name} avatarUrl={avatar} size={182} />
        <div>
          {value(
            "club",
            <>
              <Shield size={17} /> {club || "Без клуба"}
            </>,
          )}
        </div>
        <strong>{value("number", profile?.shirt_number || "–")}</strong>
        <h2>{value("name", name)}</h2>
        {value(
          "position",
          (POSITION_LABELS[profile?.primary_position] || (edit ? "Выбрать позицию" : "Позиция не указана")) +
            (profile?.flank ? (profile.flank === "left" ? " слева" : " справа") : ""),
        )}
        {edit && (
          <button
            type="button"
            aria-label="Сменить фотографию"
            className="pc-photo"
            onClick={() => edit("photo")}
          >
            <Camera />
          </button>
        )}
      </div>
      <div className="pc-stats">
        {["Матчи", "Голы", "Передачи", "MVP"].map((t, i) => (
          <span key={t}>
            <b>{i === 3 && !data?.history?.some((m) => m.mvp != null) ? "—" : (values[i] ?? "—")}</b>
            {t}
          </span>
        ))}
      </div>
    </section>
  );
}

const dayKey = (date: Date) => date.toLocaleDateString("sv-SE", { timeZone: "Europe/Kyiv" });
function Results({ rows, own }: { rows: Meeting[]; own: boolean }) {
  const [month, setMonth] = useState(() => dayKey(new Date()).slice(0, 7));
  const [day, setDay] = useState("");
  const [match, show] = useState<string>();
  const selected = rows.find((r) => r.game_id === match);
  const first = new Date(month + "-01T12:00");
  const year = first.getFullYear(),
    index = first.getMonth();
  function shift(offset: number) {
    setMonth(new Date(year, index + offset, 1, 12).toLocaleDateString("sv-SE").slice(0, 7));
    setDay("");
  }
  const playedDays = useMemo(() => new Set(rows.map((r) => dayKey(new Date(r.start_at)))), [rows]);
  const shown = own ? rows.filter((r) => dayKey(new Date(r.start_at)).startsWith(day || month)) : rows;
  return (
    <>
      {own && (
        <>
          <div className="pc-month">
            <label>
              {first.toLocaleDateString("ru", { month: "long", year: "numeric" })}
              <input
                type="month"
                value={month}
                aria-label="Выбрать месяц"
                onChange={(e) => {
                  if (e.target.value) {
                    setMonth(e.target.value);
                    setDay("");
                  }
                }}
              />
            </label>
            <button aria-label="Предыдущий месяц" onClick={() => shift(-1)}>
              <ChevronLeft />
            </button>
            <button aria-label="Следующий месяц" onClick={() => shift(1)}>
              <ChevronRight />
            </button>
          </div>
          <div className="pc-days">
            {["Пн", "Вт", "Ср", "Чт", "Пт", "Сб", "Вс"].map((d) => (
              <small key={d}>{d}</small>
            ))}
            {Array.from({ length: new Date(year, index + 1, 0).getDate() }, (_, i) => {
              const key = month + "-" + String(i + 1).padStart(2, "0");
              const played = playedDays.has(key);
              return (
                <button
                  key={key}
                  style={{ gridColumnStart: i ? undefined : 1 + ((first.getDay() + 6) % 7) }}
                  disabled={!played}
                  aria-pressed={day === key}
                  onClick={() => setDay(day === key ? "" : key)}
                >
                  {i + 1}
                </button>
              );
            })}
          </div>
        </>
      )}
      {!shown.length && <p>{own ? "В этом месяце нет результатов" : "Общих игр пока нет"}</p>}
      {shown.map((m) => (
        <button key={m.game_id} className="pc-result" onClick={() => show(m.game_id)}>
          <small>
            {new Date(m.start_at).toLocaleDateString("ru", {
              day: "numeric",
              month: "short",
              timeZone: "Europe/Kyiv",
            })}
          </small>
          <span>
            {m.title}
            <small>
              {m.mvp && "MVP · "}
              {m.goals != null && m.goals + " гол. "}
              {m.assists != null && m.assists + " пер."}
            </small>
          </span>
          <b>{m.games.length === 1 ? m.games[0].score.join(" : ") : "Матчей · " + m.games.length}</b>
        </button>
      ))}
      {selected && <MeetingDetail row={selected} own={own} close={() => show(undefined)} />}
    </>
  );
}

function RecordTabs({
  data,
  own,
  history,
  children,
}: {
  data: Football;
  own: boolean;
  history?: Meeting[];
  children?: ReactNode;
}) {
  const [results, select] = useState(!own);
  return (
    <>
      <div className="pc-tabs">
        <button aria-pressed={!results} onClick={() => select(false)}>
          Достижения
        </button>
        <button aria-pressed={results} onClick={() => select(true)}>
          {own ? "История игр" : "Общие игры"}
          {!own && history && " · " + history.length}
        </button>
      </div>
      {results ? (
        history ? (
          <Results rows={history} own={own} />
        ) : (
          <p>История скрыта</p>
        )
      ) : data.achievements ? (
        <Achievements data={data} own={own} />
      ) : (
        <p>Достижения скрыты</p>
      )}
      {children}
    </>
  );
}

export function OwnCard({
  person,
  data,
  club,
  next,
  error,
  retry,
}: {
  person: User;
  data?: Football;
  club?: string;
  next?: GameSummary;
  error?: string;
  retry: () => void;
}) {
  const navigate = useNavigate();
  const when = next && formatHomeMatchWhen(next.start_at, next.duration_minutes);
  return (
    <main className="fb-skin player-screen">
      <section className="player-sheet">
        <header>
          <button
            aria-label="Назад"
            onClick={() => (window.history.state?.idx > 0 ? navigate(-1) : navigate("/"))}
          >
            <X />
          </button>
          <h1>Моя карточка</h1>
          <Link aria-label="Изменить профиль" to="/cabinet/profile/edit">
            <Pencil size={20} />
          </Link>
          <Link aria-label="Настройки" to="/cabinet/profile?tab=account">
            <Settings size={20} />
          </Link>
        </header>
        <div className="player-scroll">
          <PlayerCard
            name={person.display_name || person.first_name}
            avatar={person.avatar_url}
            profile={person.player_profile}
            club={club}
            data={data}
          />
          {error && <ErrorState retry={retry}>{error}</ErrorState>}
          {data ? (
            <RecordTabs data={data} own history={data.history}>
              {next && (
                <>
                  <h3>Ближайшая игра</h3>
                  <Link className="pc-result" to={"/cabinet/games/" + next.id}>
                    <b>
                      {when.time}
                      <small>{when.dayLabel}</small>
                    </b>
                    <span>
                      {next.location?.title || next.title}
                      <small>
                        {gameTerms(next).format} · {gameTerms(next).cost}
                      </small>
                    </span>
                    <ChevronRight />
                  </Link>
                </>
              )}
            </RecordTabs>
          ) : (
            !error && <LoadingState />
          )}
          <Link className="fb-secondary" to="/cabinet/profile?tab=player">
            Статистика, клубы и разделы профиля
          </Link>
        </div>
      </section>
    </main>
  );
}

export function SquadProfile({
  people,
  id,
  view,
  uid,
}: {
  people: GameParticipant[];
  id: string;
  view: (id: string) => void;
  uid: string;
}) {
  const player = people.find((p) => p.id === id);
  const own = player.user_id === uid;
  const person = useGameData<PublicPlayerProfile>(own ? null : "/users/" + player.user_id);
  const mine = useGameData<Football>("/football/me");
  const other = useGameData<Football>(
    !own && person.data && !person.data.limited ? "/football/" + player.user_id : null,
  );
  const sport = own ? mine : other;
  const rows = sport.data?.history?.filter(
    (row) => own || mine.data?.history?.some((m) => m.game_id === row.game_id),
  );
  const hidden =
    person.errorStatus === 403 ||
    person.errorStatus === 404 ||
    other.errorStatus === 403 ||
    person.data?.limited;
  return (
    <ModalSheet open title="К составу" className="fb-skin pc-view" onClose={() => view("")}>
      <div className="pc-rail">
        {people.map((p) => (
          <button key={p.id} aria-pressed={p.id === id} onClick={() => view(p.id)}>
            <PlayerAvatar name={p.display_name} avatarUrl={p.avatar_url} />
            {p.display_name.split(" ")[0]}
          </button>
        ))}
      </div>
      <PlayerCard
        name={player.display_name}
        avatar={player.avatar_url}
        profile={
          person.data?.player_profile || {
            primary_position: player.primary_position,
            secondary_positions: [],
            preferred_foot: null,
          }
        }
        club={person.data?.shared_clubs?.[0]?.name}
        data={sport.data}
      />
      {hidden ? (
        <p>История и достижения скрыты</p>
      ) : person.error || sport.error || mine.error ? (
        <ErrorState retry={() => Promise.all([person.refresh(), sport.refresh(), mine.refresh()])}>
          Не удалось загрузить профиль
        </ErrorState>
      ) : sport.data && mine.data ? (
        <RecordTabs key={id} data={sport.data} own={own} history={rows} />
      ) : (
        <LoadingState />
      )}
      {!hidden && (
        <Link className="fb-secondary" to={own ? "/cabinet/profile" : "/cabinet/players/" + player.user_id}>
          Профиль игрока
        </Link>
      )}
    </ModalSheet>
  );
}
