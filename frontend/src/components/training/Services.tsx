import { useState } from "react";
import { Link, useLocation } from "react-router-dom";
import { date, stamp, val, local } from "../community/shared";
import { cash } from "../venues/shared";
import type { Category, Offer, Order, Provider } from "../../types/training";
import {
  Booking,
  Clubs,
  Feedback,
  Finance,
  Tariff,
  categories,
  form,
  price,
  rental,
  verified,
  type Act,
  type Props,
} from "./shared";

function Bio({ profile: p }: { profile: Provider }) {
  return (
    <div className="cm-offer fb">
      <strong>
        {p.name} · {p.city}
      </strong>
      {p.description && <p>{p.description}</p>}
      {p.experience && <small>Опыт · {p.experience}</small>}
      {p.qualification && <small>Со слов исполнителя · {p.qualification}</small>}
    </div>
  );
}
function Editor({ data, run, row }: Props & { row?: Offer }) {
  const [times, setTimes] = useState(() => row?.starts.filter((x) => x > Date.now()).map(local) || []);
  const [time, setTime] = useState("");
  const [club, setClub] = useState(row?.club || "");
  return (
    <form
      className="fb"
      onSubmit={async (e) => {
        const el = e.currentTarget,
          f = form(e);
        const starts = Array.from(new Set([...times, ...(time ? [time] : [])])).map((x) =>
          new Date(x).getTime(),
        );
        if (
          await run("/offers", {
            id: row?.id,
            revision: row?.revision,
            category: val(f, "category"),
            title: val(f, "title"),
            description: val(f, "description"),
            city: val(f, "city"),
            place: val(f, "place"),
            duration: Number(f.get("duration")),
            price: cash(f.get("price")),
            field_required: f.has("field"),
            club: val(f, "club") || null,
            starts,
          })
        ) {
          if (!row) {
            el.reset();
            setTimes([]);
            setTime("");
            setClub("");
          }
        }
      }}
    >
      <label>
        Категория
        <select name="category" defaultValue={row?.category || "partner"} required>
          {Object.entries(categories).map(([id, title]) => {
            const restricted = verified.includes(id as Category) && !(data.checks[id]?.until > Date.now());
            return (
              <option key={id} value={id} disabled={restricted}>
                {title}
                {restricted ? " · нужна проверка" : ""}
              </option>
            );
          })}
        </select>
      </label>
      <label>
        Название
        <input name="title" required maxLength={64} defaultValue={row?.title} />
      </label>
      <label>
        Формат и условия
        <textarea name="description" required maxLength={600} defaultValue={row?.description} />
      </label>
      <div className="fb-inputs">
        <label>
          Город
          <input name="city" required maxLength={64} defaultValue={row?.city || data.profile?.city} />
        </label>
        <label>
          Место
          <input name="place" required maxLength={64} defaultValue={row?.place} />
        </label>
        <label>
          Длительность, мин
          <input
            type="number"
            required
            name="duration"
            min={15}
            max={480}
            defaultValue={row?.duration || 60}
          />
        </label>
        <label>
          За заказ, ₴<Tariff value={row?.price} />
        </label>
      </div>
      <label className="fb-check">
        <input type="checkbox" name="field" defaultChecked={row?.field_required} />
        Заказчику нужна подтверждённая бронь поля
      </label>
      <div
        onChange={(e) => {
          if (e.target instanceof HTMLSelectElement) setClub(e.target.value);
        }}
      >
        <Clubs data={data} club={row?.club} />
      </div>
      {!club && data.wide && <small>Предложение и профиль исполнителя будут видны также гостям сайта.</small>}
      <label>
        Свободное время · {Intl.DateTimeFormat().resolvedOptions().timeZone}
        <input
          type="datetime-local"
          value={time}
          required={!times.length}
          onChange={(e) => setTime(e.target.value)}
        />
      </label>
      <button
        className="btn secondary"
        type="button"
        disabled={!time || times.length >= 100}
        onClick={() => {
          setTimes(Array.from(new Set([...times, time])).sort());
          setTime("");
        }}
      >
        Добавить время
      </button>
      {times.map((t) => (
        <div className="cm-row" key={t}>
          {date(t)}
          <button
            type="button"
            className="btn secondary"
            onClick={() => setTimes(times.filter((x) => t !== x))}
          >
            Убрать
          </button>
        </div>
      ))}
      <button className="fb-action">{row ? "Обновить и опубликовать" : "Опубликовать услугу"}</button>
    </form>
  );
}

