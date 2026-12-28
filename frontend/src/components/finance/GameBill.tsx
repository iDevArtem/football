import { ErrorState, LoadingState } from "../ui/Feedback";
import { useRef, useState } from "react";
import { Link } from "react-router-dom";
import {
  ArrowLeft,
  Banknote,
  Check,
  ChevronRight,
  Copy,
  CreditCard,
  History,
  Search,
  Shield,
} from "lucide-react";
import { apiRequest } from "../../api/client";
import { useGameData } from "../../hooks/useGameData";
import type { GameSummary } from "../../types/domain";
import type { Club, Activity } from "./ledger";
import type { Collection, Line } from "../../types/finance";
import { copyToClipboard } from "../../utils/clipboard";
import { date, val } from "../community/shared";
import { ModalSheet } from "../ui/ModalSheet";
import { useToast } from "../ui/ToastContext";
import { cash, money, useVenueActions, type Run } from "../venues/shared";
import { Amount, Bill, Note, form, ledgerKinds } from "./shared";
import { payable } from "./ledger";

type GameItem = Extract<Activity, { type: "game" }>;

function Adjustment({ game, row, run, done }: { game: Collection; row: Line; run: Run; done: () => void }) {
  const advance = game.provisional && row.included && !row.net;
  const [action, set] = useState(advance ? "advance" : row.debt ? "receive" : "refund");
  const max = advance ? undefined : action === "receive" ? row.debt : row.net;
  return (
    <form
      className="fb"
      onSubmit={async (e) => {
        const f = form(e);
        if (
          await run("/games/" + game.id + "/" + row.id, {
            action,
            version: row.version,
            amount: cash(f.get("amount")),
            method: val(f, "method"),
            note: val(f, "note"),
          })
        )
          done();
      }}
    >
      {!advance && <label>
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
      </label>}
      <Amount key={action} max={max} value={advance ? game.suggested : action === "refund" && row.refund_due ? row.refund_due : max} />
      <label>
        Способ
        <select name="method">
          <option value="card">Карта</option>
          <option value="cash">Наличные</option>
        </select>
      </label>
      {!advance && <Note
        label={action === "correct" ? "Причина исправления" : "Комментарий"}
        required={action === "correct"}
      />}
      <small>
        {advance ? "Введите фактически полученную сумму. После игры она зачтётся в расчёте."
          : action === "correct"
          ? "Исправление меняет запись. Используйте его, если деньги не возвращали."
          : action === "refund"
            ? row.included && !game.provisional
              ? "Сумма возврата снова станет долгом. Если игрок не участвовал, исключите его в составе игры."
              : "Отметьте сумму, которую уже вернули игроку."
            : "Можно отметить часть долга. Остаток сохранится."}
      </small>
      <button className="fb-action">
        {advance ? "Записать предоплату" : action === "receive"
          ? "Подтвердить получение"
          : action === "correct"
            ? "Сохранить исправление"
            : "Записать возврат"}
      </button>
    </form>
  );
}

function Mark({
  game,
  row,
  submit,
}: {
  game: Collection;
  row: Line;
  submit: (method: "cash" | "card") => void;
}) {
  const [method, set] = useState<"cash" | "card">("card");
  const { toast } = useToast();
  const detail = useGameData<GameSummary>(method === "card" ? "/games/" + game.id : null, 30000);
  const card = detail.data?.payment_details;
  return (
    <>
      <div className="fn-options" role="group" aria-label="Способ оплаты">
        <button aria-pressed={method === "card"} onClick={() => set("card")}>
          <CreditCard size={19} />
          Карта
        </button>
        <button aria-pressed={method === "cash"} onClick={() => set("cash")}>
          <Banknote size={19} />
          Наличные
        </button>
      </div>
      {method === "card" &&
        (detail.loading ? (
          <LoadingState>Загружаем реквизиты…</LoadingState>
        ) : detail.error ? (
          <ErrorState retry={detail.refresh}>Не удалось загрузить реквизиты.</ErrorState>
        ) : card?.card_number ? (
          <div className="fn-card">
            <span>
              <small>{card.recipient || "Карта организатора"}</small>
              <b>{card.card_number}</b>
            </span>
            <button
              type="button"
              aria-label="Скопировать номер карты"
              onClick={async () => {
                const copied = await copyToClipboard(card.card_number.replace(/\s+/g, ""));
                toast(copied ? "Номер карты скопирован" : "Выделите номер карты и скопируйте его");
              }}
            >
              <Copy size={20} />
            </button>
          </div>
        ) : (
          <small>Реквизиты не указаны. Уточните их у организатора.</small>
        ))}
      <p>
        Подтвердите, что уже передали деньги {method === "card" ? "на карту" : "наличными"}. Приложение не
        списывает средства.
      </p>
      <button
        className="fb-action"
        disabled={method === "card" && detail.loading}
        onClick={() => submit(method)}
      >
        <Check size={19} />
        Отметить оплату · {money(row.debt)}
      </button>
    </>
  );
}

