import { useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { Megaphone, Plus } from "lucide-react";
import { useGameData } from "../hooks/useGameData";
import type { Call, Me, Person, Contact, Report } from "../types/community";
import { CallForm, CallItem } from "../components/community/Calls";
import { Complaints, Connection, Player, Settings } from "../components/community/People";
import { base, Filters, PageList, useActions } from "../components/community/shared";

const tabs = {
  calls: "Кличи",
  players: "Игроки",
  mine: "Мои заявки",
  contacts: "Связи",
  settings: "Карточка",
  safety: "Безопасность",
  new: "Новый клич",
};
type Tab = keyof typeof tabs;

export default function CommunityPage() {
  const [params, setParams] = useSearchParams();
  const section = params.get("tab");
  const tab = (Object.keys(tabs) as Tab[]).find((key) => key === section) ?? "calls";
  const me = useGameData<Me>(base + "/me", 60000);
  return (
    <CommunitySection
      key={tab}
      tab={tab}
      me={me}
      go={(next) => setParams(next === "calls" ? {} : { tab: next })}
    />
  );
}

function CommunitySection({ tab, me, go }: {
  tab: Tab;
  me: ReturnType<typeof useGameData<Me>>;
  go: (next: Tab) => void;
}) {
  const [query, setQuery] = useState("");
  const [offset, setOffset] = useState(0);
  const path = tab === "calls" || tab === "mine" ? "calls" : tab === "safety" ? "reports" : tab;
  const feed = useGameData<(Call | Person | Contact | Report)[]>(
    ["settings", "new"].includes(tab)
      ? null
      : base + "/" + path + "?" + query + "&offset=" + offset + (tab === "mine" ? "&mine=true" : ""),
  );
  const { run, busy } = useActions(async () => {
    await Promise.all([me.refresh(), feed.refresh()]);
  });
  const data = me.data;
  if (!data) return <p>{me.error || "Открываем сообщество…"}</p>;
  const list = feed.data ?? [];
  return (
    <section className="fb cm cm-page">
      <div className="cm-row">
        <h1>
          <Megaphone size={26} /> Сообщество
        </h1>
        {data.card && !data.limited && (
          <button className="btn primary" onClick={() => go("new")}>
            <Plus size={18} />
            Клич
          </button>
        )}
      </div>
      <nav className="cm-row" aria-label="Сообщество">
        {(Object.keys(tabs) as Tab[])
          .filter((t) => t !== "new" && (!data.limited || t === "safety" || t === "settings"))
          .map((t) => (
            <button
              key={t}
              aria-pressed={tab === t}
              className={tab === t ? "btn active" : "btn secondary"}
              onClick={() => go(t)}
            >
              {tabs[t]}
            </button>
          ))}
      </nav>
      {data.limited && <p>Доступ временно ограничен. Подробности в разделе «Безопасность».</p>}
      {!data.card && !["settings", "safety"].includes(tab) && (
        <section className="fb-panel">
          <h2>Найти партнёров для игры</h2>
          <p>
            Для откликов и приглашений нужна игровая карточка. В каталоге она появится только по вашему
            выбору.
          </p>
          <button className="fb-action" onClick={() => go("settings")}>
            Заполнить карточку
          </button>
        </section>
      )}
      <fieldset className="cm-body" disabled={busy} key={tab}>
        {tab === "settings" && <Settings me={data} run={run} done={() => go("calls")} />}
        {tab === "new" && !data.limited && data.card && <CallForm me={data} run={run} done={() => go("mine")} />}
        {(tab === "calls" || tab === "players") && (
          <Filters
            me={data}
            calls={tab === "calls"}
            submit={(q) => {
              setOffset(0);
              setQuery(q);
            }}
          />
        )}
        {feed.error && <p role="alert">{feed.error}</p>}
        {feed.loading && <small>Загружаем…</small>}
        {feed.data &&
          (["calls", "mine", "players"].includes(tab) ? (
            <PageList offset={offset} set={setOffset} count={list.length}>
              {tab === "players"
                ? (list as Person[])
                    .slice(0, 30)
                    .map((p) => <Player key={p.id} p={p} me={data} run={run} />)
                : (list as Call[])
                    .slice(0, 30)
                    .map((row) => <CallItem key={row.id} row={row} run={run} me={data} />)}
            </PageList>
          ) : tab === "contacts" ? (
            <>
              {!list.length && <p>Здесь появятся приглашения, друзья и подписки.</p>}
              {(list as Contact[]).map((item) => (
                <Connection key={item.id} item={item} run={run} />
              ))}
            </>
          ) : (
            <Complaints me={data} rows={list as Report[]} run={run} />
          ))}
      </fieldset>
      <Link to="/games">К списку игр</Link>
    </section>
  );
}
