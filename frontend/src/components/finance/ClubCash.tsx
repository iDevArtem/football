import { useState } from "react";
import { Link } from "react-router-dom";
import { useGameData } from "../../hooks/useGameData";
import type { Book, Right, Collection, Entry } from "../../types/finance";
import { cash, money, useVenueActions } from "../venues/shared";
import { date, val, stamp } from "../community/shared";
import { form, Note, Amount, Bill, feeSummary, ledgerKinds } from "./shared";

const roles: Record<Right, string> = {
  read: "Просмотр кассы",
  create: "Записи и взносы",
  confirm: "Подтверждение операций",
  refund: "Возвраты",
  reconcile: "Сверка и начальный остаток",
};
type Save = (body: object) => Promise<unknown>;
type Props = { book: Book; save: Save };
function person(book: Book, id: string) {
  return book.people.find((p) => p.id === id)?.name || "Бывший участник";
}
function People({ book }: { book: Book }) {
  return (
    <label>
      Участник
      <select name="member" required defaultValue="">
        <option value="" disabled>
          Выберите участника
        </option>
        {book.people.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name} · {p.id.slice(-5)}
          </option>
        ))}
      </select>
    </label>
  );
}
function Access({ book, save }: Props) {
  return (
    <details className="fb-panel">
      <summary>Доступ к кассе</summary>
      <small>Доступ привязан к действующему членству. Все полномочия включают просмотр.</small>
      {Object.entries(book.grants).map(([uid, g]) => (
        <div className="cm-offer fb" key={uid}>
          <b>
            {person(book, uid)} · до {date(g.until)}
          </b>
          <small>{g.rights.map((r) => roles[r]).join(", ")}</small>
          <button
            className="btn secondary"
            onClick={() => void save({ action: "grant", member: uid, rights: [] })}
          >
            Отозвать права
          </button>
        </div>
      ))}
      <form
        className="fb"
        onSubmit={async (e) => {
          const node = e.currentTarget,
            f = form(e);
          if (
            await save({
              action: "grant",
              member: val(f, "member"),
              rights: ["read", ...f.getAll("right")],
              until: stamp(f, "until"),
            })
          )
            node.reset();
        }}
      >
        <People book={book} />
        <label>
          Доступ до
          <input type="datetime-local" name="until" required />
        </label>
        {Object.entries(roles)
          .filter(([k]) => k !== "read")
          .map(([id, label]) => (
            <label key={id} className="fb-check">
              <input type="checkbox" name="right" value={id} />
              {label}
            </label>
          ))}
        <button className="fb-action">Сохранить набор прав</button>
      </form>
    </details>
  );
}
function Create({ book, save }: Props) {
  const [kind, setKind] = useState("income");
  return (
    <details className="fb-panel">
      <summary>Добавить операцию или взнос</summary>
      <form
        className="fb"
        onSubmit={async (e) => {
          const node = e.currentTarget,
            f = form(e);
          if (
            await save({
              action: kind,
              amount: cash(f.get("amount")),
              note: val(f, "note"),
              member: val(f, "member") || null,
              until: val(f, "until") ? stamp(f, "until") : null,
            })
          )
            node.reset();
        }}
      >
        <label>
          Тип операции
          <select value={kind} onChange={(e) => setKind(e.target.value)}>
            {["income", "rent", "inventory", "expense", "fee"].map((k) => (
              <option key={k} value={k}>
                {k === "fee" ? "Начислить взнос" : ledgerKinds[k]}
              </option>
            ))}
          </select>
        </label>
        {kind === "fee" && (
          <>
            <People book={book} />
            <label>
              Срок оплаты, если есть
              <input type="datetime-local" name="until" />
            </label>
            <small>Баланс изменится после внесения денег.</small>
          </>
        )}
        <Amount />
        <Note />
        <button className="fb-action">
          {kind === "fee"
            ? "Начислить взнос"
            : book.rights.includes("confirm")
              ? "Внести в кассу"
              : "Передать на подтверждение"}
        </button>
      </form>
    </details>
  );
}
function Fees({ book, save }: Props) {
  const full = book.rights.includes("read");
  return (
    <section className="fb-panel fb">
      <h2>{full ? "Взносы участников" : "Мои взносы"}</h2>
      {!book.fees.length && <small>Взносы пока не начислялись.</small>}
      {book.fees
        .slice()
        .reverse()
        .map((x) => {
          const bill = feeSummary(x);
          return (
            <article className="cm-offer fb" key={x.id}>
              <b>
                {full && person(book, x.member) + " · "}
                {x.note}
              </b>
              <small>
                {date(x.at)} {x.cancelled ? "· Отменён" : x.until ? "· Срок " + date(x.until) : ""}
              </small>
              <Bill row={bill} />
              {bill.debt > 0 && book.rights.includes("confirm") && (
                <form
                  className="fb"
                  onSubmit={(e) => {
                    const f = form(e);
                    void save({ action: "receive", target: x.id, amount: cash(f.get("amount")) });
                  }}
                >
                  <Amount max={bill.debt} value={bill.debt} key={bill.debt} />
                  <button className="btn secondary">Внести оплату взноса</button>
                </form>
              )}
              {!x.cancelled && book.rights.includes("confirm") && (
                <details>
                  <summary>Отменить начисление</summary>
                  <form
                    className="fb"
                    onSubmit={(e) => {
                      const f = form(e);
                      void save({ action: "cancel", target: x.id, note: val(f, "note") });
                    }}
                  >
                    <Note label="Причина" />
                    <small>Внесённые деньги можно будет вернуть из журнала операций.</small>
                    <button className="btn secondary">Подтвердить отмену</button>
                  </form>
                </details>
              )}
            </article>
          );
        })}
    </section>
  );
}
function Row({ book, save, x }: { x: Entry } & Props) {
  const limit = Math.abs(x.delta) - (x.returned || 0);
  const member = x.kind === "dues" && book.fees.find((f) => f.id === x.source)?.member;
  return (
    <article className="cm-offer fb">
      <div className="cm-row">
        <span className="cm-badge">{ledgerKinds[x.kind]}</span>
        <b>
          {x.delta > 0 ? "+" : ""}
          {money(x.delta)}
        </b>
      </div>
      <span>
        {member && person(book, member) + " · "}
        {x.note}
      </span>
      <small>
        {date(x.at)} · {person(book, x.actor)} ·{" "}
        {x.state === "posted" ? "Проведено" : x.state === "pending" ? "Ждёт подтверждения" : "Отменено"}
      </small>
      {x.kind === "rounding" && <small>Игра № {x.source.slice(-6)}</small>}
      {!!x.returned && <small>Возвращено {money(x.returned)}</small>}
      {x.state === "pending" && book.rights.includes("confirm") && (
        <div className="cm-row">
          <button className="btn secondary" onClick={() => void save({ action: "confirm", target: x.id })}>
            Подтвердить
          </button>
          <button className="btn secondary" onClick={() => void save({ action: "cancel", target: x.id })}>
            Отклонить
          </button>
        </div>
      )}
      {book.rights.includes("refund") && x.state === "posted" && x.kind !== "refund" && limit > 0 && (
        <details>
          <summary>{x.delta > 0 ? "Вернуть деньги" : "Отметить возврат в кассу"}</summary>
          <form
            className="fb"
            onSubmit={async (e) => {
              const node = e.currentTarget,
                f = form(e);
              if (
                await save({
                  action: "refund",
                  target: x.id,
                  amount: cash(f.get("amount")),
                  note: val(f, "note"),
                })
              )
                node.reset();
            }}
          >
            <Amount max={limit} value={limit} key={limit} />
            <Note label="Причина" />
            <button className="btn secondary">Записать возврат</button>
          </form>
        </details>
      )}
    </article>
  );
}
function exportJournal(book: Book) {
  const rows = book.entries
    .filter((x) => x.state === "posted")
    .map((x) =>
      [
        new Date(x.at).toISOString(),
        x.id,
        ledgerKinds[x.kind],
        (x.delta / 100).toFixed(2),
        "UAH",
        x.source || "",
      ].join(";"),
    );
  const file = new Blob(["\uFEFFДата UTC;Номер;Тип;Сумма;Валюта;Основание\r\n", rows.join("\r\n")], {
    type: "text/csv;charset=utf-8",
  });
  const link = document.createElement("a");
  link.href = URL.createObjectURL(file);
  link.download = "footbolink-cash-" + book.version + ".csv";
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 1000);
}