export function Studio({ data, run }: Props) {
  const p = data.profile;
  return (
    <>
      <section className="fb-panel fb">
        <h2>Профиль исполнителя</h2>
        <small>
          Эти сведения видны вместе с предложением. Не указывайте личные контакты и номера документов.
        </small>
        <form
          className="fb"
          key={p ? "saved" : "new"}
          onSubmit={(e) => {
            const f = form(e);
            void run("/profile", {
              name: val(f, "name"),
              city: val(f, "city"),
              description: val(f, "description"),
              experience: val(f, "experience"),
              qualification: val(f, "qualification"),
            });
          }}
        >
          <div className="fb-inputs">
            <label>
              Публичное имя
              <input name="name" required maxLength={64} defaultValue={p?.name} />
            </label>
            <label>
              Город
              <input name="city" required maxLength={64} defaultValue={p?.city} />
            </label>
          </div>
          <label>
            Специализация
            <textarea name="description" required maxLength={600} defaultValue={p?.description} />
          </label>
          <label>
            Опыт
            <textarea name="experience" required maxLength={600} defaultValue={p?.experience} />
          </label>
          <label>
            Образование и квалификация
            <textarea name="qualification" maxLength={600} defaultValue={p?.qualification} />
          </label>
          <button className="fb-action">Сохранить профиль</button>
        </form>
      </section>
      {p && (
        <>
          <section className="fb-panel fb">
            <h2>Подтверждение квалификации</h2>
            {verified.map((key) => {
              const c = data.checks[key];
              return (
                <details key={key}>
                  <summary>
                    {categories[key]} ·{" "}
                    {c?.pending
                      ? "На проверке"
                      : c?.until > Date.now()
                        ? "До " + date(c.until)
                        : "Не подтверждено"}
                  </summary>
                  {c?.note && <p>{c.note}</p>}
                  {!c?.pending && (
                    <form
                      className="fb"
                      onSubmit={(e) => {
                        const f = form(e);
                        void run("/credentials", { category: key, proof: val(f, "proof") });
                      }}
                    >
                      <label>
                        Сведения для проверки администратором
                        <textarea
                          name="proof"
                          required
                          minLength={3}
                          maxLength={700}
                          placeholder="Кем и когда выдана лицензия, как проверить её в реестре"
                        />
                      </label>
                      <small>Заявка закрыта. Не прикладывайте данные паспорта.</small>
                      <button className="btn secondary">Отправить на проверку</button>
                    </form>
                  )}
                </details>
              );
            })}
          </section>
          <section className="fb-panel fb">
            <h2>Мои услуги</h2>
            <details>
              <summary>+ Добавить услугу</summary>
              <Editor data={data} run={run} />
            </details>
            {data.offers
              .filter((x) => x.mine)
              .map((x) => (
                <details key={x.id}>
                  <summary>
                    {x.title} · {!x.active ? "Архив" : x.valid ? "Опубликована" : "Нужна проверка"}
                  </summary>
                  <Editor data={data} row={x} key={x.revision} run={run} />
                  {x.active && (
                    <button
                      className="btn secondary"
                      onClick={() => void run("/offers/" + x.id + "/archive", {})}
                    >
                      Убрать в архив
                    </button>
                  )}
                </details>
              ))}
          </section>
        </>
      )}
    </>
  );
}

