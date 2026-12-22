import { Link } from "react-router-dom";
import { useState, type FormEvent } from "react";
import type { Bill, Category, Dashboard, Reviews } from "../../types/training";
import { date, val } from "../community/shared";
import { cash, money, type Run } from "../venues/shared";

export const categories: Record<Category, string> = {
  coach: "Футбольный тренер",
  keeper_coach: "Тренер вратарей",
  keeper: "Вратарь на игру",
  partner: "Спарринг-партнёр",
  referee: "Судья",
  organizer: "Организатор матча",
  assistant: "Помощник для отработки ударов",
};
export const verified: Category[] = ["coach", "keeper_coach", "referee"];
export const formats = { individual: "Индивидуальная", pair: "Парная", group: "Групповая" };
export const price = (amount: number) => (amount ? money(amount) : "Бесплатно");
export const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return new FormData(e.currentTarget);
};
export type Act = (action: string, extra?: object) => Promise<unknown>;
export interface Props {
  data: Dashboard;
  run: Run;
}
export function Clubs({ data, club, training }: { data: Dashboard; club?: string; training?: boolean }) {
  return (
    <label>
      Кому доступно
      <select name="club" required={!data.wide} defaultValue={club || ""}>
        <option value="" disabled={!data.wide}>
          {data.wide ? "Всем по правилам доступа" : "Выберите общий клуб"}
        </option>
        {data.clubs.map((c) => (
          <option key={c.id} value={c.id}>
            {c.name}
          </option>
        ))}
      </select>
      {training && (
        <small>
          Любой участник клуба может организовать бесплатное занятие без тренера. Для других занятий нужны
          права организатора или тренера клуба.
        </small>
      )}
      {!data.wide && <small>Публикации доступны в общих клубах. Возраст указывать необязательно.</small>}
    </label>
  );
}
export function Tariff({ value = 0 }: { value?: number }) {
  return (
    <input
      type="number"
      name="price"
      required
      defaultValue={value / 100}
      min="0"
      max="100000"
      step="0.01"
    />
  );
}
export function Account({ label }: { label: string }) {
  return (
    <label>
      {label}
      <input
        required
        name="player"
        minLength={24}
        maxLength={24}
        pattern="[a-f0-9]{24}"
        placeholder="ID из раздела «Мои дела»"
        autoCapitalize="none"
      />
    </label>
  );
}
export function Booking({
  data,
  start,
  end,
  required = false,
  selected,
}: {
  data: Dashboard;
  start: number;
  end: number;
  required?: boolean;
  selected?: string;
}) {
  const rows = data.rentals.filter((b) => b.start === start && b.end === end);
  return (
    <label>
      Ваша бронь поля
      <select
        name="rental"
        required={required}
        defaultValue={selected || ""}
        key={start + (selected || "")}
      >
        <option value="">{required ? "Выберите подтверждённую бронь" : "Без привязки аренды"}</option>
        {rows.map((b) => (
          <option key={b.booking} value={b.booking}>
            {b.name}
          </option>
        ))}
      </select>
      <small>
        Подходят ваши подтверждённые брони на то же время. Аренда оплачивается и отменяется отдельно.
      </small>
      <Link to="/venues">Площадки и бронирование</Link>
    </label>
  );
}
export function rental(data: Dashboard, f: FormData) {
  const b = data.rentals.find((x) => x.booking === val(f, "rental"));
  return b ? { venue: b.venue, booking: b.booking } : null;
}
export function Feedback({ row, act }: { row: Reviews; act?: Act }) {
  return (
    <>
      {!!row.reviews?.length && (
        <details>
          <summary>
            ★ {row.rating} · Отзывы ({row.reviews.length})
          </summary>
          {row.reviews.map((r, i) => (
            <p key={i}>
              ★ {r.stars} · {r.text}
            </p>
          ))}
        </details>
      )}
      {act && (
        <details>
          <summary>Оставить отзыв</summary>
          <form
            className="fb"
            onSubmit={(e) => {
              const f = form(e);
              void act("review", { stars: Number(f.get("stars")), note: val(f, "note") });
            }}
          >
            <label>
              Ваша оценка
              <select name="stars">
                {[5, 4, 3, 2, 1].map((x) => (
                  <option key={x}>{x}</option>
                ))}
              </select>
            </label>
            <label>
              Отзыв без личных данных
              <textarea name="note" maxLength={600} required />
            </label>
            <button className="fb-action">Опубликовать отзыв</button>
          </form>
        </details>
      )}
    </>
  );
}
interface PayProps {
  bill: Bill;
  kind: "lesson" | "ticket" | "order";
  item: { id: string; revision: number };
  player?: string;
  run?: Run;
  refundOnly?: boolean;
}
export function Finance({ bill, run, kind, item, player, refundOnly }: PayProps) {
  const [refund, setRefund] = useState(false);
  if (!bill.amount && !bill.paid) return null;
  const net = bill.paid - bill.refunded;
  const back = refundOnly || net === bill.amount || (refund && net > 0);
  const limit = back ? net : bill.amount - net;
  return (
    <details>
      <summary>
        Оплачено {money(net)} из {money(bill.amount)}
      </summary>
      <small>Отметки вручную · возвращено {money(bill.refunded)}</small>
      {bill.payments.map((x, i) => (
        <small key={i}>
          {date(x.at)} · {x.refund ? "Возврат" : "Оплата"} {money(x.amount)}
        </small>
      ))}
      {run && limit > 0 && (
        <form
          className="fb"
          onSubmit={(e) => {
            const f = form(e);
            void run("/payments", {
              kind,
              id: item.id,
              player,
              revision: item.revision,
              amount: cash(f.get("amount")),
              refund: back,
            });
          }}
        >
          {!refundOnly && net > 0 && net < bill.amount && (
            <label className="fb-check">
              <input type="checkbox" checked={refund} onChange={(e) => setRefund(e.target.checked)} />
              Оформить возврат
            </label>
          )}
          <label>
            Сумма, ₴
            <input
              name="amount"
              key={limit + String(back)}
              type="number"
              min="0.01"
              max={limit / 100}
              defaultValue={limit / 100}
              step="0.01"
              required
            />
          </label>
          <button className="btn secondary">Отметить {back ? "возврат" : "оплату"}</button>
        </form>
      )}
    </details>
  );
}
