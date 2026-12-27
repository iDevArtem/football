import { Presence } from "../ui/Presence";
import { ErrorState, LoadingState } from "../ui/Feedback";
import { useState } from "react";
import { History, Plus, Scale, Users, ChevronRight } from "lucide-react";
import { ModalSheet } from "../ui/ModalSheet";
import { clubTools, feeSummary, totals } from "./ledger";
import "../../styles/boardForms.css";
import { Link } from "react-router-dom";
import { useGameData } from "../../hooks/useGameData";
import type { Book, Right, Collection, Entry } from "../../types/finance";
import { cash, money, useVenueActions } from "../venues/shared";
import { date, val, stamp } from "../community/shared";
import { form, Note, Amount, Bill, ledgerKinds } from "./shared";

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
    <div className="fb">
      <small>Доступ привязан к действующему членству. Все полномочия включают просмотр.</small>
      {Object.entries(book.grants).map(([uid, g]) => (
        <div className="fn-entry fb" key={uid}>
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
    </div>
  );
}
function Create({ book, save }: Props) {
  const [kind, setKind] = useState("income");
  return (
    <div className="fb">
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
    </div>
  );
}
function Fees({ book, save }: Props) {
  const full = book.rights.includes("read");
  return (
    <section className="fb" aria-label={full ? "Взносы участников" : "Мои взносы"}>
      {!book.fees.length && <small>Взносы пока не начислялись.</small>}
      {book.fees
        .slice()
        .reverse()
        .map((x) => {
          const bill = feeSummary(x);
          return (
            <article className="fn-entry fb" key={x.id}>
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
                  <button className="fb-action">Внести оплату взноса</button>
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
    <article className="fn-entry fb" data-state={x.state}>
      <div className="fn-caption">
        <span className="cm-badge">{ledgerKinds[x.kind]}</span>
        <b className={x.delta > 0 ? "fn-credit" : "fn-debit"}>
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
    <div className="fb">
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
    </div>
  );
}
const tools = {
  create: "Новая операция",
  access: "Доступ к кассе",
  reconcile: "Сверка кассы",
  audit: "История действий",
};
type Tool = keyof typeof tools;

export default function ClubCash({
  club,
  game,
  onChange,
  startFees = false,
}: {
  club: string;
  game?: Collection;
  onChange?: () => Promise<void>;
  startFees?: boolean;
}) {
  const path = "/finance/clubs/" + club;
  const feed = useGameData<Book>(path, 30000);
  const { run, busy, error, clearError } = useVenueActions(path, async () => {
    await feed.refresh();
    await onChange?.();
  });
  const [panel, setPanel] = useState<Tool>();
  const [fees, setFees] = useState(startFees);
  const [pending, onlyPending] = useState(false);
  const book = feed.data;
  if (!book)
    return feed.error ? (
      <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
    ) : (
      <LoadingState>Открываем кассу…</LoadingState>
    );
  const rights = clubTools(book);
  const showFees = fees || !rights.full;
  const r = book.reconciliation;
  const canOpen = panel && (panel === "audit" ? rights.full : rights[panel]);
  const save: Save = async (body) => {
    const result = await run("", { version: book.version, ...body });
    if (result && panel === "create") setPanel(undefined);
    return result;
  };
  const props = { book, save };
  const due = totals(book.fees.map(feeSummary));
  const waiting = book.entries.filter((x) => x.state === "pending");
  function open(next: Tool) {
    clearError();
    setPanel(next);
  }
  return (
    <section className="fb cm fn board-form fn-book" aria-label={"Касса · " + book.name}>
      {onChange && <h2>{book.name}</h2>}
      {!canOpen && (error || feed.error) && <p role="alert">{error || feed.error}</p>}
      <fieldset className="fb" disabled={busy}>
        {rights.full ? (
          <>
            <div className="fn-collection fn-balance">
              <div className="fn-caption">
                <div>
                  <small>Остаток кассы</small>
                  <b>{money(book.balance)}</b>
                </div>
                {rights.create && (
                  <button className="fb-action" onClick={() => open("create")}>
                    <Plus size={17} />
                    Добавить
                  </button>
                )}
              </div>
              <span>К получению по взносам · {money(due.debt)}</span>
              {r ? (
                <small>
                  Сверка {date(r.at)} · фактически {money(r.actual)} · расхождение{" "}
                  {money(r.actual - r.expected)} · {r.note}
                </small>
              ) : (
                <small>Сверка ещё не проводилась</small>
              )}
            </div>
            {game?.eligible &&
              !game.posted &&
              book.rights.includes("confirm") &&
              !book.entries.some((x) => x.kind === "rounding" && x.source === game.id) && (
                <section className="fn-collection fb">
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

            <nav className="fn-tools" aria-label="Действия с кассой">
              {rights.reconcile && (
                <button onClick={() => open("reconcile")}>
                  <Scale size={17} />
                  Сверка
                </button>
              )}
              {rights.access && (
                <button onClick={() => open("access")}>
                  <Users size={17} />
                  Доступ
                </button>
              )}
              <button onClick={() => open("audit")}>
                <History size={17} />
                История
              </button>
            </nav>
            <div className="fn-options" role="group" aria-label="Разделы кассы">
              <button aria-pressed={!fees} onClick={() => setFees(false)}>
                Журнал
              </button>
              <button aria-pressed={fees} onClick={() => setFees(true)}>
                Взносы · {book.fees.length}
              </button>
            </div>
          </>
        ) : (
          <>
            {!onChange && (
              <div className="fn-collection fn-balance">
                <small>Мои взносы к оплате</small>
                <b>{money(due.debt)}</b>
                {due.refund_due > 0 && <span>К возврату {money(due.refund_due)}</span>}
              </div>
            )}
            <p>Здесь видны только ваши взносы. Доступ к журналу выдаёт владелец клуба.</p>
          </>
        )}
        {showFees ? (
          <Fees {...props} />
        ) : (
          <>
            {(waiting.length > 0 || pending) && (
              <button className="fn-link" onClick={() => onlyPending(!pending)} aria-pressed={pending}>
                {pending ? "Все операции" : "Ждут подтверждения · " + waiting.length}
                <ChevronRight size={17} />
              </button>
            )}
            {!book.entries.length ? (
              <p>В журнале ещё нет операций.</p>
            ) : pending && !waiting.length ? (
              <p>Все заявки обработаны.</p>
            ) : null}
            {(pending ? waiting : book.entries).map((x) => (
              <Row key={x.id} x={x} {...props} />
            ))}
            <small>Сборы за игры остаются у организаторов. Остаток меняют только проведённые операции.</small>
          </>
        )}
      </fieldset>
      {!onChange && (
        <Link className="fn-link" to="/cabinet/finance">
          Мои расчёты
          <ChevronRight size={16} />
        </Link>
      )}
      <Presence>{canOpen && (
        <ModalSheet
          open
          className="games-sheet fn-sheet board-form"
          title={tools[panel]}
          onClose={() => {
            if (!busy) {
              setPanel(undefined);
              clearError();
            }
          }}
        >
          <fieldset className="fb fn" disabled={busy}>
            <strong>{book.name}</strong>
            {error && <p role="alert">{error}</p>}
            {panel === "access" && <Access {...props} />}
            {panel === "create" && <Create {...props} />}
            {panel === "reconcile" && <Reconcile {...props} />}
            {panel === "audit" &&
              (!book.audit.length ? (
                <p>История пока пуста.</p>
              ) : (
                book.audit.map((a, i) => (
                  <div className="fn-entry" key={i}>
                    <b>{ledgerKinds[a.action] || a.action}</b>
                    <small>
                      {date(a.at)} · {person(book, a.actor)}
                    </small>
                    {a.member && <p>{person(book, a.member)}</p>}
                    {a.rights?.map((k) => roles[k]).join(", ")} {a.note}
                  </div>
                ))
              ))}
          </fieldset>
        </ModalSheet>
      )}</Presence>
    </section>
  );
}
