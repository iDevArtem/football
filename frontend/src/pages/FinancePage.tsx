import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronRight,
  ClipboardList,
  CreditCard,
  Dumbbell,
  Goal,
  MapPin,
  ReceiptText,
  Search,
  Shield,
  SlidersHorizontal,
  Wallet,
  X,
} from "lucide-react";
import { useGameData } from "../hooks/useGameData";
import { useAuth } from "../hooks/useAuth";
import { BoardFrame } from "../components/home/BoardFrame";
import { ClubCrest } from "../components/ui/ClubCrest";
import { ModalSheet } from "../components/ui/ModalSheet";
import { money } from "../components/venues/shared";
import { date } from "../components/community/shared";
import { Bill } from "../components/finance/shared";
import {
  activity,
  categories,
  feeSummary,
  filters,
  financeTab,
  isFrozen,
  matches,
  serviceRoute,
  states,
  tabs,
  titles,
  totals,
  type Activity,
  type Filter,
  type Tab,
} from "../components/finance/ledger";
import { GameBill } from "../components/finance/GameBill";
import ClubCash from "../components/finance/ClubCash";
import PreviewPanel from "../components/finance/Preview";
import type { Dashboard } from "../types/finance";
import "../styles/boardForms.css";
import "../components/finance/board.css";

const icons = {
  game: Goal,
  fee: Shield,
  lesson: Dumbbell,
  archive: ReceiptText,
  order: ClipboardList,
  booking: MapPin,
};
const empty = {
  personal: "Здесь появятся ваши оплаты за игры, взносы и услуги.",
  games: "Когда вы начнёте сбор за игру, здесь появятся платежи участников.",
  work: "Здесь появятся расчёты с клиентами за брони, тренировки и услуги.",
  clubs: "Здесь появятся взносы и кассы клубов, в которых вы состоите.",
};

function Summary({ tab, items }: { tab: Tab; items: Activity[] }) {
  const bill = totals(items.map((x) => x.bill));
  const mine = tab === "personal" || tab === "clubs";
  return (
    <aside className="fn-wallet" aria-label={titles[tab]}>
      <span className="fn-art" aria-hidden="true" />
      <div className="fn-wallet-name">
        <Wallet size={21} />
        {titles[tab]}
      </div>
      <div className="fn-primary">
        <span>{mine ? "К оплате" : "К получению"}</span>
        <b>{money(bill.debt)}</b>
      </div>
      <div className="fn-pair">
        <span>
          К возврату<b>{money(bill.refund_due)}</b>
        </span>
        <span>
          {mine ? "Внесено" : "Получено"}
          <b>{money(bill.net)}</b>
        </span>
      </div>
    </aside>
  );
}
function Row({ item, filter, open }: { item: Activity; filter: Filter; open: () => void }) {
  const { bill: b } = item;
  const Icon = icons[item.type === "service" ? item.op.kind : item.type];
  const frozen = isFrozen(item),
    missing = item.type === "game" && item.incomplete;
  const due = b.debt > 0,
    refund = b.refund_due > 0;
  const showRefund = refund && (!due || filter === "refund_due");
  const status = frozen
    ? "На проверке"
    : showRefund
      ? "К возврату"
      : due
        ? "Долг"
        : missing
          ? "Проверить"
          : b.returned && !b.net
            ? "Возвращено"
            : b.net
              ? "Внесено"
              : item.type === "game" && item.game.provisional ? "Предоплата" : "Закрыто";
  const deadline = item.type === "fee" && item.fee.until && due;
  return (
    <button className="fn-row" onClick={open} aria-haspopup="dialog">
      <span className="fn-icon">
        <Icon size={21} />
      </span>
      <span className="fn-main">
        {item.title}
        <small>
          {item.caption} · {deadline ? "до " : ""}
          {new Date(deadline && item.type === "fee" ? item.fee.until : item.at).toLocaleDateString("ru-RU", {
            day: "numeric",
            month: "short",
          })}
        </small>
        {due && refund && (
          <small>{showRefund ? "Долг " + money(b.debt) : "К возврату " + money(b.refund_due)}</small>
        )}
      </span>
      <span
        className="fn-price"
        data-due={(due && !showRefund) || undefined}
        data-refund={showRefund || undefined}
      >
        {money(showRefund ? b.refund_due : b.debt || b.net || b.returned)}
        <small>{status}</small>
      </span>
      <ChevronRight size={16} />
    </button>
  );
}

