import { LoadingState } from "../ui/Feedback";
import { Fragment, useEffect, useLayoutEffect, useRef, useState } from "react";
import { Link } from "react-router-dom";
import { ArrowUp, ChevronLeft, Ellipsis, MessageCircle } from "lucide-react";
import { useAuth } from "../../hooks/useAuth";
import { useGameData } from "../../hooks/useGameData";
import type { Me } from "../../types/community";
import { Safety, type Run } from "../community/shared";
import { ModalSheet } from "../ui/ModalSheet";
import { Portrait } from "./Footballer";
import { chatAppearance, reactions, type ChatPage, type Message, type Reaction } from "./chat";
import { chatPath, type useFieldChat } from "./useFieldChat";

interface Props {
  city: string;
  chat: ReturnType<typeof useFieldChat>;
  close: () => void;
  me?: Me;
  run?: Run;
  busy?: boolean;
  demo?: boolean;
}

const time = new Intl.DateTimeFormat("ru", { hour: "2-digit", minute: "2-digit" });

function MessageRow({ message, actions }: { message: Message; actions?: () => void }) {
  const { mine, name, text, reaction, at } = message;
  return (
    <li className="chat-row" data-mine={mine}>
      <Portrait {...chatAppearance(message)} />
      <div>
        <div className="chat-who">
          <b>{mine ? "Вы" : name}</b>
          <time dateTime={new Date(at).toISOString()}>{time.format(at)}</time>
        </div>
        <div className="chat-text">
          {reaction ? (
            <span role="img" aria-label={reactions[reaction]}>
              {reaction}
            </span>
          ) : (
            text
          )}
        </div>
      </div>
      {actions && (
        <button aria-label={"Действия с сообщением · " + name} onClick={actions}>
          <Ellipsis size={18} />
        </button>
      )}
    </li>
  );
}