export function Listing({ row, request }: { row: Offer; request?: (t: number) => void }) {
  const { search } = useLocation();
  const [chosen, choose] = useState<number>();
  const valid = chosen !== undefined && row.slots.includes(chosen);
  return (
    <article className="fb-panel fb">
      <div className="cm-row">
        <span className="cm-badge">{categories[row.category]}</span>
        {row.verified && <b>Квалификация подтверждена</b>}
      </div>
      <h2>{row.title}</h2>
      <span>
        {row.city} · {row.place}
      </span>
      <p>{row.description}</p>
      <Bio profile={row.provider} />
      <Feedback row={row} />
      <strong>
        {price(row.price)} · {row.duration} мин
      </strong>
      {row.field_required && <small>Бронь поля оформляется отдельно до подтверждения заказа.</small>}
      {row.mine ? (
        <Link className="fb-action" to="/training?tab=studio">
          Управление услугой
        </Link>
      ) : !row.slots.length ? (
        <small>Свободного времени пока нет</small>
      ) : (
        <>
          <b>Свободное время</b>
          <small>Ваш часовой пояс · {Intl.DateTimeFormat().resolvedOptions().timeZone}</small>
          <div className="tr-slots">
            {row.slots.map((t) =>
              request ? (
                <button type="button" key={t} aria-pressed={chosen === t} onClick={() => choose(t)}>
                  {date(t)}
                </button>
              ) : (
                <span key={t}>{date(t)}</span>
              ),
            )}
          </div>
          {request ? (
            <>
              {chosen !== undefined && !valid && (
                <p role="alert">Это время уже недоступно. Выберите другое.</p>
              )}
              <small>После принятия заявки у вас будет до 30 минут для подтверждения.</small>
              <button className="fb-action" disabled={!valid} onClick={() => valid && request(chosen)}>
                Отправить заявку
              </button>
            </>
          ) : (
            <Link className="fb-action" to={"/login?next=" + encodeURIComponent("/training" + search)}>
              Войти для заказа
            </Link>
          )}
        </>
      )}
    </article>
  );
}

export const status = {
  requested: "Заявка",
  held: "Время удерживается",
  confirmed: "Подтверждён",
  performed: "Ждёт подтверждения выполнения",
  completed: "Завершён",
  cancelled: "Отменён",
  expired: "Срок истёк",
  disputed: "Открыт спор",
  rejected: "Отклонён",
};
const events: Record<string, string> = {
  ...status,
  request: "Заявка отправлена",
  confirm: "Заказ подтверждён",
  accept: "Заявка принята",
  reject: "Отказ",
  cancel: "Отмена",
  complete: "Выполнение подтверждено",
  dispute: "Начало спора",
  resolve_completed: "Спор решён, заказ завершён",
  resolve_cancelled: "Спор решён, заказ отменён",
  review: "Отзыв",
  paid: "Оплата",
  refunded: "Возврат",
};