function Reconcile({ book, save }: Props) {
  return (
    <details className="fb-panel">
      <summary>Сверка кассы</summary>
      {!!book.entries.length && (
        <button
          className="btn secondary"
          onClick={async () => {
            if (await save({ action: "export" })) exportJournal(book);
          }}
        >
          Скачать проведённые операции в CSV
        </button>
      )}
      {!book.entries.length && (
        <form
          className="fb"
          onSubmit={(e) => {
            const f = form(e);
            void save({ action: "opening", amount: cash(f.get("amount")), note: val(f, "note") });
          }}
        >
          <Amount label="Начальный остаток, ₴" />
          <Note label="Основание" />
          <button className="btn secondary">Задать начальный остаток</button>
        </form>
      )}
      <form
        className="fb"
        onSubmit={(e) => {
          const f = form(e);
          void save({ action: "reconcile", amount: cash(f.get("amount")) || null, note: val(f, "note") });
        }}
      >
        <Amount zero label="Фактически в кассе, ₴" />
        <Note label="Комментарий к сверке" />
        <small>Сверка фиксирует расхождение. Остаток по журналу меняют только проведённые операции.</small>
        <button className="btn secondary">Зафиксировать сверку</button>
      </form>
    </details>
  );
}
export default function ClubCash({
  club,
  game,
  onChange,
}: {
  club: string;
  game?: Collection;
  onChange?: () => Promise<void>;
}) {
  const path = "/finance/clubs/" + club;
  const feed = useGameData<Book>(path, 30000);
  const { run, busy, error } = useVenueActions(path, async () => {
    await feed.refresh();
    await onChange?.();
  });
  const book = feed.data;
  if (!book) return <p>{feed.error || "Открываем кассу…"}</p>;
  const save: Save = (body) => run("", { version: book.version, ...body });
  const props = { book, save };
  const full = book.rights.includes("read"),
    r = book.reconciliation;
  return (
    <section className="fb cm cm-page fn">
      <div className="cm-row">
        <h2>{book.name} · касса</h2>
        <Link to="/cabinet/finance">Мои расчёты</Link>
      </div>
      {(error || feed.error) && <p role="alert">{error || feed.error}</p>}
      <fieldset disabled={busy} className="cm-body">
        {full ? (
          <section className="fb-panel fb">
            <small>Остаток по журналу клуба</small>
            <strong className="fn-balance">{money(book.balance)}</strong>
            <span>
              К получению по взносам · {money(book.fees.reduce((s, x) => s + feeSummary(x).debt, 0))}
            </span>
            {r ? (
              <small>
                Сверка {date(r.at)} · фактически {money(r.actual)} · расхождение{" "}
                {money(r.actual - r.expected)} · {r.note}
              </small>
            ) : (
              <small>Сверка ещё не проводилась</small>
            )}
            <small>
              Сборы за игры остаются у организаторов. Здесь только вручную проведённые операции.
            </small>
          </section>
        ) : (
          <p>Для просмотра журнала нужны права от владельца клуба. Свои взносы вы видите здесь.</p>
        )}
        {game?.eligible &&
          book.rights.includes("confirm") &&
          !book.entries.some((x) => x.kind === "rounding" && x.source === game.id) && (
            <section className="fb-panel fb">
              <h2>Внести разницу за игру</h2>
              <p>
                {game.title} · {date(game.at)}
              </p>
              <small>
                Из собранных {money(game.net)} в журнал поступит только разница округления. Сначала
                передайте её клубу.
              </small>
              <button
                className="fb-action"
                onClick={() => void save({ action: "rounding", target: game.id, amount: game.rounding })}
              >
                Подтверждаю внесение {money(game.rounding)}
              </button>
            </section>
          )}
        {book.rights.includes("create") && <Create {...props} />}
        {book.rights.includes("reconcile") && <Reconcile {...props} />}
        {book.owner && <Access {...props} />}
        <Fees {...props} />
        {full && (
          <section className="fb-panel fb">
            <h2>Журнал операций</h2>
            {!book.entries.length && <p>Проведённых операций пока нет.</p>}
            {book.entries.map((x) => (
              <Row key={x.id} x={x} {...props} />
            ))}
            <details>
              <summary>История действий</summary>
              {book.audit.map((a, i) => (
                <p key={i}>
                  {date(a.at)} · {person(book, a.actor)} · {ledgerKinds[a.action]}{" "}
                  {a.member && person(book, a.member)} {a.rights?.map((k) => roles[k]).join(", ")} {a.note}
                </p>
              ))}
            </details>
          </section>
        )}
      </fieldset>
    </section>
  );
}
