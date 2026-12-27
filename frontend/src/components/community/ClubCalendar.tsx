import { ErrorState, LoadingState } from "../ui/Feedback";
import { useState } from "react";
import { Link } from "react-router-dom";
import { CalendarDays } from "lucide-react";
import { useGameData } from "../../hooks/useGameData";
import type { Calendar, Squad } from "../../types/community";
import { base, date, local, stamp, val, useActions, type Run } from "./shared";

function Editor({ squad, data, path, run }: { squad?: Squad; data: Calendar; path: string; run: Run }) {
  return (
    <form
      className="fb"
      onSubmit={async (e) => {
        e.preventDefault();
        const form = e.currentTarget;
        const f = new FormData(form);
        if (
          await run(path + "/teams", {
            id: squad?.id,
            version: squad?.version,
            title: val(f, "title"),
            home: val(f, "home"),
            players: f.getAll("players"),
            coaches: f.getAll("coaches"),
            archived: f.has("archived"),
          })
        )
          form.reset();
      }}
    >
      <label>
        Команда
        <input name="title" required maxLength={64} defaultValue={squad?.title} />
      </label>
      <label>
        Домашнее поле
        <input name="home" maxLength={120} defaultValue={squad?.home} />
      </label>
      {(["players", "coaches"] as const).map((role) => (
        <details key={role}>
          <summary>{role === "players" ? "Игроки" : "Тренеры"}</summary>
          {role === "coaches" && <small>Назначить тренера можно в разделе «Состав».</small>}
          {data.people
            .filter((u) => role === "players" || u.coach)
            .map((u) => (
              <label className="fb-check" key={u.id}>
                <input
                  type="checkbox"
                  name={role}
                  value={u.id}
                  defaultChecked={squad?.[role].includes(u.id)}
                />
                {u.name}
              </label>
            ))}
        </details>
      ))}
      {squad && (
        <label className="fb-check">
          <input type="checkbox" name="archived" />
          Отправить команду в архив
        </label>
      )}
      <button className="fb-action">Сохранить команду</button>
    </form>
  );
}

