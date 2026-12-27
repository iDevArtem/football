import { Presence } from "../ui/Presence";
import { useState } from "react";
import { Pin } from "lucide-react";
import type { Live, LiveControls, Team } from "../../types/live";
import { move } from "../../utils/liveClock";
import { ModalSheet } from "../ui/ModalSheet";

const colors: Record<string, string> = {
  blue: "Синий",
  yellow: "Жёлтый",
  green: "Зелёный",
  red: "Красный",
  purple: "Лиловый",
  white: "Белый",
};

export function names(live: Live) {
  return new Map(live.people.map((p) => [p.id, p.display_name + " · №" + p.position]));
}

export function Side({ team }: { team: Team }) {
  return (
    <span className="lv-side">
      <i data-color={team.color}>{team.id}</i>
      {team.name}
    </span>
  );
}

export function AttendanceList({ live, send, disabled }: LiveControls) {
  const pending = live.people.filter(
    (p) => p.status === "confirmed" && live.attendance[p.id] === "unknown",
  );
  const present = live.people.filter((p) => live.attendance[p.id] === "present");
  const total = live.teams.reduce((count, t) => count + t.players.length, 0);
  return (
    <details className="lv-block" open={!live.teams.length}>
      <summary>
        Явка · {present.length} из {live.people.length} · в командах {total}
      </summary>
      <p>Отметки не меняют очередь и оплату. Добавить гостя или опоздавшего можно в деталях игры.</p>
      {pending.length > 0 && (
        <button
          disabled={disabled}
          onClick={() =>
            send("SetAttendance", {
              attendance: Object.fromEntries(pending.map((p) => [p.id, "present"])),
            })
          }
        >
          Отметить оставшуюся основу · {pending.length}
        </button>
      )}
      {live.people.map((p) => (
        <label className="lv-person" key={p.id}>
          <span>
            {p.display_name}{" "}
            <small>
              №{p.position} · {p.status === "reserve" ? "резерв" : "основа"}
              {p.type === "guest" ? " · гость" : p.type === "friend" ? " · друг" : ""}
            </small>
          </span>
          <select
            disabled={disabled}
            value={live.attendance[p.id] ?? "unknown"}
            onChange={(e) => send("SetAttendance", { attendance: { [p.id]: e.target.value } })}
          >
            <option value="unknown">Ждём</option>
            <option value="present">На месте</option>
            <option value="absent">Нет</option>
          </select>
        </label>
      ))}
    </details>
  );
}

function EditTeam({
  team,
  live,
  send,
  disabled,
  close,
}: LiveControls & { team: Team; close: () => void }) {
  const options = names(live);
  const [draft, setDraft] = useState(team);
  return (
    <ModalSheet title={"Команда " + team.id} open onClose={close}>
      <form
        className="lv lv-form"
        onSubmit={(e) => {
          e.preventDefault();
          send("SetTeams", {
            size: live.size,
            teams: live.teams.map((t) => (t.id === team.id ? draft : t)),
          });
          close();
        }}
      >
        <label>
          Название
          <input
            maxLength={24}
            required
            value={draft.name}
            onChange={(e) => setDraft({ ...draft, name: e.target.value })}
          />
        </label>
        <label>
          Цвет манишек
          <select value={draft.color} onChange={(e) => setDraft({ ...draft, color: e.target.value })}>
            {Object.entries(colors).map(([id, label]) => (
              <option key={id} value={id}>
                {label}
              </option>
            ))}
          </select>
        </label>
        {(["captain", "keeper"] as const).map((field) => (
          <label key={field}>
            {field === "keeper" ? "Вратарь" : "Капитан"}
            <select
              value={draft[field] ?? ""}
              onChange={(e) => setDraft({ ...draft, [field]: e.target.value || null })}
            >
              <option value="">Не назначен</option>
              {team.players.map((id) => (
                <option key={id} value={id}>
                  {options.get(id)}
                </option>
              ))}
            </select>
          </label>
        ))}
        <button className="lv-primary" disabled={disabled || !draft.name.trim()}>
          Сохранить
        </button>
      </form>
    </ModalSheet>
  );
}

export function Teams(props: LiveControls & { edit: boolean }) {
  const { live, send, disabled, edit } = props;
  const [selected, select] = useState("");
  const [editor, setEditor] = useState<Team | null>(null);
  const options = names(live);
  const present = live.people.filter((p) => live.attendance?.[p.id] === "present");
  const bench = present.filter((p) => !live.teams.some((t) => t.players.includes(p.id)));
  const from = live.teams.find((t) => t.players.includes(selected));
  const update = (teams: Team[]) => {
    send("SetTeams", { teams, size: live.size });
    select("");
  };
  const place = (to: string | null, swap?: string) => update(move(live.teams, selected, to, swap));
  return (
    <section className="lv-block">
      <h3>Команды</h3>
      {edit && !!live.teams.length && (
        <p>Выберите игрока, затем свободное место или игрока для обмена.</p>
      )}
      {edit && selected && (
        <div className="lv-row lv-selection">
          <b>{options.get(selected)}</b>
          {from && (
            <button disabled={disabled} onClick={() => place(null)}>
              В запас
            </button>
          )}
          <button onClick={() => select("")}>Отмена</button>
        </div>
      )}
      <div className="lv-teams">
        {live.teams.map((t) => (
          <div key={t.id} className="lv-team">
            {edit ? (
              <button disabled={disabled} onClick={() => setEditor(t)}>
                <Side team={t} /> ✎
              </button>
            ) : (
              <Side team={t} />
            )}
            {t.players.map((id) => {
              const label = (
                <>
                  {t.pinned.includes(id) && <Pin size={13} />} {options.get(id) ?? "Игрок выбыл"}
                  {t.captain === id && " · К"}
                  {t.keeper === id && " · Вр"}
                </>
              );
              return edit ? (
                <button
                  key={id}
                  disabled={disabled}
                  aria-pressed={id === selected}
                  onClick={() => {
                    if (selected && id !== selected) place(t.id, id);
                    else select(id === selected ? "" : id);
                  }}
                >
                  {label}
                </button>
              ) : (
                <div key={id}>{label}</div>
              );
            })}
            {edit && t.players.length < live.size && (
              <button
                className="lv-slot"
                disabled={disabled || !selected || t === from}
                onClick={() => place(t.id)}
              >
                + Мест · {live.size - t.players.length}
              </button>
            )}
          </div>
        ))}
      </div>
      {edit && !!bench.length && !!live.teams.length && (
        <>
          <h4>Запас · {bench.length}</h4>
          <div className="lv-row">
            {bench.map((p) => (
              <button
                key={p.id}
                disabled={disabled}
                aria-pressed={p.id === selected}
                onClick={() => (from ? place(null, p.id) : select(p.id === selected ? "" : p.id))}
              >
                {options.get(p.id)}
              </button>
            ))}
          </div>
        </>
      )}
      <Presence>{editor && <EditTeam {...props} team={editor} close={() => setEditor(null)} />}</Presence>
    </section>
  );
}
