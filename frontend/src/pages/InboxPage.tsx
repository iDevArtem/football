import { Presence } from "../components/ui/Presence";
import { ErrorState, LoadingState } from "../components/ui/Feedback";
import { useEffect, useRef, useState } from "react";
import { Link, useLocation, useNavigate, useSearchParams } from "react-router-dom";
import {
  ArrowLeft,
  Bell,
  BellRing,
  CheckCheck,
  ChevronRight,
  Inbox,
  Search,
  Settings,
  X,
} from "lucide-react";
import { apiRequest } from "../api/client";
import { useAuth } from "../hooks/useAuth";
import { useGameData } from "../hooks/useGameData";
import { BoardFrame } from "../components/home/BoardFrame";
import { useToast } from "../components/ui/ToastContext";
import { ModalSheet } from "../components/ui/ModalSheet";
import { NoticeDetails, SymbolBadge } from "../components/inbox/NoticeDetails";
import {
  dateLabel,
  description,
  heading,
  inTab,
  matchesTopic,
  topics,
  tabFor,
  tabs,
  type Decision,
  type Tab,
} from "../components/inbox/notices";
import type { Inbox as InboxData, Notice } from "../types/inbox";
import "../styles/boardForms.css";
import "../components/inbox/inbox.css";

const base = "/community/inbox";
const empty = {
  all: "Пока нет уведомлений",
  requests: "Нет входящих заявок",
  invites: "Нет приглашений",
  sent: "Нет отправленных заявок",
};

