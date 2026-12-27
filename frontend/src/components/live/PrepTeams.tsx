import { useState } from "react";
import { ArrowRight, Check, ChevronDown, Pencil, Pin, Plus, Shuffle, X } from "lucide-react";
import type { GameParticipant } from "../../types/domain";
import type { LiveControls, Team } from "../../types/live";
import { move } from "../../utils/liveClock";
import { usePitchDrag } from "../home/usePitchDrag";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { Jersey } from "./Scenes";
import { attendance, checkInGroups, kitNames, togglePin } from "./lineup";

export function Kit({ team }: { team: Team }) {
  return (
    <span className="prep-kit">
      <Jersey team={team} />
      <span>
        {team.id} · {team.name || "Без названия"}
      </span>
    </span>
  );
}

export function Face({ person, size = 36 }: { person?: GameParticipant; size?: number }) {
  return <PlayerAvatar size={size} name={person?.display_name} avatarUrl={person?.avatar_url} />;
}

export function CheckIn({ live, disabled, send }: LiveControls) {
  const [filter, setFilter] = useState<"all" | "unknown" | "absent">("all");
  const { waiting, absent, pending, present } = checkInGroups(live);
  const filtered = filter === "all" ? live.people : filter === "unknown" ? waiting : absent;
  return (
    <>
      {!!live.people.length && (
        <>
          <div className="lobby-progress">
            <div>
              <span>На месте</span>
              <b>
                {present} из {live.people.length}
              </b>
            </div>
            <progress aria-label="На месте" max={live.people.length} value={present} />
          </div>
          <div className="prep-row prep-filters">
            {(["all", "unknown", "absent"] as const).map((key) => (
              <button key={key} aria-pressed={filter === key} onClick={() => setFilter(key)}>
                {key === "all"
                  ? "Все"
                  : key === "unknown"
                    ? "Ждём · " + waiting.length
                    : "Нет · " + absent.length}
              </button>
            ))}
          </div>
        </>
      )}
      {filter !== "absent" && !!pending.length && (
        <button
          disabled={disabled}
          onClick={() =>
            send("SetAttendance", {
              attendance: Object.fromEntries(pending.map((p) => [p.id, "present"])),
            })
          }
        >
          <Check />
          Отметить всю основу · ещё {pending.length}
        </button>
      )}
      <div className="prep-scroll" key={filter}>
        {live.people.length > 0 && !filtered.length && (
          <p>{filter === "unknown" ? "Всех отметили" : "Отсутствующих нет"}</p>
        )}
        {!live.people.length && <p>Встреча пока пустая. Добавьте игроков в деталях игры.</p>}
        {filtered.map((p) => (
          <label className="lv-person" key={p.id}>
            <Face person={p} />
            <span>
              {p.display_name}
              <small>
                №{p.position} · {p.status === "reserve" ? "резерв" : "основа"}
                {p.type === "guest" ? " · гость" : p.type === "friend" ? " · друг" : ""}
              </small>
            </span>
            <select
              disabled={disabled}
              value={live.attendance?.[p.id] ?? "unknown"}
              onChange={(e) => send("SetAttendance", { attendance: { [p.id]: e.target.value } })}
            >
              <option value="unknown">Ждём</option>
              <option value="present">На месте</option>
              <option value="absent">Нет</option>
            </select>
          </label>
        ))}
      </div>
      <small>Отметки не меняют очередь и оплату</small>
    </>
  );
}

