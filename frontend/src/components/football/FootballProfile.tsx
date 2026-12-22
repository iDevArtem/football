import { Link } from "react-router-dom";
import { Trophy, ChevronRight, Medal } from "lucide-react";
import type { User, ClubSummary, ClubRole } from "../../types/domain";
import { awards, codes, levels, skills, type Football, type Meeting } from "../../types/football";
import { measured, votePath } from "../../utils/football";
import { useGameData } from "../../hooks/useGameData";
import { PlayerShieldCard } from "../PlayerShieldCard";
import { FootballSettings } from "./Settings";
import { deadline, SkillBars } from "./Skills";
import "./football.css";

interface Props {
  user?: User;
  userId?: string;
  primaryClub?: ClubSummary;
  primaryClubRoles?: ClubRole[];
}

function date(value: string) {
  return new Date(value).toLocaleDateString("ru-RU", { day: "numeric", month: "short", year: "numeric" });
}

function RecordRow({ row, own }: { row: Meeting; own: boolean }) {
  return (
    <details className="fb-entry">
      <summary>
        <div>
          <small>
            {date(row.start_at)} · версия {row.revision}
          </small>
          <b>
            {row.title} {row.mvp && " · MVP"}
          </b>
          {row.won != null && (
            <small>
              {row.won} В · {row.drawn} Н · {row.lost} П
            </small>
          )}
        </div>
        <ChevronRight size={18} />
      </summary>
      {row.games.map((m) => (
        <div className="fb-match" key={m.match_id}>
          <div>
            <b>
              №{m.match_id} · {m.team} — {m.against_team}
            </b>{" "}
            · {m.outcome === "won" ? "Победа" : m.outcome === "lost" ? "Поражение" : "Ничья"}
            {measured(m) && <small>{measured(m)}</small>}
          </div>
          <strong>{m.score.join(" : ")}</strong>
        </div>
      ))}
      {own && row.feedback && (
        <div className="fb-group">
          <small>Оценки за встречу · Оценщиков {row.feedback.raters}</small>
          <SkillBars scores={row.feedback.scores} />
        </div>
      )}
      <div className="fb-links">
        <Link to={"/cabinet/games/" + row.game_id}>К встрече</Link>
        {own && <Link to={votePath(row.game_id)}>{row.closed ? "Итоги MVP" : "Голосовать"}</Link>}
      </div>
    </details>
  );
}