function Messages({ work }: { work: boolean }) {
  const navigate = useNavigate();
  const feed = useGameData<InboxData>(base + (work ? "?scope=work" : "?scope=player"), 30000);
  const [params, show] = useSearchParams();
  const fromField = useRef(useLocation().state?.notice);
  const tab = work ? "all" : tabFor(params.get("tab"));
  const unread = params.get("unread") === "1" && tab !== "sent";
  const [search, setSearch] = useState<string>();
  const [selected, pick] = useState<string>();
  const [all, confirmAll] = useState<string[]>();
  const [busy, saving] = useState(false);
  const lock = useRef(false);
  const [error, fail] = useState("");
  const { toast } = useToast();
  const data = feed.data;
  const current = data?.items.find((item) => item.id === selected);
  const [seen, remember] = useState<Set<string>>(new Set());
  const items =
    data?.items.map((item) => (!item.read && seen.has(item.id) ? { ...item, read: true } : item)) ?? [];
  const fresh = items.filter((row) => !row.read);
  const topic = work ? null : params.get("topic");
  const club = work ? null : params.get("club");
  const visible = items.filter((row) => matchesTopic(row, topic, club) && inTab(row, tab, unread, search ?? ""));
  function filter(topic: string) {
    const next = new URLSearchParams(params);
    next.delete("club");
    if (topic) next.set("topic", topic);
    else next.delete("topic");
    show(next, { replace: true });
  }
  function change(value: Tab, only = false) {
    setSearch(undefined);
    const next = new URLSearchParams({ tab: value });
    if (work) next.set("work", "1");
    if (topic && value !== tab && !only) next.set("topic", topic);
    if (only) next.set("unread", "1");
    show(next, { replace: true });
  }
  async function mark(ids: string[]) {
    try {
      for (let i = 0; i < ids.length; i += 500) {
        const batch = ids.slice(i, i + 500);
        await apiRequest(base + "/read", { method: "POST", body: JSON.stringify({ ids: batch }) });
        remember((previous) => new Set([...previous, ...batch]));
      }
    } catch {
      toast("Не удалось отметить прочитанным. Попробуйте ещё раз.", "error");
    }
  }
  function open(row: Notice) {
    fail("");
    pick(row.id);
    if (!row.read) void mark([row.id]);
  }
  useEffect(() => {
    if (!data || !fromField.current) return;
    const row = data.items.find(item => item.id === fromField.current);
    fromField.current = undefined;
    if (row?.kind === "match") open(row);
  }, [data]);
  async function submit(action: Decision) {
    if (lock.current) return false;
    lock.current = true;
    saving(true);
    fail("");
    try {
      const result = await apiRequest<{ status?: string; club?: string; game?: string }>(action.path, {
        method: action.method ?? "POST",
        body: action.method === "DELETE" ? undefined : JSON.stringify(action.body ?? {}),
      });
      pick(undefined);
      toast(
        result.status === "reserve"
          ? "Вы в резерве"
          : result.status === "confirmed"
            ? "Вы в составе"
            : action.message,
      );
      if (result.game) navigate("/cabinet/games/" + encodeURIComponent(result.game));
      else if (result.club) navigate("/cabinet/clubs/" + encodeURIComponent(result.club));
      return true;
    } catch (e) {
      const msg = e instanceof Error ? e.message : "Не удалось выполнить действие";
      fail(msg);
      toast(msg, "error");
      return false;
    } finally {
      await feed.refresh();
      lock.current = false;
      saving(false);
    }
  }
  let previous = "";
  return (
    <>
      {data && (!work || !!items.length || unread) && (
        <button
          className="ib-counter"
          aria-pressed={unread}
          onClick={() => change("all", !unread)}
          aria-label={unread ? "Показать все уведомления" : "Только непрочитанные · " + fresh.length}
        >
          <span>{fresh.length ? <BellRing /> : <Bell />}</span>
          <div>
            <b>{fresh.length ? "Непрочитанные" : "Всё прочитано"}</b>
            <small>{unread ? "Показать все" : "Центр уведомлений"}</small>
          </div>
          {fresh.length > 0 && <strong>{fresh.length}</strong>}
        </button>
      )}
      <section className="games-board ib-panel" aria-label="Центр уведомлений">
        <header className="games-heading">
          <h1>{work ? "Заявки клиентов" : "Уведомления"}</h1>
          {data && (
            <>
              <button
                className="games-adjust"
                aria-label={search === undefined ? "Поиск" : "Закрыть поиск"}
                onClick={() => setSearch(search === undefined ? "" : undefined)}
              >
                {search === undefined ? <Search size={19} /> : <X size={19} />}
              </button>
              <button
                className="games-adjust"
                title="Отметить всё прочитанным"
                aria-label="Отметить всё прочитанным"
                disabled={busy || !fresh.length}
                onClick={() => confirmAll(fresh.map((r) => r.id))}
              >
                <CheckCheck size={21} />
              </button>
            </>
          )}
        </header>
        {!data ? (
          feed.error ? (
            <ErrorState retry={feed.refresh}>{feed.error}</ErrorState>
          ) : (
            <LoadingState>Загружаем уведомления…</LoadingState>
          )
        ) : (
          <>
            {!work && <nav className="games-tabs" aria-label="Разделы уведомлений">
              {(Object.keys(tabs) as Tab[]).map((k) => (
                <button
                  key={k}
                  aria-pressed={tab === k}
                  aria-label={k === "sent" ? "Мои отправленные" : tabs[k]}
                  onClick={() => change(k)}
                >
                  {tabs[k]}
                </button>
              ))}
            </nav>}
            {search !== undefined && (
              <label className="games-search">
                <Search size={17} />
                <input
                  type="search"
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  placeholder={work ? "Площадка или услуга" : "Игрок, клуб или событие"}
                  aria-label="Найти уведомление"
                  autoFocus
                />
              </label>
            )}
            <div className="games-list ib-list" tabIndex={0} key={tab + unread + topic}>
              {!work && <div className="ib-filter">
                <select aria-label="Тип события" value={topic || ""} onChange={(e) => filter(e.target.value)}>
                  <option value="">Все события</option>
                  {Object.entries(topics).map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                </select>
                {club && <button className="ib-reset" onClick={() => filter("clubs")}>Все клубы ×</button>}
              </div>}
              {feed.stale && <ErrorState retry={feed.refresh}>{feed.stale}</ErrorState>}
              {unread && (
                <button className="ib-reset" onClick={() => change(tab)}>
                  Непрочитанные <X size={16} />
                </button>
              )}
              {tab === "sent" && <p>Отправленные приглашения, заявки и предложения игр, которые ждут ответа.</p>}
              {visible.map((row) => {
                const label = dateLabel(row.at, data.as_of);
                const first = label !== previous;
                previous = label;
                return (
                  <div key={row.id}>
                    {first && <h2>{label}</h2>}
                    <button
                      className="ib-row"
                      disabled={busy}
                      aria-haspopup="dialog"
                      data-new={!row.read || undefined}
                      onClick={() => open(row)}
                    >
                      <SymbolBadge kind={row.kind} />
                      <span className="ib-text">
                        <b>{heading(row)}</b>
                        <small>{description(row)}</small>
                      </span>
                      <span className="ib-time">
                        {!!row.at && (
                          <time dateTime={new Date(row.at).toISOString()}>
                            {new Date(row.at).toLocaleTimeString("ru-RU", {
                              hour: "2-digit",
                              minute: "2-digit",
                            })}
                          </time>
                        )}
                        {row.read ? <ChevronRight size={16} /> : <i aria-label="Не прочитано" role="img" />}
                      </span>
                    </button>
                  </div>
                );
              })}
              {!visible.length && (
                <div className="ib-empty">
                  <Inbox size={34} />
                  <b>{search ? "Ничего не найдено" : unread ? "Всё прочитано" : work ? empty.requests : empty[tab]}</b>
                  {unread || search ? (
                    <button onClick={() => change(tab)}>Сбросить фильтры</button>
                  ) : work ? (
                    <Link to="/cabinet/profile?tab=work">Рабочие разделы</Link>
                  ) : (
                    <Link to={tab === "sent" ? "/cabinet/community?tab=players" : "/cabinet/community"}>
                      {tab === "sent" ? "Найти игроков" : "Посмотреть кличи"}
                    </Link>
                  )}
                </div>
              )}
            </div>
          </>
        )}
      </section>
      <Presence>{selected && (
        <NoticeDetails
          key={selected}
          row={current}
          busy={busy}
          error={error}
          run={submit}
          close={() => {
            if (!busy) pick(undefined);
          }}
        />
      )}</Presence>
      <Presence>{all && (
        <ModalSheet
          open
          title="Прочитать все?"
          className="games-sheet ib-sheet"
          onClose={() => {
            if (!busy) confirmAll(undefined);
          }}
        >
          <p>
            Непрочитанных уведомлений · {all.length}. {work
              ? "Заявки клиентов останутся в списке."
              : "Приглашения и заявки останутся в списке и будут ждать вашего ответа."}
          </p>
          <button
            className="games-action"
            disabled={busy}
            onClick={async () => {
              if (lock.current) return;
              lock.current = true;
              saving(true);
              try {
                await mark(all);
                confirmAll(undefined);
                await feed.refresh();
              } finally {
                lock.current = false;
                saving(false);
              }
            }}
          >
            Отметить всё прочитанным
          </button>
          <button className="games-secondary" disabled={busy} onClick={() => confirmAll(undefined)}>
            Отмена
          </button>
        </ModalSheet>
      )}</Presence>
    </>
  );
}

export default function InboxPage() {
  const { user } = useAuth();
  const [params] = useSearchParams();
  const work = params.get("work") === "1";
  return (
    <BoardFrame
      work={work ? "inbox" : undefined}
      className="ib-page"
      city={user.city}
      location={
        <Link to="/" className="call-location">
          <ArrowLeft size={18} />
          <span>На поле</span>
        </Link>
      }
      shortcut={
        <Link
          to="/cabinet/profile?tab=notifications"
          className="games-history"
          aria-label="Настроить уведомления"
          title="Настроить уведомления"
        >
          <Settings size={21} />
        </Link>
      }
    >
      <Messages key={work ? "work" : "player"} work={work} />
    </BoardFrame>
  );
}
