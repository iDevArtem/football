import { useState } from "react";
import type { Exercise, Lesson } from "../../types/training";
import { local, val } from "../community/shared";
import { when } from "../venues/shared";
import {
  Account,
  Booking,
  Feedback,
  Finance,
  categories,
  formats,
  form,
  price,
  rental,
  type Act,
  type Props,
} from "./shared";

function program(f: FormData) {
  return f.getAll("exercise").map((name, i) => ({
    name: String(name).trim(),
    minutes: Number(f.getAll("minutes")[i]),
    goal: String(f.getAll("goal")[i]).trim(),
    equipment: String(f.getAll("equipment")[i]).trim(),
  }));
}

function Exercises({ initial = [] }: { initial?: Exercise[] }) {
  const [rows, set] = useState(() => initial.map((value, id) => ({ value, id })));
  const minutes = rows.reduce((sum, x) => sum + x.value.minutes, 0);
  return (
    <>
      <div className="cm-row">
        <b>Программа · {minutes} мин</b>
        <button
          type="button"
          className="btn secondary"
          disabled={rows.length >= 30}
          onClick={() =>
            set([
              ...rows,
              {
                id: (rows[rows.length - 1]?.id ?? 0) + 1,
                value: { name: "", goal: "", equipment: "", minutes: 10 },
              },
            ])
          }
        >
          + Упражнение
        </button>
      </div>
      {rows.map(({ value: x, id }, i) => (
        <div key={id} className="cm-offer fb">
          <label>
            {i + 1}. Упражнение
            <input name="exercise" required maxLength={64} defaultValue={x.name} />
          </label>
          <label>
            Минуты
            <input
              name="minutes"
              type="number"
              required
              min={1}
              max={480}
              value={x.minutes || ""}
              onChange={(e) =>
                set(
                  rows.map((r) =>
                    r.id === id ? { id, value: { ...x, minutes: Number(e.target.value) } } : r,
                  ),
                )
              }
            />
          </label>
          <label>
            Цель
            <input name="goal" maxLength={600} defaultValue={x.goal} />
          </label>
          <label>
            Инвентарь
            <input name="equipment" maxLength={600} defaultValue={x.equipment} />
          </label>
          <button
            type="button"
            className="btn secondary"
            onClick={() => set(rows.filter((r) => r.id !== id))}
          >
            Убрать упражнение
          </button>
        </div>
      ))}
    </>
  );
}

function Future() {
  return (
    <label className="fb-check">
      <input type="checkbox" name="future" />
      Также следующие даты серии
    </label>
  );
}

type ManageProps = Props & { row: Lesson; act: Act };
function Manage({ row, data, act }: ManageProps) {
  const [start, set] = useState(row.start);
  const open = row.state === "open",
    draft = row.state === "draft",
    future = row.start > Date.now();
  return (
    <>
      {draft && (
        <form
          className="fb"
          onSubmit={(e) => {
            const f = form(e);
            void act("publish", { rental: rental(data, f) });
          }}
        >
          <Booking data={data} start={row.start} end={row.end} />
          <button className="fb-action">Опубликовать эту дату</button>
          {data.lessons.some(
            (x) => x.series === row.series && x.start > row.start && x.state === "draft",
          ) && (
            <button
              className="btn secondary"
              type="button"
              onClick={() => void act("publish", { future: true })}
            >
              Опубликовать все оставшиеся черновики без аренды
            </button>
          )}
        </form>
      )}
      {(draft || open) && future && (
        <>
          <details>
            <summary>Перенести занятие</summary>
            <form
              className="fb"
              onSubmit={(e) => {
                const f = form(e);
                void act("move", { start, place: val(f, "place"), rental: rental(data, f) });
              }}
            >
              <label>
                Начало в вашем часовом поясе
                <input
                  type="datetime-local"
                  required
                  defaultValue={local(row.start)}
                  onChange={(e) => set(new Date(e.target.value).getTime())}
                />
              </label>
              <label>
                Место
                <input name="place" required maxLength={64} defaultValue={row.place} />
              </label>
              {open && (
                <Booking
                  data={data}
                  start={start}
                  end={start + row.duration * 60000}
                  selected={row.rental?.booking}
                />
              )}
              <button className="btn secondary">Сохранить перенос</button>
            </form>
          </details>
          <details>
            <summary>Изменить программу</summary>
            <form
              className="fb"
              onSubmit={(e) => {
                const f = form(e);
                void act("program", { exercises: program(f), future: f.has("future") });
              }}
            >
              <Exercises initial={row.exercises} />
              <Future />
              <button className="btn secondary">Сохранить программу</button>
            </form>
          </details>
        </>
      )}
      {open && future && (
        <details>
          <summary>Приглашения ({row.invites?.length})</summary>
          <small>Игрок должен разрешить приглашения в сообществе.</small>
          <form
            className="fb"
            onSubmit={async (e) => {
              const el = e.currentTarget;
              const f = form(e);
              if (await act("invite", { player: val(f, "player") })) el.reset();
            }}
          >
            <Account label="Кого пригласить" />
            <button className="btn secondary">Пригласить</button>
          </form>
          {row.invites?.map((p) => (
            <div className="cm-row" key={p.id}>
              {p.name}
              <button className="btn secondary" onClick={() => void act("withdraw_invite", { player: p.id })}>
                Отозвать
              </button>
            </div>
          ))}
        </details>
      )}
      {open && !future && (
        <button className="fb-action" onClick={() => void act("start")}>
          Начать тренировку
        </button>
      )}
      {row.state === "running" && (
        <button
          className="fb-action"
          disabled={row.players?.some((x) => x.state === "main" && x.present == null)}
          onClick={() => void act("finish")}
        >
          Завершить и списать посещения
        </button>
      )}
      {(draft || open || row.state === "running") && (
        <details>
          <summary>Отменить тренировку</summary>
          <form
            className="fb"
            onSubmit={(e) => {
              const f = form(e);
              void act("cancel", { future: f.has("future") });
            }}
          >
            {row.state !== "running" && <Future />}
            <small>Аренду и возвраты нужно оформить отдельно.</small>
            <button className="btn secondary">Подтвердить отмену</button>
          </form>
        </details>
      )}
    </>
  );
}

