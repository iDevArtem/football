import { Presence } from "../ui/Presence";
import { useState } from "react";
import { ChevronRight } from "lucide-react";
import { ModalSheet } from "../ui/ModalSheet";
import { Link } from "react-router-dom";
import { useGameData } from "../../hooks/useGameData";
import type { GameSummary } from "../../types/domain";
import type { Booking } from "../../types/venues";
import { gameRental } from "../create-game/draft";
import { cash, clock, dateKey, money, shift, text, when, type Props } from "./shared";

const labels: Record<string, string> = {
  requested: "Заявка",
  held: "Ожидаем предоплату",
  confirmed: "Подтверждено",
  block: "Время закрыто",
  expired: "Срок вышел",
  rejected: "Отказ",
  cancelled: "Отменено",
  completed: "Посещение завершено",
  approve: "Одобрить",
  reject: "Отклонить",
  keep: "Отклонить отмену",
  complete: "Подтвердить посещение",
  refund: "Возврат",
  pay: "Поступление",
  cancel: "Отмена",
  review: "Отзыв",
  publish: "Опубликовать",
  hide: "Скрыть",
  link: "Связать игру",
  unlink: "Отвязать игру",
  move: "Перенос",
  create: "Создание",
  pending: "На проверке",
};
interface DeskProps extends Props {
  initialBooking?: string;
  busy: boolean;
  error: string;
  clearError: () => void;
  move: (b: Booking) => void;
}
function Ticket({ data, run, b, move, games }: DeskProps & { b: Booking; games: GameSummary[] }) {
  const rental = !data.manage && gameRental(data, b);
  const zone = data.venue.zone,
    s = data.spaces[b.space],
    net = b.paid - b.refunded;
  const { state } = b;
  const open = ["requested", "held", "confirmed", "block"].includes(state);
  const late = state === "confirmed" && Date.now() > b.start - b.cancel_hours * 3600000;
  const linked = games.find((g) => g.id === b.game);
  const compatible = games.filter(
    (g) => g.is_owner && Date.parse(g.start_at) === b.start && g.duration_minutes * 60000 === b.end - b.start,
  );
  const action = (action: string, params: object = {}) =>
    run("/bookings/" + b.id, { action, revision: b.revision, ...params });
  const button = (name: string) => (
    <button className="btn secondary" onClick={() => void action(name)}>
      {labels[name]}
    </button>
  );
  return (
    <article className="fb-panel">
      <div className="cm-row">
        <span className="cm-badge">{b.cancel_requested ? "Запрос отмены" : labels[state]}</span>
        <b>{s?.name ?? "Архивная площадка"}</b>
      </div>
      <h2>
        {when(b.start, zone)} – {clock(b.end, zone)}
      </h2>
      {data.manage && state !== "block" && (
        <b>
          {data.clients[b.owner]?.name ?? "Клиент"} {b.mine ? "· моя бронь" : ""}
        </b>
      )}
      {b.note && <p>{b.note}</p>}
      {state !== "block" && (
        <>
          <div className="fb-outcomes">
            <span>
              <b>{money(b.amount)}</b>Цена
            </span>
            <span>
              <b>{money(b.paid)}</b>Оплата
            </span>
            <span>
              <b>{money(b.refunded)}</b>Возврат
            </span>
          </div>
          {state === "held" && (
            <p>
              До {when(b.until, zone)} нужно внести ещё {money(b.due - net)}. Свяжитесь с администратором ·{" "}
              {data.venue.contact || data.venue.name}
            </p>
          )}
          {state === "requested" && <p>Время свободно до одобрения заявки.</p>}
          {(state === "cancelled" || state === "expired") && net > 0 && (
            <p className="vn-warning">
              Остаток для сверки · {money(net)}. Возврат согласуется с администратором.
            </p>
          )}
          {state === "confirmed" && (
            <b>
              {net > b.amount
                ? "Переплата · " + money(net - b.amount)
                : "Осталось оплатить · " + money(b.amount - net)}
            </b>
          )}
          <details>
            <summary>Условия на момент заказа</summary>
            <p>{b.address}</p>
            {b.parts.map((p, i) => (
              <p key={i}>
                {p.minutes} мин × {money(p.rate)}/ч
              </p>
            ))}
            <p>
              Предоплата · {money(b.due)}. Бесплатная отмена за {b.cancel_hours} ч.
            </p>
            <p>{b.rules}</p>
          </details>
        </>
      )}
      {data.manage && (
        <>
          {state === "requested" && (
            <div className="cm-row">
              {s && button("approve")}
              {button("reject")}
            </div>
          )}
          {b.cancel_requested && button("keep")}
          {state === "confirmed" && b.end <= Date.now() && !b.cancel_requested && button("complete")}
          {["confirmed", "completed", "held", "cancelled", "expired"].includes(state) &&
            (b.amount > 0 || net > 0) && (
              <details>
                <summary>Отметить оплату или возврат</summary>
                <form
                  className="fb"
                  onSubmit={async (e) => {
                    e.preventDefault();
                    const form = e.currentTarget;
                    const f = new FormData(form);
                    if (
                      await action(text(f, "type"), {
                        amount: cash(f.get("amount")),
                        note: text(f, "note"),
                      })
                    )
                      form.reset();
                  }}
                >
                  <small>Только учёт уже проведённой операции. Деньги не переводятся.</small>
                  <label>
                    Операция
                    <select name="type">
                      {net < b.amount && <option value="pay">Получено</option>}
                      {net > 0 && <option value="refund">Возвращено</option>}
                    </select>
                  </label>
                  <label>
                    Сумма, ₴<input name="amount" type="number" min="0.01" step="0.01" required />
                  </label>
                  <label>
                    Комментарий
                    <input name="note" maxLength={500} />
                  </label>
                  <button className="btn secondary">Записать операцию</button>
                </form>
              </details>
            )}
          <details>
            <summary>История действий</summary>
            {b.history.map((h, i) => (
              <p key={i}>
                {when(h.at, zone)} · {labels[h.action]} {h.amount ? money(h.amount) : ""}{" "}
                {h.previous?.start ? "с " + when(h.previous.start, zone) : ""} {h.note} · …{h.by.slice(-6)}
              </p>
            ))}
          </details>
        </>
      )}
      {data.manage && b.mine && (
        <Link className="fb-action" to={`/venues/${data.id}?tab=bookings&player=1&booking=${b.id}`}>
          Открыть личную бронь
        </Link>
      )}
      {!data.manage && b.mine && b.game && (
        <>
          <Link className="fb-action" to={"/cabinet/games/" + b.game}>
            Открыть связанную игру
          </Link>
          {(!linked ||
            Date.parse(linked.start_at) !== b.start ||
            linked.duration_minutes * 60000 !== b.end - b.start) && (
            <small>Проверьте статус и время игры. Изменения аренды и встречи оформляются отдельно.</small>
          )}
          {state === "confirmed" && button("unlink")}
        </>
      )}
      {rental && (
        <div className="fb">
          <Link className="fb-action" to="/games/new" state={{ rental }}>
            Создать игру
          </Link>
          <small>Подставим поле и время. Связь с бронью можно подтвердить в форме игры.</small>
        </div>
      )}
      {!data.manage && s && b.mine && state === "confirmed" && !b.game && b.start > Date.now() && (
        <details>
          <summary>Связать с игрой</summary>
          <small>
            Можно выбрать свою игру с тем же временем и длительностью. Убедитесь, что поле совпадает. Отмена
            игры не отменяет аренду.
          </small>
          {compatible.map((g) => (
            <button className="btn secondary" key={g.id} onClick={() => void action("link", { game: g.id })}>
              {g.title} · {g.location?.title || "Без названия поля"}
            </button>
          ))}
          {!compatible.length && <p>Нет подходящих игр.</p>}
        </details>
      )}
      {open && (b.start > Date.now() || data.manage) && (
        <>
          {s &&
            state === "confirmed" &&
            !b.cancel_requested &&
            b.start > Date.now() &&
            (data.manage || (!late && !s.manual)) && (
              <button className="btn secondary" onClick={() => move(b)}>
                Перенести
              </button>
            )}
          {(!b.cancel_requested || data.manage) && (
            <details>
              <summary>
                {state === "block"
                  ? "Открыть время"
                  : b.cancel_requested
                    ? "Одобрить отмену"
                    : late && !data.manage
                      ? "Запросить отмену"
                      : "Отменить бронь"}
              </summary>
              <form
                className="fb"
                onSubmit={(e) => {
                  e.preventDefault();
                  const f = new FormData(e.currentTarget);
                  void action("cancel", { future: f.has("future"), note: text(f, "note") });
                }}
              >
                <small>
                  Связанная игра и платежи останутся без изменений. После срока бесплатной отмены нужно
                  решение администратора.
                </small>
                <label>
                  Причина
                  <input name="note" maxLength={500} />
                </label>
                {data.bookings.some((o) => o.series === b.series && o.start > b.start) && (
                  <label className="fb-check">
                    <input type="checkbox" name="future" />
                    Также отменить следующие даты серии
                  </label>
                )}
                <button className="btn secondary">Подтвердить</button>
              </form>
            </details>
          )}
        </>
      )}
      {!data.manage && s && b.mine && state === "completed" && !b.review && (
        <form
          className="fb"
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            void action("review", { stars: Number(f.get("stars")), note: text(f, "note") });
          }}
        >
          <label>
            Оценка посещения
            <select name="stars">
              {[5, 4, 3, 2, 1].map((n) => (
                <option key={n} value={n}>
                  {n} ★
                </option>
              ))}
            </select>
          </label>
          <label>
            Отзыв без контактов
            <textarea name="note" required maxLength={500} />
          </label>
          <button className="btn secondary">На модерацию</button>
        </form>
      )}
      {b.review && (
        <>
          <p>
            {b.review.stars} ★ · {b.review.text} ·{" "}
            {b.review.state === "publish"
              ? "Опубликован"
              : b.review.state === "hide"
                ? "Скрыт"
                : "На проверке"}
          </p>
          {s && data.admin && !b.mine && (
            <div className="cm-row">
              {b.review.state !== "publish" && button("publish")}
              {b.review.state !== "hide" && button("hide")}
            </div>
          )}
        </>
      )}
    </article>
  );
}