function Sections({ data, own }: { data: Football; own: boolean }) {
  const { stats, ratings, achievements, history } = data;
  const profile = data.settings ?? data.profile;
  return (
    <>
      {own &&
        history
          .filter((row) => !row.closed)
          .map((row) => (
            <Link key={row.game_id} to={votePath(row.game_id)} className="fb-vote">
              <Trophy size={24} />
              <div>
                <b>Выбрать MVP</b>
                <small>
                  {row.title} · до {deadline(row.vote_until)}
                </small>
              </div>
              <ChevronRight size={19} />
            </Link>
          ))}
      {stats && (
        <section className="fb-panel">
          <h2>Статистика</h2>
          {stats.meetings ? (
            <>
              <div className="fb-counts">
                <span>
                  <b>{stats.meetings}</b>Встречи
                </span>
                <span>
                  <b>{stats.matches}</b>Мини-матчи
                </span>
              </div>
              <div className="fb-outcomes">
                <span>
                  <b>{stats.won}</b> Победы
                </span>
                <span>
                  <b>{stats.drawn}</b> Ничьи
                </span>
                <span>
                  <b>{stats.lost}</b> Поражения
                </span>
              </div>
              {measured(stats) && <b>{measured(stats)}</b>}
              <small>
                Только отмеченные голы и ассисты.{" "}
                {stats.timed_matches
                  ? "Время на поле измерено в " +
                    stats.timed_matches +
                    " из " +
                    stats.matches +
                    " мини-матчей."
                  : "Время на поле не измерялось."}
              </small>
            </>
          ) : (
            <p>
              {own
                ? "Здесь появятся ваши результаты, когда организатор подтвердит первую сыгранную встречу в LIVE."
                : "Пока нет доступных результатов."}
            </p>
          )}
        </section>
      )}
      {ratings && (
        <section className="fb-panel">
          <h2>Оценки игроков</h2>
          {ratings.scores ? (
            <>
              <small>По шкале от 1 до 10 · Оценщиков {ratings.raters}</small>
              <SkillBars scores={ratings.scores} />
              <small>У каждого оценщика одинаковый вес, даже если вы сыграли вместе несколько раз.</small>
            </>
          ) : (
            <p>Оценки появятся после закрытия голосования. Оно длится 24 часа с подтверждения итога.</p>
          )}
        </section>
      )}
      {achievements && (
        <section className="fb-panel">
          <h2>Достижения</h2>
          {!achievements.length && <p>Первое достижение даёт выход на поле в подтверждённой игре.</p>}
          {achievements.map((a) => (
            <div key={a.code} className="fb-award">
              <Medal size={23} />
              <div>
                <b>{awards[a.code]}</b>
                {a.game_id && (
                  <Link to={"/cabinet/games/" + a.game_id}>
                    {a.title} · {date(a.start_at)} · версия {a.revision}
                  </Link>
                )}
              </div>
            </div>
          ))}
        </section>
      )}
      {history && (
        <section className="fb-panel">
          <h2>История встреч</h2>
          {!history.length && <p>Нет подтверждённых встреч.</p>}
          {history.map((row) => (
            <RecordRow key={row.game_id} row={row} own={own} />
          ))}
        </section>
      )}
      {profile && (profile.formats.length > 0 || profile.level || profile.self_scores) && (
        <section className="fb-panel">
          <h2>Форматы и самооценка</h2>
          {!!profile.formats.length && <b>{profile.formats.map((n) => n + "×" + n).join(" · ")}</b>}
          {profile.level && <p>{levels[profile.level]}</p>}
          {profile.self_scores && (
            <>
              <small>Собственная оценка навыков · 1–10</small>
              <SkillBars scores={profile.self_scores} />
            </>
          )}
        </section>
      )}
    </>
  );
}

export default function FootballProfile({ user, userId, primaryClub, primaryClubRoles }: Props) {
  const own = !!user;
  const { data, loading, error, refresh } = useGameData<Football>(
    own ? "/football/me" : "/football/" + userId,
    60000,
  );
  if (loading) return own ? <p role="status">Загружаем результаты…</p> : null;
  if (!data)
    return own ? (
      <div className="fb">
        <p role="alert">{error}</p>
        <button className="fb-action" onClick={() => void refresh()}>
          Обновить
        </button>
      </div>
    ) : null;
  if (!own)
    return Object.keys(data).length ? (
      <div className="fb">
        <Sections data={data} own={false} />
      </div>
    ) : null;
  const scores = data.ratings.scores;
  return (
    <div className="pl-layout">
      <div className="pl-left">
        <PlayerShieldCard
          name={user.display_name || user.first_name || "Игрок"}
          avatarUrl={user.avatar_url}
          primaryPosition={user.player_profile?.primary_position}
          preferredFoot={user.player_profile?.preferred_foot}
          city={user.city}
          roles={primaryClubRoles}
          club={
            primaryClub
              ? { id: primaryClub.id, name: primaryClub.name, logoUrl: primaryClub.logo_url }
              : null
          }
          foilMode={
            scores
              ? {
                  meetings: data.stats.meetings,
                  mvp: data.achievements.some((a) => a.code === "mvp"),
                  skills: codes.map((k) => [k, skills[k], scores[k]]),
                }
              : null
          }
        />
      </div>
      <div className="fb">
        <FootballSettings key={user.id} settings={data.settings} clubs={data.clubs} refresh={refresh} />
        <Sections data={data} own />
      </div>
    </div>
  );
}
