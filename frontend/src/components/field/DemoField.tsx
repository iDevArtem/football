import { Presence } from "../ui/Presence";
import { lazy, useEffect, useState } from "react";
import { useSearchParams } from "react-router-dom";
import { CallForm } from "../create-call/CallForm";
import { date } from "../community/shared";
import { prefersReducedMotion } from "../home/homeUtils";
import { ModalSheet } from "../ui/ModalSheet";
import { CallChoices, CallDock, CallHeader, FieldChat, FieldPanel, GroupView } from "./CallField";
import { demoCalls, demoSearch, replyInDemo, type DemoCall } from "./demo";
import { useFieldChat } from "./useFieldChat";
import { FieldPark, Playground } from "./Playground";
import { group } from "./players";

const DemoMap = lazy(() => import("../city/CityMap").then(module => ({ default: module.DemoMap })));

const titles = {
  chat: "Чат города",
  list: "Поле города",
  new: "Ищу игру",
  details: "На поле",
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
  const search = rows.find(c => c.mine && c.searching);
  const playing = rows.find((c) => !c.mine && c.response === "accepted");

  useEffect(() => {
    if (params.get("list") !== "1") return;
    open("list");
    setParams({ mode: "demo" }, { replace: true });
  }, [params, setParams]);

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
      <CallHeader frozen={paused} toggle={() => setPaused(!paused)} />
      <FieldPark>
        <Playground
          rows={rows}
          selected={selected}
          select={show}
          speech={chat.speech}
          typing={chat.typing}
          paused={paused || (!!panel && !chatting)}
        />
      </FieldPark>
      <FieldPanel>{row && (
        <GroupView
          key={row.id}
          demo
          row={row}
          team={rows.indexOf(row)}
          paused={paused || !!panel}
          back={() => show()}
          details={() => open("details")}
          switching={!!playing}
          preview={row.mine && !row.searching ? () => open("details") : undefined}
          openDemoGame={show}
          respond={(name, key) => {
            if (row.mine || row.searching) update(replyInDemo(row, key, name === "reject"));
            else setRows(rows.map((c) => (c === row || c === playing ? replyInDemo(c) : c)));
          }}
        />
      )}</FieldPanel>
      <CallDock demo city={rows[0].city} count={String(rows.length)} searching={!!search}
        open={next => next === "new" && search ? show(search.id) : open(next)} unread={false} />
      <FieldPanel>{chatting && <FieldChat demo city={rows[0].city} chat={chat} close={() => open(undefined)} />}</FieldPanel>
      <Presence>{panel === "new" && !search && (
        <CallForm
          demo
          me={{ wide: true, clubs: [] }}
          city={rows[0].city}
          area="Центр"
          close={() => open(undefined)}
          publish={(body) => {
            const next = demoSearch(body);
            setRows([...rows, next]);
            show(next.id);
            return true;
          }}
        />
      )}</Presence>
      <ModalSheet
        open={!!panel && !chatting && panel !== "new"}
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
          {panel === "details" && row?.searching && (
            <>
              <h2>{row.mine ? "Мой поиск" : row.name + " · Ищу игру"}</h2>
              {row.mine ? (
                <button className="fb-action" onClick={() => {
                  setRows(rows.filter(item => item !== row));
                  show();
                }}>Выключить поиск</button>
              ) : (
                <button className="fb-action" onClick={() => {
                  update(replyInDemo(row));
                  open(undefined);
                }}>{row.response === "pending" ? "Отозвать приглашение" : "Пригласить на футбол 5×5"}</button>
              )}
            </>
          )}
          {panel === "details" && row && !row.searching && (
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
        </div>
      </ModalSheet>
    </main>
  );
}