type ChooseProps = LiveControls & {
  shuffle: () => void;
  review: () => void;
  side: string;
  setSide: (id: string) => void;
};
export function Distribute({ live, send, disabled, shuffle, review, side, setSide }: ChooseProps) {
  const { bench, total } = attendance(live);
  const [pick, setPick] = useState("");
  const free = live.teams.filter((t) => t.players.length < live.size);
  const team = free.find((t) => t.id === side) ?? free[0];
  const next = bench.find((p) => p.id === pick) ?? bench[0];
  if (!team || !next) return <button onClick={review}>К составам</button>;
  return (
    <>
      <div className="prep-row">
        <span className="prep-mode">Вручную</span>
        <button disabled={disabled} onClick={shuffle}>
          <Shuffle />
          Случайно
        </button>
      </div>
      <label className="prep-picker">
        <Face person={next} size={52} />
        <span>
          {next.display_name}
          <small>№{next.position} · Выбрать игрока</small>
        </span>
        <ChevronDown />
        <select aria-label="Кого распределить" value={next.id} onChange={(e) => setPick(e.target.value)}>
          {bench.map((p) => (
            <option key={p.id} value={p.id}>
              {p.display_name} · №{p.position}
            </option>
          ))}
        </select>
      </label>
      <div className="prep-spread">
        <span>Куда добавить?</span>
        <button className="prep-link" onClick={review}>
          Составы · {total} из {live.teams.length * live.size}
        </button>
      </div>
      <div className="prep-destinations">
        {live.teams.map((t) => (
          <button
            key={t.id}
            disabled={disabled || !free.includes(t)}
            aria-pressed={team === t}
            onClick={() => setSide(t.id)}
          >
            <Kit team={t} />
            <span>
              {t.players.length} из {live.size}
            </span>
            {free.includes(t) ? team === t ? <Check /> : <Plus /> : null}
          </button>
        ))}
      </div>
      <button
        className="main-action"
        disabled={disabled}
        onClick={async () => {
          const saved = await send("SetTeams", {
            teams: move(live.teams, next.id, team.id),
            size: live.size,
          });
          if (saved) {
            setSide("");
            setPick("");
            if (attendance(saved).full) review();
          }
        }}
      >
        Добавить в {team.id} <ArrowRight />
      </button>
    </>
  );
}

export function TeamList({ live, send, disabled, edit }: LiveControls & { edit: boolean }) {
  const { bench } = attendance(live);
  const [selected, select] = useState("");
  const people = new Map(live.people.map((p) => [p.id, p]));
  const duplicate = new Set(
    live.people
      .filter((p, i) => live.people.findIndex((o) => o.display_name === p.display_name) !== i)
      .map((p) => p.display_name),
  );
  const side = (id: string) => live.teams.find((t) => t.players.includes(id));
  const from = side(selected);
  const save = async (teams: Team[]) => {
    if (await send("SetTeams", { teams, size: live.size })) select("");
  };
  const players = live.teams.flatMap((t) => t.players).concat(bench.map((p) => p.id));
  const swap = (a: string, b: string) => {
    if (!edit || disabled || !a || !b || !(side(a) || side(b))) return;
    void save(move(live.teams, a, side(b)?.id ?? null, b));
  };
  const { drag, handlers } = usePitchDrag((a, b) => swap(players[a], players[b]));
  const entry = (id: string) => {
    const p = people.get(id);
    const t = side(id);
    const index = players.indexOf(id);
    const moving = index === drag?.from;
    const label = (
      <span
        className="prep-entry"
        style={moving ? { transform: `translate(${drag.dx}px,${drag.dy}px)` } : undefined}
      >
        <Face person={p} />
        <span>
          {p?.display_name ?? "Выбыл"}
          {duplicate.has(p?.display_name) && " №" + p.position}
        </span>
        {t?.captain === id && <b title="Капитан">К</b>}
        {t?.keeper === id && <b title="Вратарь">Вр</b>}
        {t?.pinned.includes(id) && <Pin aria-label="Закреплён" />}
      </span>
    );
    if (!edit) return <div key={id}>{label}</div>;
    return (
      <button
        key={id}
        className="prep-member"
        disabled={disabled}
        aria-pressed={selected === id}
        aria-label={p?.display_name + " №" + p?.position}
        data-moving={moving}
        data-target={drag?.target === index}
        data-slot={index}
        data-draggable="true"
        {...handlers(index, () => {
          if (selected && selected !== id && (from || t)) swap(selected, id);
          else select(selected === id ? "" : id);
        })}
      >
        {label}
      </button>
    );
  };
  return (
    <>
      {edit && selected && (
        <div className="prep-row prep-tools">
          {from && (
            <>
              <button disabled={disabled} onClick={() => save(togglePin(live.teams, selected))}>
                <Pin />
                {from.pinned.includes(selected) ? "Открепить" : "Закрепить"}
              </button>
              <button disabled={disabled} onClick={() => save(move(live.teams, selected, null))}>
                В запас
              </button>
            </>
          )}
          <button aria-label="Снять выбор" onClick={() => select("")}>
            <X />
          </button>
        </div>
      )}
      <section className="prep-scroll prep-lists" data-pitch-group="">
        <div className="prep-columns">
          {live.teams.map((t) => (
            <div key={t.id}>
              <Kit team={t} />
              {t.players.map(entry)}
              {edit && t.players.length < live.size && (
                <button
                  className="prep-free"
                  disabled={disabled || !selected || from === t}
                  onClick={() => save(move(live.teams, selected, t.id))}
                >
                  <Plus />
                  {live.size - t.players.length}
                </button>
              )}
            </div>
          ))}
        </div>
        {edit && !!bench.length && (
          <>
            <h4>Запас · {bench.length}</h4>
            <div className="prep-bench">{bench.map((p) => entry(p.id))}</div>
          </>
        )}
      </section>
    </>
  );
}