function GameInfo({ item, club, personal }: { item: GameItem; club?: Club; personal: boolean }) {
  const { game: g, rows, bill } = item;
  const accounted = bill.net - bill.refund_due;
  const count = rows.filter((x) => x.included);
  return (
    <>
      <div className="fn-caption">
        <small>{date(g.at)}</small>
        <span>{g.provisional ? "Предоплата" : g.state === "cancelled" ? "Матч отменён" : g.state === "closed" ? "Сбор закрыт" : "Идёт сбор"}</span>
      </div>
      <section className="fn-collection">
        <div className="fn-caption">
          <b>{personal ? "Внесено" : "Собрано"}</b>
          <strong>
            {money(accounted)}{!g.provisional && " из " + money(bill.amount)}
          </strong>
        </div>
        {!g.provisional && bill.amount > 0 && <progress max={bill.amount} value={accounted} aria-label="Прогресс оплаты" />}
        <small>
          {g.provisional ? personal ? "Итоговая сумма зависит от числа участников." : "Выберите игрока и отметьте полученные деньги. Итоговый расчёт после игры."
            : g.state === "cancelled" ? "Проверьте возвраты по отменённому матчу" : personal
            ? "Ваши записи и добавленные друзья"
            : `Оплатили ${count.filter((r) => !r.debt).length} из ${count.length} · Аренда ${money(g.total)} · Округление ${money(g.rounding)}`}
        </small>
        {(bill.debt > 0 || bill.refund_due > 0) && (
          <div className="fn-caption">
            {bill.debt > 0 && <b>Осталось {money(bill.debt)}</b>}
            {bill.refund_due > 0 && <b>К возврату {money(bill.refund_due)}</b>}
          </div>
        )}
      </section>
      {!personal && g.manager && (
        <>
          {g.missing && <p role="alert">Для части состава нет записи об оплате. Проверьте игру.</p>}
          {g.posted ? (
            <small>
              В кассе клуба из разницы · {money(g.in_cash)}.{" "}
              {g.in_cash > 0 && !g.eligible && "После изменения расчёта проверьте возврат в журнале клуба."}
            </small>
          ) : g.eligible && club?.rights.includes("confirm") ? (
            <Link className="games-action" to={"/cabinet/finance?club=" + club.id + "&game=" + g.id}>
              Внести {money(g.rounding)} в кассу «{club.name}»
            </Link>
          ) : (
            g.rounding > 0 &&
            club && (
              <small>
                Для внесения разницы в кассу закройте сбор, проверьте оплаты и возвраты. Нужно право
                подтверждения в кассе.
              </small>
            )
          )}
        </>
      )}
    </>
  );
}

