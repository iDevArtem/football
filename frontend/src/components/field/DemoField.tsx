import { useState } from "react";
import { date, val } from "../community/shared";
import { prefersReducedMotion } from "../home/homeUtils";
import { ModalSheet } from "../ui/ModalSheet";
import { Bubble, CallChoices, CallDock, CallHeader } from "./CallField";
import { demoCall, demoCalls, replyInDemo, type DemoCall } from "./demo";
import { useCallMotion } from "./useCallMotion";
import { Playground } from "./Playground";
import { group, waiting } from "./players";

const titles = { list: "Поле города", new: "Новый клич", details: "Клич", game: "Создать игру", match: "Игра" };

export default function DemoField() {
  const [rows, setRows] = useState(demoCalls);
  const [selected, select] = useState<string>();
  const [panel, open] = useState<keyof typeof titles>();
  const [paused, setPaused] = useState(prefersReducedMotion);
  const groups = rows.map(group);
  const players = groups.flat();
  const runner = players.find(p => p.key === selected);
  const row = rows.find(c => c.id === runner?.call);
  const playing = rows.find(c => !c.mine && c.response === "accepted");
  const frozen = paused || !!runner;
  const { field, collapse } = useCallMotion(runner?.key, panel === "details");
  function choose(key?: string) {
    if (runner && !key) void collapse(() => select(undefined));
    else select(key);
  }

  function show(key?: string) {
    open(undefined);
    select(key);
  }

  function update(next: DemoCall) {
    setRows(rows.map(c => c.id === next.id ? next : c));
  }

  return (
    <main ref={field} className="overhead call-field">
      <CallHeader frozen={frozen} toggle={() => { choose(undefined); setPaused(!frozen); }} />
      <Playground groups={groups} bench={rows.flatMap(waiting)} selected={selected} select={choose} paused={paused || !!panel}>
        <Bubble row={row} open={open} canCreate={row?.mine && !row.linked}
          previewGame={row?.match ? () => open("match") : undefined} />
      </Playground>
      <CallDock city={rows[0].city} count={String(rows.length)} open={open} />
      <ModalSheet open={!!panel} onClose={panel === "details" ? () => void collapse(() => open(undefined)) : () => open(undefined)}
        className={panel === "details" ? "over-info call-sheet call-details" : "over-info call-sheet"}
        title={panel === "list" ? rows[0].city : panel && titles[panel]}>
        <div className="fb cm">
          <small>Демо · Все действия остаются на этом экране</small>
          {panel === "list" && (
            <>
              <CallChoices rows={rows} choose={show} />
              <button className="btn secondary" onClick={() => { setRows(demoCalls()); show(); }}>Начать заново</button>
            </>
          )}
          {panel === "new" && (rows.length === 6 ? (
            <>
              <p>На поле уже шесть кличей. Можно начать демо заново.</p>
              <button className="fb-action" onClick={() => { setRows(demoCalls()); show(); }}>Начать заново</button>
            </>
          ) : (
            <form className="fb" onSubmit={e => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              const next = demoCall("new" + rows.length, "Вы", val(data, "area"), val(data, "text"),
                Number(val(data, "hour")), 5, [], rows.length === 4 ? ["Вадим", "Паша"] : ["Ваня", "Антон"]);
              setRows([...rows, next]);
              show(next.id);
            }}>
              <label>Клич<input name="text" required pattern=".*\S.*" maxLength={120} defaultValue="Собираю ребят на футбол 3 на 3!" /></label>
              <label>Район<input name="area" required pattern=".*\S.*" maxLength={40} defaultValue="Центр" /></label>
              <label>Завтра в
                <select name="hour" defaultValue="18">
                  {[10, 14, 17, 18, 19, 20].map(hour => <option key={hour} value={hour}>{hour}:00</option>)}
                </select>
              </label>
              <small>На поле откроется ваш клич с двумя пробными откликами.</small>
              <button className="fb-action">Выйти на поле</button>
            </form>
          ))}
          {panel === "details" && row && (
            <>
              <h2>{row.description}</h2>
              <small>{row.area} · {date(row.start)} · Свободно мест — {row.left}</small>
              <b>На поле · {group(row).length} из {row.places + 1}</b>
              <div className="cm-row"><b>{row.name}</b><small>Автор · На поле</small></div>
              {row.replies.filter(r => r.state === "accepted").map(r => (
                <div className="cm-row" key={r.key}><b>{r.name}</b><small>На поле</small></div>
              ))}
              {row.mine ? row.replies.filter(r => r.state === "pending").map(r => (
                <div className="cm-row" key={r.key}>
                  <b>{r.name}</b>
                  <small>На лавке</small>
                  <button className="btn primary" disabled={!row.left} onClick={() => collapse(() => { update(replyInDemo(row, r.key)); show(); }, true)}>
                    Принять
                  </button>
                </div>
              )) : (
                <>
                  <small>В демо автор сразу принимает отклик.</small>
                  <button className="fb-action" onClick={() => collapse(() => {
                    setRows(rows.map(c => c === row || c === playing ? replyInDemo(c) : c));
                    show();
                  }, true)}>
                    {row.response ? "Отозвать отклик" : playing ? "Перейти в эту группу" : "Откликнуться"}
                  </button>
                </>
              )}
            </>
          )}
          {panel === "game" && row?.mine && (
            <form className="fb" onSubmit={e => {
              e.preventDefault();
              const data = new FormData(e.currentTarget);
              update({ ...row, linked: true, match: { title: val(data, "title"), field: val(data, "field") } });
              open("match");
            }}>
              <label>Название<input name="title" required pattern=".*\S.*" maxLength={64} defaultValue="Футбол с друзьями" /></label>
              <label>Поле<input name="field" required pattern=".*\S.*" maxLength={64} defaultValue={row.area + ", поле №1"} /></label>
              <small>{date(row.start)} · 90 минут</small>
              <button className="fb-action">Создать игру</button>
            </form>
          )}
          {panel === "match" && row?.match && (
            <>
              <h2>{row.match.title}</h2>
              <p>{row.match.field} · {date(row.start)}</p>
              <b>В группе · {group(row).map(p => p.name).join(", ")}</b>
              <small>В обычном режиме каждый игрок подтверждает запись отдельно.</small>
              <button className="fb-action" onClick={() => show()}>На поле</button>
            </>
          )}
        </div>
      </ModalSheet>
    </main>
  );
}