export const statuses = {
  open: "Идёт запись",
  draft: "Черновик",
  running: "На поле",
  finished: "Завершена",
  cancelled: "Отменена",
};
export const states = { main: "В составе", reserve: "Резерв", left: "Запись отменена" };
function Roster({ row, act, run }: ManageProps) {
  return (
    <>
      {row.players?.map((p) => (
        <section key={p.entry} className="cm-offer fb">
          <b>
            {p.name} · {states[p.state]} {p.manual && p.state === "reserve" ? "вручную" : ""}
          </b>
          <small>
            Код записи · {p.entry.slice(-6)}
          </small>
          {row.state === "open" && row.start > Date.now() && p.state !== "left" && (
            <button
              className="btn secondary"
              onClick={() => void act(p.state === "reserve" ? "promote" : "reserve", { player: p.entry })}
            >
              {p.state === "reserve" ? "В основной состав" : "В ручной резерв"}
            </button>
          )}
          {row.state === "running" && p.state === "main" && (
            <div className="cm-row">
              {[true, false].map((present) => (
                <button
                  className="btn secondary"
                  key={String(present)}
                  aria-pressed={p.present === present}
                  onClick={() => void act("attendance", { player: p.entry, present })}
                >
                  {present ? "Пришёл" : "Не пришёл"}
                </button>
              ))}
            </div>
          )}
          {row.state === "finished" && p.state === "main" && (
            <small>{p.present ? "Был на тренировке" : "Неявка"}</small>
          )}
          {row.state === "finished" && row.coach && p.present && (
            <form
              className="fb"
              onSubmit={(e) => {
                const f = form(e);
                void act("recommend", { player: p.entry, note: val(f, "note") });
              }}
            >
              <label>
                Личная рекомендация
                <textarea name="note" required maxLength={600} defaultValue={p.advice} />
              </label>
              <button className="btn secondary">Сохранить для игрока</button>
            </form>
          )}
          <Finance
            kind="lesson"
            bill={p.bill}
            item={row}
            player={p.entry}
            run={run}
            refundOnly={row.state === "cancelled" || p.state !== "main"}
          />
        </section>
      ))}
    </>
  );
}

export function LessonCard({ row, data, run, expanded }: Props & { row: Lesson; expanded?: boolean }) {
  const act: Act = (action, extra) =>
    run("/" + row.owner + "/lessons/" + row.id, { action, revision: row.revision, ...extra });
  const my = row.my,
    joined = my && my.state !== "left";
  const props = { row, act, run, data };
  return (
    <article className="fb-panel fb">
      <div className="cm-row">
        <span className="cm-badge">{statuses[row.state]}</span>
        {row.invited && !joined && <b>Вас пригласили</b>}
        <small>
          {formats[row.format]}
          {row.private ? " · По приглашению" : ""}
        </small>
      </div>
      <h2>{row.title}</h2>
      <b>
        {when(row.start, row.zone)} · {row.duration} мин
      </b>
      <small>
        {row.zone} · {row.city} · {row.place}
        {row.rental ? " · Поле забронировано" : ""}
      </small>
      <span>
        {row.host} · {row.coach ? categories[row.coach] : "Без тренера"}
      </span>
      {!row.valid && <small>Срок подтверждения квалификации истёк</small>}
      <div className="cm-row">
        <strong>{price(row.price)}</strong>
        <span>
          Мест {row.count}/{row.capacity} · Резерв {row.reserve}
        </span>
      </div>
      {row.exercises.length > 0 && (
        <details>
          <summary>Программа занятия</summary>
          {row.exercises.map((x, i) => (
            <div key={i}>
              <b>
                {i + 1}. {x.name} · {x.minutes} мин
              </b>
              {x.goal && <p>{x.goal}</p>}
              {x.equipment && <small>Инвентарь · {x.equipment}</small>}
            </div>
          ))}
        </details>
      )}
      {my && (
        <>
          <b>
            {states[my.state]} {row.position && "№" + row.position}{" "}
            {my.manual && my.state === "reserve" ? "· вручную" : ""}
          </b>
          <small>Код записи · {my.entry.slice(-6)}</small>
          {row.state === "finished" && my.state === "main" && (
            <p>{my.present ? "Вы были на тренировке" : "Отмечена неявка"}</p>
          )}
          {my.advice && (
            <div className="cm-offer">
              <b>Рекомендация тренера</b>
              <p>{my.advice}</p>
            </div>
          )}
          <Finance kind="lesson" bill={my.bill} item={row} />
          {joined && row.state === "open" && row.start > Date.now() && (
            <button className="btn secondary" onClick={() => void act("leave")}>
              Отменить запись
            </button>
          )}
        </>
      )}
      {row.can_join && !joined && (
        <button className="fb-action" onClick={() => void act("join")}>
          {row.count >= row.capacity ? "Встать в резерв" : "Записаться"}
        </button>
      )}
      {row.mine && (
        <details open={expanded || row.state === "running"}>
          <summary>Управление и участники</summary>
          <div className="fb">
            <Manage {...props} />
            <Roster {...props} />
          </div>
        </details>
      )}
      <Feedback row={row} act={row.state === "finished" && my?.present && !row.reviewed ? act : undefined} />
    </article>
  );
}