export function Desk(props: DeskProps) {
  const { data, busy, error } = props;
  const [ticket, setTicket] = useState(props.initialBooking);
  const selected = data.bookings.find((b) => b.id === ticket);
  const [filter, setFilter] = useState("");
  const [space, setSpace] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [client, setClient] = useState("");
  const zone = data.venue.zone;
  const games = useGameData<GameSummary[]>(
    !data.manage && data.bookings.some((b) => b.mine && b.state === "confirmed") ? "/games/my" : null,
    60000,
  );
  const rows = data.bookings.filter((b) => {
    const day = dateKey(b.start, zone);
    return (
      (!from || day >= from) &&
      (!to || day <= to) &&
      (!space || space === b.space) &&
      (!client || client === b.owner) &&
      (!filter ||
        (filter === "mine"
          ? b.mine
          : filter === "decision"
            ? b.cancel_requested || b.state === "requested" || b.review?.state === "pending"
            : filter === b.state))
    );
  });
  const occupied = rows.filter((b) => ["confirmed", "completed"].includes(b.state));
  return (
    <>
      <section className="fb-panel">
        <details>
          <summary>
            {data.manage ? "Фильтры и сводка" : "Фильтры"}{" "}
            {filter || space || client || from || to ? "· " + rows.length : ""}
          </summary>
          <div className="fb-panel">
            <select aria-label="Статус" value={filter} onChange={(e) => setFilter(e.target.value)}>
              <option value="">Все записи</option>
              {data.manage && (
                <>
                  <option value="decision">Нужно решение</option>
                  <option value="mine">Только мои</option>
                </>
              )}
              {[
                "requested",
                "held",
                "confirmed",
                "completed",
                "block",
                "cancelled",
                "rejected",
                "expired",
              ].map((k) => (
                <option key={k} value={k}>
                  {labels[k]}
                </option>
              ))}
            </select>
            <select aria-label="Площадка" value={space} onChange={(e) => setSpace(e.target.value)}>
              <option value="">Все площадки</option>
              {Object.entries(data.spaces).map(([key, s]) => (
                <option key={key} value={key}>
                  {s.name}
                </option>
              ))}
            </select>
            {data.manage && (
              <select aria-label="Клиент" value={client} onChange={(e) => setClient(e.target.value)}>
                <option value="">Все клиенты</option>
                {Object.entries(data.clients).map(([key, c]) => (
                  <option key={key} value={key}>
                    {c.name}
                  </option>
                ))}
              </select>
            )}
            <div className="fb-inputs">
              <label>
                С<input type="date" value={from} onChange={(e) => setFrom(e.target.value)} />
              </label>
              <label>
                По
                <input type="date" value={to} onChange={(e) => setTo(e.target.value)} />
              </label>
            </div>
            {data.manage && (
              <>
                <div className="cm-row">
                  <button
                    className="btn secondary"
                    onClick={() => {
                      const d = dateKey(Date.now(), zone);
                      setFrom(d);
                      setTo(shift(d, 6));
                    }}
                  >
                    Ближайшие 7 дней
                  </button>
                  <button
                    className="btn ghost"
                    onClick={() => {
                      setFrom("");
                      setTo("");
                    }}
                  >
                    Все даты
                  </button>
                </div>
                <b>
                  За выбранные даты аренды ·{" "}
                  {(occupied.reduce((sum, b) => sum + b.end - b.start, 0) / 3600000).toFixed(1)} ч
                </b>
                <div className="fb-outcomes">
                  <span>
                    <b>{money(occupied.reduce((a, b) => a + b.amount, 0))}</b>Начислено
                  </span>
                  <span>
                    <b>{money(rows.reduce((a, b) => a + b.paid, 0))}</b>Получено
                  </span>
                  <span>
                    <b>{money(rows.reduce((a, b) => a + b.refunded, 0))}</b>Возвраты
                  </span>
                </div>
              </>
            )}
          </div>
        </details>
        {!rows.length && <p>По этим условиям броней нет.</p>}
      </section>
      {rows.map((b) => (
        <button
          className="games-row"
          key={b.id}
          onClick={() => {
            props.clearError();
            setTicket(b.id);
          }}
          aria-haspopup="dialog"
        >
          <span className="games-name">
            <b>
              {when(b.start, zone)} – {clock(b.end, zone)}
            </b>
            <small>
              {data.spaces[b.space]?.name ?? "Архивная площадка"}
              {data.manage && b.owner ? " · " + (data.clients[b.owner]?.name ?? "Клиент") : ""}
            </small>
            <small>
              {b.cancel_requested ? "Запрос отмены" : labels[b.state]}
              {b.review?.state === "pending" ? " · Отзыв на проверке" : ""}
              {b.state === "held" && b.until && " до " + when(b.until, zone)}
            </small>
          </span>
          <span className="games-count">
            <strong>{money(b.amount)}</strong>
          </span>
          <ChevronRight size={18} />
        </button>
      ))}
      {ticket && !selected && <p role="status">Бронь недоступна. Проверьте список бронирований.</p>}
      <Presence>{selected && (
        <ModalSheet
          open
          className="games-sheet vn-sheet"
          title="Бронь"
          onClose={() => {
            if (!busy) {
              props.clearError();
              setTicket(undefined);
            }
          }}
        >
          <fieldset disabled={busy}>
            {error && (
              <p className="vn-warning" role="alert">
                {error}
              </p>
            )}
            <Ticket {...props} key={selected.id + selected.revision} b={selected} games={games.data ?? []} />
          </fieldset>
        </ModalSheet>
      )}</Presence>
    </>
  );
}
