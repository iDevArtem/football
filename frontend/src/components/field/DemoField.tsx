import { Presence } from "../ui/Presence";
import { lazy, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CallForm } from "../community/Calls";
import { date, val } from "../community/shared";
import { prefersReducedMotion } from "../home/homeUtils";
import { ModalSheet } from "../ui/ModalSheet";
import { CallChoices, CallDock, CallHeader } from "./CallField";
import { demoCalls, publishDemoCall, replyInDemo, type DemoCall } from "./demo";
import { GroupView } from "./GroupView";
import { FieldChat } from "./FieldChat";
import { useFieldChat } from "./useFieldChat";
import { FieldPark, Playground } from "./Playground";
import { group } from "./players";

const DemoMap = lazy(() => import("../city/CityMap").then(module => ({ default: module.DemoMap })));

const titles = {
  chat: "Чат города",
  list: "Поле города",
  new: "Новый клич",
  details: "Клич",
  game: "Создать игру",
  match: "Игра",
};

export default function DemoField() {
  const [params, setParams] = useSearchParams();
  const [rows, setRows] = useState(demoCalls);
  const [selected, select] = useState<string>();
  const [panel, open] = useState<keyof typeof titles>();
  const [paused, setPaused] = useState(prefersReducedMotion);
  const row = rows.find((c) => c.id === selected);
  const chatting = panel === "chat";
  const chat = useFieldChat(rows[0].city, rows, chatting, "demo");
  const playing = rows.find((c) => !c.mine && c.response === "accepted");

  function show(key?: string) {
    open(undefined);
    select(key);
  }

  function update(next: DemoCall) {
    setRows(rows.map((c) => (c.id === next.id ? next : c)));
  }

  if (params.get("map") === "1") {
    return (
      <DemoMap
        rows={rows}
        close={(id) => {
          show(id);
          setParams({ mode: "demo" }, { replace: true });
        }}
      />
    );
  }
  return (
    <main className="overhead call-field" data-chat={chatting || undefined}>
      <CallHeader demoCalls={() => open("list")} frozen={paused} toggle={() => setPaused(!paused)} />
      <FieldPark>
        <Playground
          rows={rows}
          selected={selected}
          select={show}
          speech={chat.speech}
          paused={paused || (!!panel && !chatting)}
        />
      </FieldPark>
      <Presence>{row && (
        <GroupView
          key={row.id}
          demo
          row={row}
          team={rows.indexOf(row)}
          paused={paused || !!panel}
          back={() => show()}
          details={() => open("details")}
          switching={!!playing}
          create={row.mine && !row.linked ? () => open("game") : undefined}
          preview={row.match ? () => open("match") : undefined}
          respond={(name, key) => {
            if (row.mine) update(replyInDemo(row, key, name === "reject"));
            else setRows(rows.map((c) => (c === row || c === playing ? replyInDemo(c) : c)));
          }}
        />
      )}</Presence>
      <CallDock demo city={rows[0].city} count={String(rows.length)} open={open} unread={false} />
      <Presence>{chatting && <FieldChat demo city={rows[0].city} chat={chat} close={() => open(undefined)} />}</Presence>
      <Presence>{panel === "new" && rows.length < 6 && (
        <CallForm
          demo
          me={{ wide: true, clubs: [], games: [] }}
          city={rows[0].city}
          area="Центр"
          close={() => open(undefined)}
          publish={(body) => {
            const next = publishDemoCall(body, rows.length);
            setRows([...rows, next]);
            show(next.id);
            return true;
          }}
        />
      )}</Presence>
      <ModalSheet
        open={!!panel && !chatting && (panel !== "new" || rows.length === 6)}
        onClose={() => open(undefined)}
        className="over-info call-sheet"
        title={panel === "list" ? rows[0].city : panel && titles[panel]}
      >
        <div className="fb cm">
          <small>Демо · Все действия остаются на этом экране</small>
          {panel === "list" && (
            <>
              <CallChoices rows={rows} choose={show} />
              <button
                className="btn secondary"
                onClick={() => {
                  chat.reset();
                  setRows(demoCalls());
                  show();
                }}
              >
                Начать заново
              </button>
            </>
          )}
          {panel === "new" && rows.length === 6 && (
            <>
              <p>На поле уже шесть кличей. Можно начать демо заново.</p>
              <button
                className="btn secondary"
                onClick={() => {
                  chat.reset();
                  setRows(demoCalls());
                  show();
                }}
              >
                Начать заново
              </button>
            </>
          )}
          {panel === "details" && row && (
            <>
              <h2>{row.description}</h2>
              <small>
                {row.area} · {date(row.start)} · Свободно мест — {row.left}
              </small>
              <b>
                На поле · {group(row).length} из {row.places + 1}
              </b>
              <div className="cm-row">
                <b>{row.name}</b>
                <small>Автор · На поле</small>
              </div>
              {row.replies
                .filter((r) => r.state === "accepted")
                .map((r) => (
                  <div className="cm-row" key={r.key}>
                    <b>{r.name}</b>
                    <small>На поле</small>
                  </div>
                ))}
              <button className="fb-action" onClick={() => open(undefined)}>
                К группе
              </button>
            </>
          )}
          {panel === "game" && row?.mine && (
            <form
              className="fb"
              onSubmit={(e) => {
                e.preventDefault();
                const data = new FormData(e.currentTarget);
                update({
                  ...row,
                  linked: true,
                  match: { title: val(data, "title"), field: val(data, "field") },
                });
                open("match");
              }}
            >
              <label>
                Название
                <input
                  name="title"
                  required
                  pattern=".*\S.*"
                  maxLength={64}
                  defaultValue="Футбол с друзьями"
                />
              </label>
              <label>
                Поле
                <input
                  name="field"
                  required
                  pattern=".*\S.*"
                  maxLength={64}
                  defaultValue={row.area + ", поле №1"}
                />
              </label>
              <small>{date(row.start)} · 90 минут</small>
              <button className="fb-action">Создать игру</button>
            </form>
          )}
          {panel === "match" && row?.match && (
            <>
              <h2>{row.match.title}</h2>
              <p>
                {row.match.field} · {date(row.start)}
              </p>
              <b>
                В группе ·{" "}
                {group(row)
                  .map((p) => p.name)
                  .join(", ")}
              </b>
              <small>В обычном режиме каждый игрок подтверждает запись отдельно.</small>
              <button className="fb-action" onClick={() => show()}>
                На поле
              </button>
            </>
          )}
        </div>
      </ModalSheet>
    </main>
  );
}