export function Roles({
  teams,
  change,
  live,
  index,
  pick,
}: {
  teams: Team[];
  change: (next: Team[]) => void;
  live: LiveControls["live"];
  index: number;
  pick: (i: number) => void;
}) {
  const current = teams[index];
  const update = (fields: Partial<Team>) =>
    change(teams.map((t) => (t === current ? { ...t, ...fields } : t)));
  const people = new Map(live.people.map((p) => [p.id, p]));
  return (
    <>
      <div className="prep-row">
        {teams.map((t, i) => (
          <button key={t.id} aria-pressed={i === index} onClick={() => pick(i)}>
            <Kit team={t} />
          </button>
        ))}
      </div>
      <label className="prep-name">
        <Pencil />
        <input
          aria-label="Название команды"
          maxLength={24}
          value={current.name}
          onChange={(e) => update({ name: e.target.value })}
        />
      </label>
      <div className="prep-row prep-palette">
        {Object.entries(kitNames).map(([color, label]) => (
          <button
            key={color}
            aria-pressed={color === current.color}
            aria-label={label}
            onClick={() =>
              update({ color, name: current.name === kitNames[current.color] ? label : current.name })
            }
          >
            <Jersey team={{ color }} />
            {color === current.color && <Check />}
          </button>
        ))}
      </div>
      {teams.some((t) => t !== current && t.color === current.color) && (
        <small>У двух команд одинаковая форма</small>
      )}
      {(["captain", "keeper"] as const).map((role) => {
        const person = people.get(current[role]);
        const title = role === "keeper" ? "Вратарь" : "Капитан";
        return (
          <label className="prep-picker" key={role}>
            {person ? (
              <Face person={person} size={46} />
            ) : (
              <span className="prep-vacant">
                <Plus />
              </span>
            )}
            <span>
              <small>{title}</small>
              {person ? person.display_name + " · №" + person.position : "Выбрать"}
            </span>
            <ChevronDown />
            <select
              aria-label={title}
              value={current[role] ?? ""}
              onChange={(e) => update({ [role]: e.target.value || null })}
            >
              <option value="">Не назначен</option>
              {current.players.map((id) => (
                <option key={id} value={id}>
                  {people.get(id)?.display_name} · №{people.get(id)?.position}
                </option>
              ))}
            </select>
          </label>
        );
      })}
    </>
  );
}