export function FieldChat({ city, chat, close, me, demo, run, busy }: Props) {
  const { user } = useAuth();
  const [draft, setDraft] = useState("");
  const [focused, setFocused] = useState(false);
  const writing = focused && !!draft.trim();
  useLayoutEffect(() => {
    chat.setComposing(writing);
    return () => chat.setComposing(false);
  }, [writing, chat.setComposing]);
  const [cursor, setCursor] = useState<string>();
  const [target, setTarget] = useState<string>();
  const [pinned, pin] = useState(true);
  const scroll = useRef<HTMLDivElement>(null);
  const header = useRef<HTMLElement>(null);
  const history = useGameData<ChatPage>(
    !demo && cursor ? chatPath + "?" + new URLSearchParams({ city, before: cursor }) : null,
    10000,
  );
  const items = cursor ? (history.data?.items ?? []) : chat.latest;
  const before = cursor ? history.data?.before : chat.before;
  const selected = items.find((m) => m.id === target);
  const loading = cursor ? history.loading : chat.loading;
  const failed = cursor ? history.error : chat.failed;
  const last = items[items.length - 1];
  const ready = demo || (me?.wide && me.card && user?.is_verified);
  useEffect(() => {
    const view = window.visualViewport;
    const dialog = header.current?.closest("dialog");
    if (!view || !dialog) return;
    const measure = () => {
      const bottom =
        view.scale === 1 ? Math.max(0, window.innerHeight - view.height - view.offsetTop) : 0;
      dialog.style.setProperty("--keyboard", bottom + "px");
      dialog.style.setProperty(
        "--available",
        (view.scale === 1 ? view.height : window.innerHeight) + "px",
      );
      if (pinned && scroll.current) scroll.current.scrollTop = scroll.current.scrollHeight;
    };
    measure();
    view.addEventListener("resize", measure);
    view.addEventListener("scroll", measure);
    return () => {
      view.removeEventListener("resize", measure);
      view.removeEventListener("scroll", measure);
    };
  }, [pinned]);
  useLayoutEffect(() => {
    const el = scroll.current;
    if (el && pinned) el.scrollTop = el.scrollHeight;
  }, [last?.id, pinned, selected?.id]);
  // Start each history page at its latest message.
  useEffect(() => {
    const el = scroll.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [cursor]);

  async function send(reaction?: Reaction) {
    const text = draft.trim();
    if (!reaction && !text) return;
    if (await chat.send(reaction ? { reaction } : { text })) {
      if (!reaction) setDraft((current) => (current === draft ? "" : current));
      setCursor(undefined);
      pin(true);
    }
  }

  return (
    <ModalSheet open onClose={close} className="field-chat" ariaLabel="Чат города">
      <header ref={header}>
        {selected ? (
          <button className="chat-return" onClick={() => setTarget(undefined)}>
            <ChevronLeft />К переписке
          </button>
        ) : (
          <>
            <h2>Чат города</h2>
            <small>
              {city}
              {demo ? " · Демо" : ""}
            </small>
          </>
        )}
      </header>
      {selected && run ? (
        <div className="chat-safety">
          <ul>
            <MessageRow message={selected} />
          </ul>
          <fieldset disabled={busy} className="fb cm">
            <Safety run={run} target={{ message: selected.id }} />
          </fieldset>
        </div>
      ) : (
        <>
          <div
            className="chat-scroll"
            ref={scroll}
            onScroll={(e) => {
              const el = e.currentTarget;
              pin(el.scrollHeight - el.clientHeight - el.scrollTop < 24);
            }}
          >
            {before && (
              <button
                className="chat-earlier"
                onClick={() => {
                  setCursor(before);
                  pin(true);
                }}
              >
                Более ранние сообщения
              </button>
            )}
            {loading ? (
              <LoadingState>Загружаем сообщения…</LoadingState>
            ) : failed ? (
              <button className="chat-earlier" onClick={cursor ? history.refresh : chat.retry}>
                {failed} · Повторить
              </button>
            ) : (
              !items.length &&
              !before && (
                <p className="chat-empty">
                  <MessageCircle />
                  Здесь пока тихо. Можно начать с приветствия!
                </p>
              )
            )}
            <ul role="log" aria-label="Сообщения" aria-live="polite">
              {items.map((message, i) => (
                <Fragment key={message.id}>
                  {new Date(message.at).toDateString() !==
                    new Date(i ? items[i - 1].at : Date.now()).toDateString() && (
                    <li className="chat-day">
                      {new Date(message.at).toLocaleDateString("ru", {
                        day: "numeric",
                        month: "long",
                        year: "numeric",
                      })}
                    </li>
                  )}
                  <MessageRow
                    message={message}
                    actions={!message.mine && run ? () => setTarget(message.id) : undefined}
                  />
                </Fragment>
              ))}
            </ul>
          </div>
          <footer>
            {(cursor || !pinned) && (
              <button
                className="chat-latest"
                onClick={() => {
                  setCursor(undefined);
                  pin(true);
                }}
              >
                К новым сообщениям ↓
              </button>
            )}
            {ready ? (
              <>
                <div className="chat-reactions" role="group" aria-label="Быстрые реакции">
                  {(Object.keys(reactions) as Reaction[]).map((symbol) => (
                    <button
                      key={symbol}
                      disabled={chat.busy}
                      aria-label={reactions[symbol]}
                      title={reactions[symbol]}
                      onClick={() => void send(symbol)}
                    >
                      {symbol}
                    </button>
                  ))}
                </div>
                {chat.error && <p role="alert">{chat.error}</p>}
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void send();
                  }}
                >
                  <input
                    value={draft}
                    onFocus={() => setFocused(true)}
                    onBlur={() => setFocused(false)}
                    onChange={(e) => setDraft(e.target.value)}
                    maxLength={180}
                    aria-label="Сообщение в чат города"
                    placeholder="Сообщение…"
                    autoComplete="off"
                    enterKeyHint="send"
                  />
                  <button
                    type="submit"
                    aria-label="Отправить сообщение"
                    disabled={chat.busy || !draft.trim()}
                  >
                    <ArrowUp />
                  </button>
                </form>
                <small>{demo ? "Переписка остаётся в демо" : "Всем на поле · " + me.card.alias}</small>
              </>
            ) : !me?.card ? (
              <Link to="/cabinet/community?tab=settings">Заполнить игровую карточку</Link>
            ) : !me.wide ? (
              <small>Писать в городском чате могут игроки 18+ с указанной возрастной группой.</small>
            ) : (
              <Link to="/cabinet/profile?tab=account">Подтвердить аккаунт для отправки</Link>
            )}
          </footer>
        </>
      )}
    </ModalSheet>
  );
}
