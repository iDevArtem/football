import type { FormEvent } from "react";
import { money } from "../venues/shared";
import type { Amounts, Fee } from "../../types/finance";
import "./finance.css";
export const form = (e: FormEvent<HTMLFormElement>) => {
  e.preventDefault();
  return new FormData(e.currentTarget);
};
export function Amount({
  max,
  value,
  zero = false,
  label = "Сумма, ₴",
  name = "amount",
}: {
  max?: number;
  value?: number;
  zero?: boolean;
  label?: string;
  name?: string;
}) {
  return (
    <label>
      {label}
      <input
        type="number"
        required
        name={name}
        min={zero ? 0 : 0.01}
        max={(max ?? 1000000000) / 100}
        step="0.01"
        defaultValue={value != null ? value / 100 : undefined}
        inputMode="decimal"
      />
    </label>
  );
}
export function Note({ label = "Назначение", required = true }: { label?: string; required?: boolean }) {
  return (
    <label>
      {label}
      <input name="note" maxLength={180} required={required} placeholder="Без личных данных и реквизитов" />
    </label>
  );
}
export function Bill({ row, frozen }: { row: Amounts; frozen?: boolean }) {
  return (
    <>
      <div className="cm-row">
        <strong>
          {money(row.net)} из {money(row.amount)}
        </strong>
        {frozen ? (
          <small>Ожидает решения</small>
        ) : row.debt > 0 ? (
          <b className="fn-due">Долг {money(row.debt)}</b>
        ) : row.refund_due > 0 ? (
          <b className="fn-due">К возврату {money(row.refund_due)}</b>
        ) : (
          <small>Расчёт закрыт</small>
        )}
      </div>
      {row.returned > 0 && <small>Возвращено {money(row.returned)}</small>}
    </>
  );
}
export function feeSummary(f: Fee): Amounts {
  const amount = f.cancelled ? 0 : f.amount;
  return {
    amount,
    net: f.net,
    returned: 0,
    debt: Math.max(0, amount - f.net),
    refund_due: Math.max(0, f.net - amount),
  };
}
export function Totals({ items }: { items: Amounts[] }) {
  return (
    <div className="fn-totals">
      {(
        [
          ["debt", "Долг"],
          ["refund_due", "К возврату"],
          ["net", "Внесено с учётом возвратов"],
        ] as const
      ).map(([k, label]) => (
        <div key={k}>
          <small>{label}</small>
          <strong>{money(items.reduce((s, x) => s + x[k], 0))}</strong>
        </div>
      ))}
    </div>
  );
}
export const ledgerKinds: Record<string, string> = {
  export: "Выгрузка журнала",
  income: "Поступление",
  expense: "Общий расход",
  inventory: "Инвентарь",
  rent: "Аренда",
  dues: "Взнос",
  opening: "Начальный остаток",
  rounding: "Разница округления",
  refund: "Возврат",
  fee: "Начислен взнос",
  receive: "Поступление",
  confirm: "Подтверждение",
  cancel: "Отмена",
  grant: "Доступ",
  reconcile: "Сверка",
  reset: "Снята отметка",
  mark: "Оплата",
  correct: "Исправление",
  exclude: "Исключён из сбора",
};