export function OrderCard({ row, data, run }: Props & { row: Order }) {
  const { mine, admin, state, terms } = row;
  const client = !mine && !admin;
  const act: Act = (action, extra) =>
    run("/" + row.owner + "/orders/" + row.id, { action, revision: row.revision, ...extra });
  return (
    <article className="fb-panel fb">
      <div className="cm-row">
        <span className="cm-badge">{status[state]}</span>
        <small>№ {row.id.slice(-6)}</small>
      </div>
      <h2>{terms.title}</h2>
      <b>
        {date(row.start)} · {terms.duration} мин · {price(terms.price)}
      </b>
      <span>
        {terms.city} · {terms.place}
      </span>
      <span>
        {categories[terms.category]} · {row.provider.name}
      </span>
      {!client && <span>Заказчик · {row.customer}</span>}
      <p>{terms.description}</p>
      {!row.valid && <small>Подтверждение квалификации истекло</small>}
      {row.field_booked ? (
        <small>Поле забронировано отдельно</small>
      ) : (
        terms.field_required && <small>Заказчик подтверждает бронь поля</small>
      )}
      <details>
        <summary>История заказа</summary>
        {row.history.map((x, i) => (
          <p key={i}>
            {date(x.at)} · {events[x.action] || x.action} {x.note}
          </p>
        ))}
      </details>
      {state === "requested" && mine && (
        <div className="cm-row">
          <button className="fb-action" onClick={() => void act("accept")}>
            Принять на 30 минут
          </button>
          <button className="btn secondary" onClick={() => void act("reject")}>
            Отклонить
          </button>
        </div>
      )}
      {state === "held" && (
        <>
          <b>Подтвердить до {date(row.until)}</b>
          {client && (
            <form
              className="fb"
              onSubmit={(e) => {
                const f = form(e);
                void act("confirm", { rental: rental(data, f) });
              }}
            >
              <Booking data={data} start={row.start} end={row.end} required={terms.field_required} />
              <button className="fb-action">Подтвердить заказ</button>
            </form>
          )}
        </>
      )}
      {((state === "requested" && client) || state === "held" || state === "confirmed") &&
        row.start > Date.now() && (
          <details>
            <summary>Отменить заказ</summary>
            <p>Аренда останется в силе. Возврат оформляется отдельно.</p>
            <button className="btn secondary" onClick={() => void act("cancel")}>
              Подтвердить отмену
            </button>
          </details>
        )}
      {state === "confirmed" && mine && row.end <= Date.now() && (
        <button className="fb-action" onClick={() => void act("performed")}>
          Услуга оказана
        </button>
      )}
      {state === "performed" && (
        <>
          <small>Если спора нет, заказ закроется автоматически {date(row.deadline)}</small>
          {client && (
            <button className="fb-action" onClick={() => void act("complete")}>
              Подтверждаю выполнение
            </button>
          )}
        </>
      )}
      {(state === "confirmed" || state === "performed") && (
        <details>
          <summary>Открыть спор</summary>
          <form
            className="fb"
            onSubmit={(e) => {
              const f = form(e);
              void act("dispute", { note: val(f, "note") });
            }}
          >
            <label>
              Что произошло
              <textarea required name="note" maxLength={600} />
            </label>
            <button className="btn secondary">Передать администратору</button>
          </form>
        </details>
      )}
      {state === "disputed" && <small>Расчёты приостановлены до решения администратора.</small>}
      {admin && (
        <form
          className="fb"
          onSubmit={(e) => {
            const f = form(e);
            void act(val(f, "decision"), { note: val(f, "note") });
          }}
        >
          <label>
            Решение
            <select required name="decision" defaultValue="">
              <option value="" disabled>
                Выберите итог
              </option>
              <option value="resolve_cancelled">Отменить заказ</option>
              <option value="resolve_completed" disabled={row.end > Date.now()}>
                Признать выполненным
              </option>
            </select>
          </label>
          <label>
            Обоснование
            <textarea name="note" required maxLength={600} />
          </label>
          <button className="fb-action">Закрыть спор</button>
        </form>
      )}
      <Finance
        kind="order"
        bill={row.bill}
        item={row}
        run={mine && ["confirmed", "performed", "completed", "cancelled"].includes(state) ? run : undefined}
        refundOnly={state === "cancelled"}
      />
      {state === "completed" && client && !row.reviewed && <Feedback row={{}} act={act} />}
    </article>
  );
}

export function Moderation({ data, run }: Props) {
  const disputes = data.orders.filter((x) => x.admin);
  const [decisions, choose] = useState<Record<string, string>>({});
  return (
    <>
      {!disputes.length && !data.requests.length && <p>Нет открытых споров и заявок на проверку</p>}
      {disputes.map((x) => (
        <OrderCard key={x.id} row={x} data={data} run={run} />
      ))}
      {data.requests.map((x) => (
        <section className="fb-panel fb" key={x.id}>
          <h2>
            {categories[x.category]} · {date(x.at)}
          </h2>
          <Bio profile={x.profile} />
          <p>{x.proof}</p>
          <form
            className="fb"
            onSubmit={(e) => {
              const f = form(e);
              void run("/" + x.owner + "/verify", {
                request: x.id,
                category: x.category,
                until: val(f, "until") ? stamp(f, "until") : null,
                note: val(f, "note"),
              });
            }}
          >
            <label>
              Решение
              <select
                required
                value={decisions[x.id] || ""}
                onChange={(e) => choose({ ...decisions, [x.id]: e.target.value })}
              >
                <option disabled value="">
                  Выберите решение
                </option>
                <option value="approve">Подтвердить квалификацию</option>
                <option value="decline">Отклонить заявку</option>
              </select>
            </label>
            <label>
              Обоснование
              <textarea name="note" required maxLength={600} />
            </label>
            {decisions[x.id] === "approve" && (
              <label>
                Подтвердить до
                <input name="until" type="datetime-local" required />
              </label>
            )}
            <button className="fb-action">Отправить решение</button>
          </form>
        </section>
      ))}
    </>
  );
}
