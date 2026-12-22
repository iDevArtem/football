import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { useGameData } from "../hooks/useGameData";
import { useAuth } from "../hooks/useAuth";
import { cash, money, useVenueActions, type Run } from "../components/venues/shared";
import { date, val } from "../components/community/shared";
import { Amount, Bill, Note, Totals, feeSummary, form, ledgerKinds } from "../components/finance/shared";
import ClubCash from "../components/finance/ClubCash";
import PreviewPanel from "../components/finance/Preview";
import type { Collection, Dashboard, Line, Operation } from "../types/finance";

function Payment({ game, row, run }: { game: Collection; row: Line; run: Run }) {
  const [choice, set] = useState("");
  const action = !row.net
    ? "receive"
    : choice === "correct" || choice === "refund"
      ? choice
      : row.debt
        ? "receive"
        : "refund";
  const max = action === "receive" ? row.debt : row.net;
  return (
    <section className="cm-offer fb">
      <b>
        {row.name} {row.mine ? "· моя запись" : ""}
      </b>
      {!row.included && <small>Исключён из расчёта</small>}
      <Bill row={row} />
      {!!row.history.length && (
        <details>
          <summary>История платежа</summary>
          {row.history.map((x, i) => (
            <p key={i}>
              {date(x.at)} · {ledgerKinds[x.action]} {money(x.delta)}{" "}
              {x.method === "cash" ? "· наличные" : x.method === "card" ? "· карта" : ""} {x.note}
            </p>
          ))}
        </details>
      )}
      {game.manager && (row.debt > 0 || row.net > 0) && (
        <details>
          <summary>Отметить оплату или исправить расчёт</summary>
          <form
            className="fb"
            onSubmit={async (e) => {
              const el = e.currentTarget,
                f = form(e);
              if (
                await run("/games/" + game.id + "/" + row.id, {
                  action,
                  version: row.version,
                  amount: cash(f.get("amount")),
                  method: val(f, "method"),
                  note: val(f, "note"),
                })
              ) {
                el.reset();
                set("");
              }
            }}
          >
            <label>
              Действие
              <select value={action} onChange={(e) => set(e.target.value)}>
                {row.debt > 0 && <option value="receive">Получены деньги</option>}
                {row.net > 0 && (
                  <>
                    <option value="refund">Деньги возвращены</option>
                    <option value="correct">Уменьшить ошибочную отметку</option>
                  </>
                )}
              </select>
            </label>
            <Amount
              key={row.version + action}
              max={max}
              value={action === "refund" && row.refund_due ? row.refund_due : max}
            />
            <label>
              Способ
              <select name="method">
                <option value="card">Карта</option>
                <option value="cash">Наличные</option>
              </select>
            </label>
            <Note
              label={action === "correct" ? "Причина исправления" : "Комментарий"}
              required={action === "correct"}
            />
            {action === "refund" && row.included && (
              <small>
                Возврат уменьшит оплаченную сумму. Если игрок не участвовал, исключите его в составе игры.
              </small>
            )}
            <button className="fb-action">Подтвердить запись</button>
          </form>
        </details>
      )}
    </section>
  );
}

function GameBill({
  game,
  rows,
  run,
  data,
}: {
  game: Collection;
  rows: Line[];
  run: Run;
  data: Dashboard;
}) {
  const club = data.clubs.find((c) => c.id === game.club);
  return (
    <article className="fb-panel fb">
      <div className="cm-row">
        <span className="cm-badge">{game.state === "closed" ? "Сбор закрыт" : "Идёт сбор"}</span>
        <Link to={"/cabinet/games/" + game.id}>К игре</Link>
      </div>
      <h2>{game.title}</h2>
      <small>{date(game.at)}</small>
      {game.manager && (
        <>
          <b>
            Внесено по игре {money(game.net)} из {money(game.charged)}
          </b>
          <small>
            Аренда {money(game.total)} · Разница округления {money(game.rounding)}
          </small>
          {game.missing && <p role="alert">Для части состава нет записи об оплате. Проверьте игру.</p>}
          {game.posted ? (
            <small>
              Из разницы в кассе клуба · {money(game.in_cash)}.
              {game.in_cash > 0 &&
                !game.eligible &&
                " После изменения расчёта проверьте возврат в журнале клуба."}
            </small>
          ) : game.eligible && club?.rights.includes("confirm") ? (
            <Link className="fb-action" to={"/cabinet/finance?club=" + club.id + "&game=" + game.id}>
              Внести разницу в кассу «{club.name}»
            </Link>
          ) : (
            game.rounding > 0 &&
            club && (
              <small>
                Для внесения разницы вручную нужно завершить сбор, проверить все оплаты и возвраты и иметь
                право подтверждения в кассе.
              </small>
            )
          )}
        </>
      )}
      {rows.map((row) => (
        <Payment key={row.id} row={row} run={run} game={game} />
      ))}
    </article>
  );
}
const labels = { booking: "Аренда", lesson: "Тренировка", order: "Услуга", ticket: "Абонемент" };
const states: Record<string, string> = {
  held: "Резерв",
  cancelled: "Отменено",
  confirmed: "Подтверждено",
  performed: "На проверке",
  completed: "Завершено",
  finished: "Завершено",
  disputed: "Спор · расчёт приостановлен",
  open: "Идёт набор",
  expired: "Срок истёк",
  issued: "Выдан",
  running: "Идёт занятие",
};
function Item({ row: x }: { row: Operation }) {
  return (
    <article className="fb-panel fb">
      <div className="cm-row">
        <span className="cm-badge">{labels[x.kind]}</span>
        <small>{states[x.state]}</small>
      </div>
      <h2>{x.title}</h2>
      <small>
        {date(x.at)} · № {x.entry || x.id.slice(-6)}
      </small>
      <Bill row={x} frozen={x.state === "disputed"} />
      <Link
        to={
          x.venue
            ? "/venues/" + x.venue
            : x.kind === "lesson"
              ? "/training?lesson=" + x.id
              : "/training?tab=mine"
        }
      >
        Открыть {x.venue ? "брони объекта" : "занятия и заказы"}
      </Link>
    </article>
  );
}