export function GameBill({
  item,
  stale,
  club,
  personal,
  close,
  refresh,
}: {
  item: GameItem;
  stale?: string;
  club?: Club;
  personal: boolean;
  close: () => void;
  refresh: () => Promise<void>;
}) {
  const { game, rows } = item;
  const [picked, select] = useState<{ id: string; version: number }>();
  const [query, search] = useState("");
  const [onlyDue, filter] = useState(false);
  const { busy, error, run, clearError } = useVenueActions("/finance", refresh);
  const lock = useRef(false);
  const [marking, setMarking] = useState(false);
  const [failure, fail] = useState("");
  const { toast } = useToast();
  const blocked = busy || marking;
  const row = rows.find((x) => x.id === picked?.id);
  const history = useGameData<NonNullable<Line["history"]>>(
    row && row.version === picked?.version && !row.history
      ? "/finance/games/" + game.id + "/" + row.id + "/history?version=" + row.version
      : null,
    60000,
  );
  const changes = row?.history ?? history.data ?? [];
  const back = () => {
    select(undefined);
    clearError();
    fail("");
  };
  const visible = rows.filter(
    (r) =>
      (!onlyDue || r.debt > 0 || r.refund_due > 0 || (game.provisional && r.included && !r.net)) &&
      r.name.toLowerCase().includes(query.trim().toLowerCase()),
  );
  async function mark(method: "card" | "cash") {
    if (!row || !payable(game, row) || lock.current || row.version !== picked?.version) return;
    lock.current = true;
    setMarking(true);
    fail("");
    try {
      await apiRequest("/games/" + game.id + "/payment/status", {
        method: "POST",
        body: JSON.stringify({
          participant_id: row.id,
          payment_method: method,
          expected_version: row.version,
        }),
      });
      await refresh();
      back();
      toast("Оплата отмечена");
    } catch (e) {
      fail(e instanceof Error ? e.message : "Не удалось отметить оплату");
      await refresh();
    } finally {
      lock.current = false;
      setMarking(false);
    }
  }
  return (
    <ModalSheet
      key={picked?.id || "list"}
      open
      className="games-sheet fn-sheet board-form"
      title={picked ? row?.name || "Запись" : game.title}
      onClose={() => {
        if (!blocked) close();
      }}
    >
      <fieldset disabled={blocked} className="fb fn">
        {stale && <ErrorState retry={refresh}>{stale}</ErrorState>}
        {picked ? (
          <>
            <button className="fn-link" onClick={back}>
              <ArrowLeft size={17} /> {game.title}
            </button>
            {!row || row.version !== picked.version ? (
              <p role="alert">Запись изменилась. Вернитесь к списку и проверьте сумму.</p>
            ) : (
              <>
                <section className="fn-collection">
                  {!row.included && <small>Исключён из расчёта</small>}
                  {game.provisional && row.included ? <b>Внесено {money(row.net)}</b> : <Bill row={row} />}
                </section>
                {(error || failure) && <p role="alert">{error || failure}</p>}
                {personal && payable(game, row) && <Mark game={game} row={row} submit={mark} />}
                {!personal && game.manager && (row.debt > 0 || row.net > 0 || (game.provisional && row.included)) && (
                  <Adjustment row={row} game={game} run={run} done={back} />
                )}
                {personal && game.state === "closed" && row.debt > 0 && (
                  <small>Сбор закрыт. Попросите организатора отметить поступление.</small>
                )}
                {personal && row.refund_due > 0 && (
                  <small>Возврат отмечает организатор после передачи денег.</small>
                )}
                {history.loading && <LoadingState>Загружаем историю…</LoadingState>}
                {(history.error || history.stale) && (
                  <ErrorState retry={() => Promise.all([refresh(), history.refresh()])}>
                    {history.error || history.stale}
                  </ErrorState>
                )}
                {changes.length > 0 && (
                  <section className="fn-history">
                    <b>
                      <History size={17} /> История платежа
                    </b>
                    {changes
                      .slice()
                      .reverse()
                      .map((x, i) => (
                        <div key={i}>
                          <div className="fn-caption">
                            <span>{ledgerKinds[x.action] || x.action}</span>
                            <b>{money(x.delta)}</b>
                          </div>
                          <small>
                            {date(x.at)}{" "}
                            {x.method === "cash" ? "· наличные" : x.method === "card" ? "· карта" : ""}
                          </small>
                          {x.note && <p>{x.note}</p>}
                        </div>
                      ))}
                  </section>
                )}
              </>
            )}
          </>
        ) : (
          <>
            <GameInfo item={item} club={club} personal={personal} />
            {!personal && rows.length > 3 && (
              <div className="fn-find">
                <label className="games-search">
                  <Search size={16} />
                  <input
                    type="search"
                    value={query}
                    placeholder="Участник"
                    aria-label="Найти участника"
                    onChange={(e) => search(e.target.value)}
                  />
                </label>
                <button className="btn" aria-pressed={onlyDue} onClick={() => filter(!onlyDue)}>
                  Не закрыто
                </button>
              </div>
            )}
            <div className="fn-lines">
              {visible.map((r) => (
                <button
                  key={r.id}
                  className="fn-row"
                  onClick={() => select({ id: r.id, version: r.version })}
                >
                  <span className="fn-icon">{r.name.trim().slice(0, 1).toUpperCase()}</span>
                  <span className="fn-main">
                    {r.name}
                    <small>
                      {!r.included
                        ? "Исключён из расчёта"
                        : game.provisional && !r.net ? "Отметить предоплату" : personal && payable(game, r)
                          ? "Отметить оплату"
                          : r.net > 0 && r.debt
                            ? "Внесено " + money(r.net)
                            : r.mine && !personal
                              ? "Моя запись"
                              : "История и расчёт"}
                    </small>
                  </span>
                  <span
                    className="fn-price"
                    data-due={!!r.debt || undefined}
                    data-refund={!!r.refund_due || undefined}
                  >
                    {money(r.debt || r.refund_due || r.net || r.returned)}
                    <small>
                      {r.debt
                        ? "Долг"
                        : r.refund_due
                          ? "К возврату"
                          : r.net
                            ? "Внесено"
                            : r.returned
                              ? "Возвращено"
                              : game.provisional ? "Ожидается" : "Закрыто"}
                    </small>
                  </span>
                  <ChevronRight size={16} />
                </button>
              ))}
              {!visible.length && <p>Нет подходящих записей.</p>}
            </div>
          </>
        )}
        <Link className="games-secondary" to={"/cabinet/games/" + game.id}>
          <Shield size={18} />К игре
        </Link>
      </fieldset>
    </ModalSheet>
  );
}
