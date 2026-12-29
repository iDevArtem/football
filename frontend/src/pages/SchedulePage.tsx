import { CalendarDays, ChevronRight, MapPin } from "lucide-react";
import { Link } from "react-router-dom";
import { ProfileFrame } from "../components/football/ProfileFrame";
import { agenda, type Appointment } from "../components/home/agenda";
import { formatHomeMatchWhen, KYIV_TIMEZONE } from "../components/home/homeUtils";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import type { GameSummary } from "../types/domain";

const day = new Intl.DateTimeFormat("ru-RU", {
  timeZone: KYIV_TIMEZONE, day: "numeric", month: "long", weekday: "short", year: "numeric",
});

export default function SchedulePage() {
  const { user } = useAuth();
  const games = useGameData<GameSummary[]>("/games/my", 60000);
  const dates = useGameData<Appointment[]>("/schedule", 60000);
  const now = new Date();
  const rows = agenda(games.data ?? [], dates.data ?? [], user.id, now.getTime());
  const loading = games.loading || dates.loading;
  return (
    <ProfileFrame back="/cabinet/profile">
      <section className="games-board pf-agenda" aria-label="Моё расписание">
        <header className="games-heading"><h1>Моё расписание</h1></header>
        <div className="games-list" tabIndex={0}>
          <small>Время по Киеву</small>
          {games.error && <ErrorState retry={games.refresh}>Игры · {games.error}</ErrorState>}
          {dates.error && <ErrorState retry={dates.refresh}>Занятия и брони · {dates.error}</ErrorState>}
          {(games.stale || dates.stale) && <p role="status">{games.stale || dates.stale}</p>}
          {loading ? <LoadingState>Загружаем расписание…</LoadingState> : rows.map((row, i) => {
            const iso = new Date(row.start).toISOString();
            const { time, dayLabel } = formatHomeMatchWhen(iso, (row.end - row.start) / 60000, now);
            const date = day.format(row.start);
            return (
              <div key={row.to}>
                {(!i || date !== day.format(rows[i - 1].start)) &&
                  <h2>{["Сегодня", "Завтра"].includes(dayLabel) ? dayLabel + " · " : ""}{date}</h2>}
                <article>
                  <Link className="games-row" to={row.to}>
                    <span className="games-hour"><time dateTime={iso}>{time}</time>
                      <small>{(row.end - row.start) / 60000} мин</small>
                    </span>
                    <span className="games-name"><small>{row.label}</small><b>{row.title}</b>
                      <small>{row.detail}</small>
                    </span>
                    <ChevronRight size={18} />
                  </Link>
                  {row.bookings.map(b => <Link className="pf-inline" to={b.to} key={b.to}>
                    <MapPin size={16} />{b.label}<ChevronRight size={16} />
                  </Link>)}
                </article>
              </div>
            );
          })}
          {!loading && !games.error && !dates.error && !rows.length && (
            <div className="games-empty">
              <CalendarDays /><b>Ближайших событий пока нет</b>
              <p>Здесь появятся ваши игры, тренировки, заказы и брони полей.</p>
              <Link className="games-action" to="/games">Найти игру</Link>
            </div>
          )}
        </div>
      </section>
    </ProfileFrame>
  );
}
