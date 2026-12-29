import { Presence } from "../ui/Presence";
import { ErrorState } from "../ui/Feedback";
import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import { ChevronLeft, ChevronRight, ChevronDown } from "lucide-react";
import { useGameData } from "../../hooks/useGameData";
import { useAuth } from "../../hooks/useAuth";
import { ModalSheet } from "../ui/ModalSheet";
import { availableMinutes, calendarDay, venueLink } from "./catalog";
import { clock, when, dateKey, shift, money, schedule, text, words, type Props } from "./shared";
import type { Booking, Interval, Quote, Space } from "../../types/venues";

interface Params extends Props {
  sid: string;
  entries: [string, Space][];
  onSpace: (sid: string) => void;
  busy: boolean;
  error: string;
  clearError: () => void;
  move?: Booking;
  done: (booked: boolean) => void;
}
export function Calendar({ data, run, move, done, sid, entries, onSpace, busy, error, clearError }: Params) {
  const v = data.venue;
  const { user } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const [slot, setSlot] = useState<{ sid: string; duration: number }>();
  const s = data.spaces[sid];
  const today = dateKey(Date.now(), v.zone);
  const [day, setDay] = useState(move ? dateKey(move.start, v.zone) : calendarDay(params.get("day"), today));
  const [time, setTime] = useState(move ? clock(move.start, v.zone) : "18:00");
  const [kind, setKind] = useState("self");
  const [series, setSeries] = useState(false);
  const [preview, setPreview] = useState<{ plan: object; offer: Quote }>();
  const [partial, setPartial] = useState(false);
  const summary = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (summary.current) {
      summary.current.closest("dialog").scrollTop = 0;
      summary.current.focus({ preventScroll: true });
    }
  }, [preview, error]);
  const calendar = useGameData<Interval[]>(
    s && day ? "/venues/" + data.id + "/calendar/" + sid + "?day=" + day + (data.manage ? "" : "&player=1") : null,
    30000,
  );
  function open(time: string, minutes = 60) {
    if (!user) {
      navigate("/login?next=" + encodeURIComponent(venueLink(data.id, sid) + "&day=" + day));
      return;
    }
    clearError();
    reset();
    setKind("self");
    setSeries(false);
    setTime(time);
    setSlot({ sid, duration: Math.min(60, minutes) });
  }
  const occupied = data.manage
    ? [
        ...data.bookings
          .filter((b) => ["confirmed", "held", "block", "completed"].includes(b.state))
          .map((b) => ({ space: b.space, start: b.start, end: b.end + b.buffer * 60000 })),
        ...(data.busy ?? []),
      ].sort((a, b) => a.start - b.start)
    : [];
  const rows = preview?.offer.rows ?? [],
    ok = rows.filter((r) => !r.conflict);
  const conflict = ok.length !== rows.length;
  function reset() {
    setPreview(undefined);
    setPartial(false);
  }
  function choose(d: string) {
    if (d && calendarDay(d, today) !== d) return;
    setDay(d);
    reset();
  }
  return (
    <>
      {data.manage && day && !move && (
        <details className="fb-panel">
          <summary>Неделя по площадкам</summary>
          <small>
            Занятые интервалы с учётом перерывов. Выберите ячейку, чтобы проверить свободное время.
          </small>
          <div className="vn-week">
            <table>
              <thead>
                <tr>
                  <th>Дата</th>
                  {entries.map(([key, s]) => (
                    <th key={key}>{s.name}</th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {Array.from({ length: 7 }, (_, i) => {
                  const date = shift(day, i);
                  return (
                    <tr key={date}>
                      <th>
                        {new Date(date + "T12:00Z").toLocaleDateString("ru-RU", {
                          weekday: "short",
                          day: "numeric",
                          month: "short",
                          timeZone: "UTC",
                        })}
                      </th>
                      {entries.map(([id]) => {
                        const busy = occupied.filter(
                          (b) =>
                            b.space === id &&
                            dateKey(b.start, v.zone) <= date &&
                            dateKey(b.end - 1, v.zone) >= date,
                        );
                        return (
                          <td key={id}>
                            <button
                              type="button"
                              onClick={() => {
                                onSpace(id);
                                choose(date);
                              }}
                            >
                              {busy.length
                                ? busy.map((b) => (
                                    <span key={b.start}>
                                      {dateKey(b.start, v.zone) < date ? "00:00" : clock(b.start, v.zone)} –{" "}
                                      {dateKey(b.end, v.zone) > date ? "24:00" : clock(b.end, v.zone)}
                                    </span>
                                  ))
                                : "Нет броней"}
                            </button>
                          </td>
                        );
                      })}
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </details>
      )}
      <section className="fb-panel vn-calendar">
        {move && (
          <>
            <h2>Перенос брони</h2>
            <p>
              {when(move.start, v.zone)} · {money(move.amount)}
            </p>
            <small>Изменится только аренда. Проверьте время связанной игры отдельно.</small>
            <button className="btn secondary" onClick={() => done(false)}>
              Оставить прежнюю бронь
            </button>
          </>
        )}
        <label className="vn-selector">
          <select
            aria-label="Площадка"
            value={sid}
            onChange={(e) => {
              onSpace(e.target.value);
              reset();
            }}
          >
            {entries.map(([key, s]) => (
              <option key={key} value={key}>
                {s.name} · {money(s.rate)}/ч
              </option>
            ))}
          </select>
          <ChevronDown size={17} aria-hidden="true" />
        </label>
        <div className="vn-day-title">
          <b>{day === today ? "Сегодня" : day === shift(today, 1) ? "Завтра" : "Дата аренды"}</b>
          <small>{v.zone}</small>
        </div>
        <div className="vn-date">
          <button
            className="btn secondary"
            aria-label="Предыдущий день"
            disabled={!day || day <= today}
            onClick={() => choose(shift(day, -1))}
          >
            <ChevronLeft />
          </button>
          <input
            aria-label="Дата аренды"
            type="date"
            value={day}
            min={today}
            max="2100-12-31"
            onChange={(e) => choose(e.target.value)}
          />
          <button
            className="btn secondary"
            aria-label="Следующий день"
            disabled={!day || day === "2100-12-31"}
            onClick={() => choose(shift(day, 1))}
          >
            <ChevronRight />
          </button>
        </div>
        {calendar.error && (
          <ErrorState retry={calendar.refresh}>{calendar.error}</ErrorState>
        )}
        {calendar.loading && <small>Проверяем график…</small>}
        <div className="vn-intervals">
          {calendar.data?.map((r, i) => {
            if (r.state === "closed" && r.end <= Date.now()) return null;
            const minutes = availableMinutes(r, calendar.data[i + 1]?.state, s.buffer);
            const free = r.state === "free" && minutes >= 15;
            const end = free ? r.start + minutes * 60000 : r.end;
            const from = clock(r.start, v.zone),
              to = dateKey(end, v.zone) === day ? clock(end, v.zone) : "24:00";
            return (
              <button
                key={r.start}
                disabled={!free}
                className={"vn-range " + (r.state === "free" && !free ? "closed" : r.state)}
                onClick={() => open(from, minutes)}
              >
                <strong>
                  {from} – {to}
                </strong>
                <span>
                  {free
                    ? user
                      ? "Свободно"
                      : "Войти и выбрать"
                    : r.state === "busy"
                      ? "Занято"
                      : "Недоступно"}
                </span>
              </button>
            );
          })}
        </div>
        <button className="fb-action" disabled={!day} onClick={() => open(time)}>
          {!user ? "Войти для бронирования" : move ? "Выбрать новое время" : "Выбрать время"}
        </button>
        <details>
          <summary>График и тарифы поля</summary>
          {s.hours.map((h, i) => (
            <p key={i}>{schedule(h)}</p>
          ))}
          <p>Базовая цена · {money(s.rate)}/ч</p>
          {s.tariffs.map((r, i) => (
            <p key={i}>
              {r.date || ""} {schedule(r)} · {money(r.rate)}/ч
            </p>
          ))}
          {!!s.buffer && <small>Перерыв после аренды · {s.buffer} мин</small>}
          {!!s.holidays.length && <p>Выходные · {s.holidays.join(", ")}</p>}
        </details>
      </section>
      <Presence>{slot?.sid === sid && user && (
        <ModalSheet
          open
          className="games-sheet vn-sheet"
          title={preview ? "Проверка брони" : move ? "Новое время" : "Бронирование"}
          onClose={() => {
            if (!busy) {
              reset();
              clearError();
              setSlot(undefined);
            }
          }}
        >
          <div className="fb cm vn board-form" ref={summary} tabIndex={-1}>
            <b>
              {s.name} · {day.split("-").reverse().join(".")}
            </b>
            {error && (
              <p className="vn-warning" role="alert">
                {error}
              </p>
            )}
            <fieldset disabled={busy}>
              <div hidden={!!preview}>
                <form
                  className="fb-panel"
                  key={sid}
                  onChange={reset}
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const f = new FormData(e.currentTarget);
                    const plan = {
                      date: day,
                      time,
                      duration: Number(f.get("duration")),
                      space: sid,
                      block: kind === "block",
                      client: text(f, "client") || null,
                      note: text(f, "note"),
                      count: Number(f.get("count") || 1),
                      weeks: Number(f.get("weeks") || 1),
                      skip: words(f, "skip"),
                      move: move?.id,
                      future: f.has("future"),
                      fold: text(f, "fold") ? Number(f.get("fold")) : null,
                    };
                    const offer = await run<Quote>("/preview", plan);
                    if (offer) setPreview({ plan, offer });
                  }}
                >
                  {data.manage && !move && (
                    <label>
                      Для кого
                      <select value={kind} onChange={(e) => setKind(e.target.value)}>
                        <option value="self">Для себя</option>
                        <option value="client">Для клиента</option>
                        <option value="block">Закрыть время · технический перерыв</option>
                      </select>
                    </label>
                  )}
                  {kind === "client" && (
                    <label>
                      Клиент
                      <select required name="client" defaultValue="">
                        <option value="">Выберите клиента</option>
                        {Object.entries(data.clients).map(([id, c]) => (
                          <option value={id} key={id}>
                            {c.name} · {c.contact || id.slice(-6)}
                          </option>
                        ))}
                      </select>
                      <small>Добавить клиента можно в разделе «Клиенты».</small>
                    </label>
                  )}
                  <div className="fb-inputs">
                    <label>
                      Начало
                      <input required type="time" value={time} onChange={(e) => setTime(e.target.value)} />
                    </label>
                    <label>
                      Минут
                      <input
                        name="duration"
                        type="number"
                        min={15}
                        max={720}
                        required
                        defaultValue={move ? (move.end - move.start) / 60000 : slot.duration}
                      />
                    </label>
                  </div>
                  <details>
                    <summary>Если часы переводят назад</summary>
                    <label>
                      Повторяющийся час
                      <select name="fold" defaultValue="">
                        <option value="">Обычное время</option>
                        <option value="0">Первое вхождение</option>
                        <option value="1">Второе вхождение</option>
                      </select>
                    </label>
                  </details>
                  {move ? (
                    <label className="fb-check">
                      <input type="checkbox" name="future" />
                      Перенести также следующие даты серии
                    </label>
                  ) : (
                    <>
                      <label className="fb-check">
                        <input
                          type="checkbox"
                          checked={series}
                          onChange={(e) => setSeries(e.target.checked)}
                        />
                        Повторять по неделям
                      </label>
                      {series && (
                        <>
                          <div className="fb-inputs">
                            <label>
                              Всего дат
                              <input name="count" type="number" min={2} max={52} required defaultValue={4} />
                            </label>
                            <label>
                              Шаг, недель
                              <input name="weeks" type="number" min={1} max={12} required defaultValue={1} />
                            </label>
                          </div>
                          <label>
                            Пропустить даты
                            <textarea name="skip" placeholder="2027-01-01, 2027-01-08" />
                          </label>
                        </>
                      )}
                      <label>
                        {kind === "block" ? "Причина" : "Комментарий для администратора"}
                        <input name="note" maxLength={180} />
                      </label>
                    </>
                  )}
                  {kind !== "block" && (
                    <>
                      <p>
                        {s.manual && !data.manage
                          ? "Заявку рассмотрит администратор. До одобрения время свободно."
                          : "Подтверждение автоматически при выполнении условий."}
                      </p>
                      <p>
                        {s.deposit
                          ? "Предоплата " +
                            s.deposit +
                            "% · резерв до " +
                            s.hold +
                            " мин, максимум до начала. Администратор подтверждает поступление вручную."
                          : "Без предоплаты"}
                      </p>
                      <small>
                        Бесплатная отмена за {s.cancel_hours} ч до начала. Позже решение принимает
                        администратор.
                      </small>
                      {v.rules && <p>{v.rules}</p>}
                      {s.rules && s.rules !== v.rules && <p>{s.rules}</p>}
                    </>
                  )}
                  <button disabled={!day} className="fb-action">
                    Проверить время и цену
                  </button>
                </form>
              </div>
              {preview && (
                <section className="fb-panel" aria-live="polite">
                  <button type="button" className="btn secondary" onClick={reset}>
                    Изменить время
                  </button>
                  <h2>
                    Доступно {ok.length} из {rows.length}
                  </h2>
                  {rows.map((r, i) => (
                    <div className="fb cm-offer" key={i}>
                      <b>
                        {when(r.start, v.zone)} – {clock(r.end, v.zone)}
                      </b>
                      {r.conflict ? (
                        <p className="vn-warning">{r.conflict}</p>
                      ) : (
                        <>
                          {r.parts.map((part, i) => (
                            <small key={i}>
                              {part.minutes} мин × {money(part.rate)}/ч
                            </small>
                          ))}
                          <b>
                            {money(r.amount)} {r.before != null && " · разница " + money(r.amount - r.before)}
                          </b>
                          {!!r.due && <p>Для подтверждения · {money(r.due)}</p>}
                        </>
                      )}
                    </div>
                  ))}
                  {conflict && !!ok.length && !move && (
                    <label className="fb-check">
                      <input
                        type="checkbox"
                        checked={partial}
                        onChange={(e) => setPartial(e.target.checked)}
                      />
                      Бронировать только свободные даты
                    </label>
                  )}
                  {conflict && move && <p>Прежняя бронь сохранена. Выберите другое время.</p>}
                  {!!ok.length && (!conflict || partial) && (
                    <>
                      {kind === "self" && !move && (
                        <small>Администратор объекта увидит имя из профиля и ваш комментарий.</small>
                      )}
                      <b>Всего · {money(ok.reduce((n, r) => n + r.amount, 0))}</b>
                      <button
                        className="fb-action"
                        onClick={async () => {
                          const result = await run("/reserve", {
                            plan: preview.plan,
                            quote: preview.offer.quote,
                            partial,
                          });
                          reset();
                          if (result) done(true);
                        }}
                      >
                        {move
                          ? "Подтвердить перенос"
                          : kind === "block"
                            ? "Закрыть время"
                            : s.manual && !data.manage
                              ? "Отправить заявку"
                              : "Забронировать"}
                      </button>
                    </>
                  )}
                </section>
              )}
            </fieldset>
          </div>
        </ModalSheet>
      )}</Presence>
    </>
  );
}