export default function ClubCalendar({ club }: { club: string }) {
  const path = "/clubs/" + club;
  const { data, loading, error, refresh } = useGameData<Calendar>(base + path);
  const { run, busy } = useActions(refresh);
  const [season, setSeason] = useState("");
  const [team, setTeam] = useState("");
  if (!data) return loading ? <LoadingState>Загружаем команды…</LoadingState> : <ErrorState retry={refresh}>{error}</ErrorState>;
  const range = data.seasons.find((s) => s.start.toString() === season);
  const games = data.games.filter(
    (g) => (!team || g.team === team) && (!range || (g.start >= range.start && g.start < range.end)),
  );
  const played = games.filter((g) => g.matches > 0);
  const teams = (
    <>
      {data.teams.map((t) => (
        <option key={t.id} value={t.id}>
          {t.title}
        </option>
      ))}
    </>
  );
  return (
    <div className="fb cm">
      <fieldset disabled={busy} className="cm-body">
        <details className="fb-panel club-tools">
          <summary>{data.manage ? "Команды, сезоны и серии игр" : "Команды клуба"}</summary>
          <section className="fb-panel">
            {!data.teams.length && <p>Постоянных команд пока нет.</p>}
            {data.teams.map((t) => (
              <details key={t.id + t.version}>
                <summary>
                  {t.title} · Игроков {t.players.length}
                </summary>
                {t.home && <b>{t.home}</b>}
                {(["coaches", "players"] as const).map((role) => (
                  <div key={role}>
                    <b>{role === "coaches" ? "Тренеры" : "Игроки"}</b>
                    {t[role].map((id) => (
                      <p key={id}>
                        {data.people.find((u) => u.id === id)?.name || "Игрок"} · с{" "}
                        {new Date(t.since[role + id]).toLocaleDateString("ru-RU")}
                      </p>
                    ))}
                  </div>
                ))}
                {data.manage && (
                  <details>
                    <summary>Изменить состав</summary>
                    <Editor squad={t} data={data} run={run} path={path} />
                  </details>
                )}
              </details>
            ))}
            {data.manage && (
              <details>
                <summary>+ Новая команда</summary>
                <Editor data={data} path={path} run={run} />
              </details>
            )}
            <Link to={"/cabinet/community?tab=players&club=" + club}>Игроки клуба в каталоге</Link>
            <Link to="/cabinet/community">Кличи</Link>
          </section>
          {data.manage && (
            <section className="fb-panel">
              <details>
                <summary>+ Добавить сезон</summary>
                <form
                  className="fb"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    if (
                      await run(path + "/seasons", {
                        title: val(f, "title"),
                        start: stamp(f, "start"),
                        end: stamp(f, "end"),
                      })
                    )
                      form.reset();
                  }}
                >
                  <label>
                    Название
                    <input name="title" required maxLength={64} />
                  </label>
                  <label>
                    С<input type="datetime-local" name="start" required />
                  </label>
                  <label>
                    До
                    <input type="datetime-local" name="end" required />
                  </label>
                  <button className="fb-action">Добавить сезон</button>
                </form>
              </details>
              <details>
                <summary>+ Регулярные игры</summary>
                <form
                  className="fb"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    if (
                      await run(path + "/series", {
                        title: val(f, "title"),
                        team: val(f, "team") || null,
                        start: stamp(f, "start"),
                        weeks: Number(val(f, "count")),
                        interval: Number(val(f, "interval")),
                        capacity: Number(val(f, "capacity")),
                        rate: Number(val(f, "rate")),
                        duration: Number(val(f, "duration")),
                        home: val(f, "home"),
                        public: f.has("public"),
                      })
                    )
                      form.reset();
                  }}
                >
                  <label>
                    Название
                    <input name="title" defaultValue="Футбол" required maxLength={64} />
                  </label>
                  <label>
                    Команда
                    <select name="team">
                      <option value="">Весь клуб</option>
                      {teams}
                    </select>
                  </label>
                  <small>Команда отмечена в календаре. Внутри клуба игра доступна всем участникам.</small>
                  <label>
                    Поле
                    <input name="home" maxLength={120} placeholder="Поле команды или клуба" />
                  </label>
                  <label>
                    Первая дата
                    <input name="start" type="datetime-local" min={local(Date.now())} required />
                  </label>
                  <div className="fb-inputs">
                    <label>
                      Кол-во игр
                      <input name="count" type="number" min={1} max={52} defaultValue={4} required />
                    </label>
                    <label>
                      Шаг, недель
                      <input name="interval" type="number" min={1} max={4} defaultValue={1} required />
                    </label>
                    <label>
                      Мест
                      <input name="capacity" type="number" min={2} max={60} defaultValue={15} required />
                    </label>
                    <label>
                      Минут
                      <input name="duration" type="number" min={15} max={480} defaultValue={90} required />
                    </label>
                    <label>
                      Аренда, ₴/ч
                      <input name="rate" type="number" min={0} max={100000} defaultValue={600} required />
                    </label>
                  </div>
                  <label className="fb-check">
                    <input type="checkbox" name="public" />
                    Опубликовать в афише
                  </label>
                  <small>
                    Каждая встреча получит свой состав и расчёт. Когда достигнут лимит активных игр,
                    остальные даты можно добавить позже.
                  </small>
                  <button className="fb-action">Создать игры</button>
                </form>
              </details>
              {data.series.map((s) => (
                <div key={s.id} className="fb cm-offer">
                  <b>
                    {s.title} · осталось {s.remaining}
                  </b>
                  <small>Следующая дата · {date(s.next)}</small>
                  <button className="btn secondary" onClick={() => void run(path + "/series/" + s.id)}>
                    Создать следующие игры
                  </button>
                  <details>
                    <summary>Остановить серию</summary>
                    <small>Уже созданные игры останутся в календаре.</small>
                    <button
                      className="btn secondary"
                      onClick={() => void run(path + "/series/" + s.id, {}, "DELETE")}
                    >
                      Подтвердить
                    </button>
                  </details>
                </div>
              ))}
            </section>
          )}
        </details>
        <section className="fb-panel">
          <h2>
            <CalendarDays size={21} /> Календарь
          </h2>
          <div className="fb-inputs">
            <label>
              Сезон
              <select value={season} onChange={(e) => setSeason(e.target.value)}>
                <option value="">Все даты</option>
                {data.seasons.map((s, i) => (
                  <option value={s.start} key={i}>
                    {s.title}
                  </option>
                ))}
              </select>
            </label>
            <label>
              Команда
              <select value={team} onChange={(e) => setTeam(e.target.value)}>
                <option value="">Все</option>
                {teams}
              </select>
            </label>
          </div>
          {range && (
            <small>
              {date(range.start)} — {date(range.end)}
            </small>
          )}
          <b>По подтверждённым итогам LIVE</b>
          <div className="fb-outcomes">
            <span>
              <b>{played.length}</b>Встречи
            </span>
            <span>
              <b>{played.reduce((n, g) => n + g.matches, 0)}</b>Матчи
            </span>
            <span>
              <b>{played.reduce((n, g) => n + g.goals, 0)}</b>Голы
            </span>
          </div>
          {!games.length && <small>Нет игр за выбранный период.</small>}
          {games.map((g) => (
            <Link className="cm-event" key={g.id} to={"/cabinet/games/" + g.id}>
              <small>
                {date(g.start)} ·{" "}
                {g.status === "cancelled"
                  ? "Отменена"
                  : g.matches
                    ? "Матчей " + g.matches
                    : g.start > Date.now()
                      ? "В расписании"
                      : "Прошла"}
              </small>
              <b>
                {g.title} {data.teams.find((t) => t.id === g.team)?.title}
              </b>
            </Link>
          ))}
        </section>
      </fieldset>
    </div>
  );
}