function Receipt({ item, close, work }: { work: boolean; item: Exclude<Activity, { type: "game" }>; close: () => void }) {
  const fee = item.type === "fee" ? item.fee : null;
  const op = item.type === "service" ? item.op : null;
  const route = op && serviceRoute(op, work);
  const kind = op ? categories[op.kind] : "Взнос";
  return (
    <ModalSheet open className="games-sheet fn-sheet board-form" title={kind} onClose={close}>
      <div className="fb fn">
        <h2>{item.title}</h2>
        <p>{date(item.at)}</p>
        {item.type === "fee" && <b>{item.club.name}</b>}
        {fee?.cancelled ? <b>Взнос отменён</b> : fee?.until ? <b>Срок оплаты · {date(fee.until)}</b> : null}
        {op && (
          <p>
            {states[op.state] || op.state} · № {op.entry || op.id.slice(-6)}
          </p>
        )}
        <div className="fn-collection">
          <Bill row={item.bill} frozen={isFrozen(item)} />
        </div>
        {item.type === "fee" ? (
          <Link className="games-action" to={"?club=" + item.club.id + "&fees=1"}>
            Открыть взносы
          </Link>
        ) : route ? (
          <Link className="games-action" to={route}>
            {op.venue
              ? "Открыть брони"
              : op.kind === "order"
                ? "Открыть заказ"
                : "К тренировке"}
          </Link>
        ) : null}
      </div>
    </ModalSheet>
  );
}