const tabs = {
  personal: "Мои платежи",
  games: "Сборы за игры",
  work: "Площадки и услуги",
  clubs: "Кассы клубов",
  preview: "Проверка тарифов",
};
function Workspace() {
  const feed = useGameData<Dashboard>("/finance", 30000);
  const { run, busy, error } = useVenueActions("/finance", feed.refresh);
  const [params, show] = useSearchParams();
  const data = feed.data;
  if (!data) return <p>{feed.error || "Загружаем расчёты…"}</p>;
  const club = params.get("club"),
    game = params.get("game");
  const tab = club ? "clubs" : params.get("tab") || (game ? "games" : "personal");
  const personal = tab === "personal";
  const games = data.games.filter((g) =>
    personal ? g.lines.some((x) => x.mine) : g.manager && (!game || g.id === game),
  );
  const operations = data.operations.filter((x) => (personal ? x.mine : x.manager));
  const fees = data.clubs.flatMap((c) => c.fees.map((f) => ({ ...f, club: c })));
  const selected = games.flatMap((g) => g.lines.filter((x) => (personal ? x.mine : true)));
  return (
    <>
      <nav className="cm-row" aria-label="Разделы финансов">
        {Object.entries(tabs)
          .filter(([k]) => k !== "preview" || data.admin)
          .map(([k, v]) => (
            <button
              key={k}
              className="btn secondary"
              aria-pressed={k === tab}
              onClick={() => show({ tab: k })}
            >
              {v}
            </button>
          ))}
      </nav>
      {(error || feed.error) && <p role="alert">{error || feed.error}</p>}
      {tab === "clubs" &&
        (club ? (
          <ClubCash
            key={club}
            club={club}
            game={data.games.find((g) => g.id === game && g.club === club)}
            onChange={feed.refresh}
          />
        ) : (
          <>
            {!data.clubs.length && <p>Здесь появятся клубы, в которых вы состоите.</p>}
            {data.clubs.map((c) => (
              <Link key={c.id} className="fb-panel cm-event" to={"?club=" + c.id}>
                <strong>{c.name}</strong>
                <small>{c.rights.includes("read") ? "Касса и взносы" : "Мои взносы"}</small>
              </Link>
            ))}
          </>
        ))}
      {tab === "preview" && data.admin && <PreviewPanel />}
      {(personal || tab === "games" || tab === "work") && (
        <fieldset className="cm-body" disabled={busy}>
          <section className="fb-panel fb">
            <h2>
              {personal
                ? "Мои обязательства"
                : tab === "games"
                  ? "Сборы организатора"
                  : "Расчёты с клиентами"}
            </h2>
            <Totals
              items={
                personal
                  ? [...selected, ...operations, ...fees.map(feeSummary)]
                  : tab === "games"
                    ? selected
                    : operations
              }
            />
            <small>На {date(data.as_of)} · Суммы по отметкам в Footbolink. Банковских списаний нет.</small>
            {personal && (
              <small>
                Включены ваши записи и друзья, которых вы добавили. Отметка об оплате в игре сразу закрывает
                долг.
              </small>
            )}
          </section>
          {personal &&
            fees.map((x) => (
              <section className="fb-panel fb" key={x.id}>
                <small>
                  Взнос · {x.club.name} {x.cancelled ? "· отменён" : x.until ? "· до " + date(x.until) : ""}
                </small>
                <b>{x.note}</b>
                <Bill row={feeSummary(x)} />
                <Link to={"?club=" + x.club.id}>Открыть взносы</Link>
              </section>
            ))}
          {(personal || tab === "games") &&
            games.map((g) => (
              <GameBill
                key={g.id}
                game={g}
                rows={g.lines.filter((x) => !personal || x.mine)}
                run={run}
                data={data}
              />
            ))}
          {tab === "games" && !games.length && (
            <small>Здесь появятся игры, за которые вы собираете оплату.</small>
          )}
          {(personal || tab === "work") &&
            operations.map((x) => <Item key={x.id + (x.entry || "")} row={x} />)}
          {tab === "work" && !operations.length && (
            <small>Нет расчётов по вашим объектам или услугам.</small>
          )}
          {personal && !games.length && !fees.length && !operations.length && (
            <p>Пока нет платежей, взносов и возвратов.</p>
          )}
        </fieldset>
      )}
    </>
  );
}
export default function FinancePage() {
  const { user } = useAuth();
  return (
    <section className="cm cm-page fb fn" key={user?.id}>
      <Link to="/cabinet/profile">К профилю</Link>
      <h1>Финансы</h1>
      <Workspace />
    </section>
  );
}