function Workspace({ work }: { work: boolean }) {
  const [params, show] = useSearchParams();
  const feed = useGameData<Dashboard>("/finance?summary=true" + (work ? "&work=1" : "&player=1"), 30000);
  const [searching, setSearching] = useState(false);
  const [q, setQuery] = useState("");
  const data = feed.data;
  if (!data)
    return (
      <div className="games-board fn-loader">
        <h1>Финансы</h1>
        {feed.error ? (
          <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
        ) : (
          <LoadingState>Загружаем расчёты…</LoadingState>
        )}
      </div>
    );
  const tab = financeTab(params, data);
  const preview = data.admin && params.get("tab") === "preview" && !params.has("club");
  const clubId = params.get("club");
  const club = data.clubs.find((c) => c.id === clubId);
  const items = activity(data, tab, clubId);
  const filter = (Object.keys(filters) as Filter[]).find((f) => f === params.get("filter")) || "all";
  const game = params.get("game");
  const current = game
    ? items.find((x) => x.type === "game" && x.game.id === game)
    : items.find((x) => x.key === params.get("item"));
  const visible = items.filter((x) => matches(x, filter, q));
  const clubs = data.clubs.filter((c) => c.name.toLowerCase().includes(q.trim().toLowerCase()));
  function change(t: Tab) {
    setQuery("");
    setSearching(false);
    show({ tab: t }, { replace: true });
  }
  function close() {
    const next = new URLSearchParams(params);
    next.delete("game");
    next.delete("item");
    next.set("tab", tab);
    show(next, { replace: true });
  }
  function filterBy(f: Filter) {
    show({ tab, filter: f }, { replace: true });
  }
  const clubTab = tab === "clubs";
  return (
    <>
      <div className="fn-layout">
        <Summary tab={tab} items={items} />
        <section className="fn-board" aria-label="Финансы">
          <header className="games-heading">
            {clubId ? (
              <button className="fn-back" onClick={() => change("clubs")}>
                <ArrowLeft size={18} />
                Кассы
              </button>
            ) : (
              <h1>{work ? "Расчёты с клиентами" : "Финансы"}</h1>
            )}
            {clubId ? (
              <Link className="fn-link" to="/cabinet/finance">
                Мои платежи
              </Link>
            ) : (
              <>
                {data.admin && (
                  <button
                    className="games-adjust"
                    title="Проверка тарифов"
                    aria-label="Проверка тарифов"
                    onClick={() => show({ tab: "preview" }, { replace: true })}
                  >
                    <SlidersHorizontal size={19} />
                  </button>
                )}
                <button
                  className="games-adjust"
                  aria-label={searching ? "Закрыть поиск" : "Поиск"}
                  onClick={() => {
                    setSearching(!searching);
                    setQuery("");
                  }}
                >
                  {searching ? <X size={19} /> : <Search size={20} />}
                </button>
              </>
            )}
          </header>
          {!clubId && !work && (
            <nav className="games-tabs" aria-label="Разделы финансов">
              {(Object.keys(tabs) as Tab[]).filter(k => k !== "work").map((k) => (
                <button
                  key={k}
                  aria-pressed={k === tab}
                  aria-label={k === "clubs" ? "Кассы клубов" : titles[k]}
                  onClick={() => change(k)}
                >
                  {tabs[k]}
                </button>
              ))}
            </nav>
          )}
          {searching && !clubId && (
            <label className="games-search">
              <Search size={18} />
              <input
                autoFocus
                type="search"
                value={q}
                onChange={(e) => setQuery(e.target.value)}
                aria-label="Поиск по разделу"
                placeholder={clubTab ? "Название клуба" : "Название или участник"}
              />
            </label>
          )}
          <div className="fn-scroll" key={clubId || tab + filter} tabIndex={0}>
            {feed.error && <p role="alert">{feed.error}</p>}
            {feed.stale && <ErrorState retry={feed.refresh}>{feed.stale}</ErrorState>}
            {clubTab ? (
              clubId ? (
                club ? (
                  <ClubCash
                    key={club.id}
                    club={club.id}
                    game={data.games.find((g) => g.id === game && g.club === club.id && g.manager)}
                    onChange={feed.refresh}
                    startFees={params.get("fees") === "1"}
                  />
                ) : (
                  <p role="alert">Касса недоступна. Проверьте членство в клубе.</p>
                )
              ) : (
                <>
                  <h2>Кассы клубов</h2>
                  {!clubs.length && <p>{q ? "Клубы не найдены" : empty.clubs}</p>}
                  <div className="fn-lines">
                    {clubs.map((c) => {
                      const fees = totals(c.fees.map(feeSummary));
                      return (
                        <Link className="fn-row" key={c.id} to={"?club=" + c.id}>
                          <ClubCrest clubId={c.id} name={c.name} size={44} />
                          <span className="fn-main">
                            {c.name}
                            <small>{c.rights.includes("read") ? "Касса и взносы" : "Мои взносы"}</small>
                          </span>
                          {(fees.debt > 0 || fees.refund_due > 0) && (
                            <span className="fn-price" data-due={fees.debt > 0 || undefined}>
                              {money(fees.debt || fees.refund_due)}
                              <small>{fees.debt ? "Мой долг" : "К возврату"}</small>
                            </span>
                          )}
                          <ChevronRight size={18} />
                        </Link>
                      );
                    })}
                  </div>
                  <p>
                    Каждому участнику видны его взносы. Журнал и остаток доступны по правам, которые выдаёт
                    владелец клуба.
                  </p>
                </>
              )
            ) : (
              <>
                <div className="fn-filters" role="group" aria-label="Статус расчёта">
                  {(Object.keys(filters) as Filter[]).map((f) => (
                    <button key={f} aria-pressed={filter === f} onClick={() => filterBy(f)}>
                      {filters[f]}
                    </button>
                  ))}
                </div>
                <div className="fn-lines">
                  {visible.map((x) => (
                    <Row
                      key={x.key}
                      item={x}
                      filter={filter}
                      open={() => {
                        const next = new URLSearchParams({ tab, filter });
                        if (x.type === "game") next.set("game", x.game.id);
                        else next.set("item", x.key);
                        show(next, { replace: true });
                      }}
                    />
                  ))}
                </div>
                {!visible.length && (
                  <div className="fn-empty">
                    {filter === "debt" ? <Check size={32} /> : <ReceiptText size={32} />}
                    <b>
                      {q
                        ? "Ничего не найдено"
                        : filter === "debt"
                          ? "Долгов нет"
                          : filter === "refund_due"
                            ? "Возвратов нет"
                            : filter === "settled"
                              ? "Нет закрытых расчётов"
                              : "Пока нет платежей"}
                    </b>
                    {q || filter !== "all" ? (
                      <button className="fn-link" onClick={() => change(tab)}>
                        Показать все
                      </button>
                    ) : (
                      <p>{empty[tab]}</p>
                    )}
                  </div>
                )}
                {tab === "personal" && !!visible.length && (
                  <p>Здесь ваши платежи и записи друзей, которых вы добавили в игры.</p>
                )}
              </>
            )}
            {!clubId && (
              <small className="fn-stamp">
                <CalendarDays size={15} />
                На {date(data.as_of)} · Без банковских списаний
              </small>
            )}
          </div>
        </section>
      </div>
      <Presence>{preview ? (
        <ModalSheet
          open
          title="Для администратора"
          className="games-sheet fn-sheet board-form"
          onClose={() => change("personal")}
        >
          <div className="fb cm fn">
            <PreviewPanel />
          </div>
        </ModalSheet>
      ) : (
        !clubTab &&
        (game || params.get("item")) &&
        (current ? (
          current.type === "game" ? (
            <GameBill
              key={current.key + tab}
              item={current}
              stale={feed.stale}
              club={data.clubs.find((c) => c.id === current.game.club)}
              personal={tab === "personal"}
              close={close}
              refresh={feed.refresh}
            />
          ) : (
            <Receipt work={work} item={current} close={close} />
          )
        ) : (
          <ModalSheet open title="Расчёт недоступен" className="games-sheet fn-sheet" onClose={close}>
            <p>Запись не найдена в этом разделе.</p>
            <button className="games-secondary" onClick={close}>
              К списку
            </button>
          </ModalSheet>
        ))
      )}</Presence>
    </>
  );
}
export default function FinancePage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const work = params.get("tab") === "work" && !params.get("club");
  return (
    <BoardFrame
      work={work ? "finance" : undefined}
      className="fin-page"
      city={user.city}
      location={
        <Link className="call-location" to="/cabinet/profile">
          <ArrowLeft size={18} />
          <span>К профилю</span>
        </Link>
      }
      shortcut={
        <Link
          className="games-history"
          title="Мои реквизиты"
          aria-label="Мои реквизиты"
          to="/cabinet/profile?tab=personal"
        >
          <CreditCard size={21} />
        </Link>
      }
    >
      <Workspace key={user.id + work} work={work} />
    </BoardFrame>
  );
}
