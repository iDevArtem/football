import { useState, type CSSProperties } from "react";
import { Link, useNavigate } from "react-router-dom";
import { ArrowDown, ArrowUp, Check, LockKeyhole, Pencil, RotateCcw, Shirt } from "lucide-react";
import type { GameParticipant, GameSummary, User } from "../../types/domain";
import type { Live, Team } from "../../types/live";
import { TacticalPitchSvg } from "../TacticalPitchSvg";
import { POSITION_LABELS } from "../ui/Badges";
import { PlayerAvatar } from "../ui/PlayerAvatar";
import { fieldPair, fieldTeams, formation, pitchLines, placePlayers, swapPositions, type Slots } from "./field";
import { isPubliclyVisiblePlayer } from "./homeUtils";
import { usePitchDrag } from "./usePitchDrag";

const roles = { GK: "ВР", DEF: "ЗАЩ", MID: "ПЗ", FWD: "НАП" };

interface Props {
  user: User | null;
  game?: GameSummary;
  live?: Live;
}

export function FieldPitch({ user, game, live }: Props) {
  const [format, setFormat] = useState(5);
  const [choice, choose] = useState<string[]>();
  const [editing, edit] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, { base: string; order: Slots }>>({});
  const [chosen, select] = useState<{ team: string; base: string; index: number }>();
  const teams = game ? fieldTeams(game, live) : [];
  const people = live?.people ?? game?.participants ?? [];
  const mine = people.find(p => isPubliclyVisiblePlayer(p) && p.user_id === user?.id);
  const match = live?.current_match;
  const pair = fieldPair(teams, match?.ends_swapped ? [...match.pair].reverse() : match?.pair, mine?.id, choice);
  const size = live?.size || game?.players_per_team || format;
  const reserve = people.filter(p => p.status === "reserve");
  const substitutions = match?.substitutions ?? [];
  const last = substitutions[substitutions.length - 1];
  const person = (id: string) => people.find(p => p.id === id);
  const name = (id: string) => person(id)?.display_name || "Игрок";
  const waiting = teams.filter(t => !pair.includes(t));

  function pickTeam(index: number, id: string) {
    const ids = pair.map(t => t.id);
    if (ids[1 - index] === id) ids.reverse();
    else ids[index] = id;
    select(undefined);
    choose(ids);
  }

  return (
    <section className="field-board" aria-label="Расстановка">
      <div className="field-switch">
        {game ? (
          <>
            <div className="field-pair">
              {pair.map((team, i) => {
                const Arrow = i === 0 ? ArrowUp : ArrowDown;
                return (
                  <div key={team.id} data-kit={team.color}>
                    <Arrow size={16} aria-hidden="true" />
                    {waiting.length && !match ? (
                      <select
                        aria-label={i === 0 ? "Первая команда" : "Вторая команда"}
                        value={team.id}
                        onChange={e => pickTeam(i, e.target.value)}
                      >
                        {teams.map(t => <option key={t.id} value={t.id}>{t.name}</option>)}
                      </select>
                    ) : <span title={team.name}>{team.name}</span>}
                  </div>
                );
              })}
            </div>
            <button className="field-edit" aria-pressed={editing} onClick={() => {
              select(undefined);
              edit(!editing);
            }}>
              {editing ? <Check size={15} /> : <Pencil size={15} />}
              {editing ? "Готово" : "Расставить"}
            </button>
          </>
        ) : (
          <>
            <h2>Моя схема</h2>
            <div>
              {[5, 6, 7, 11].map(n => (
                <button key={n} aria-pressed={format === n} onClick={() => setFormat(n)}>{n}×{n}</button>
              ))}
            </div>
          </>
        )}
      </div>
      {game && !live?.teams.length && <p className="field-note">Предварительное деление на команды</p>}
      {live?.roster_changed && <p className="field-note">Состав изменился. Сверьте игроков в Live.</p>}
      <div className="field-turf" data-size={size} data-rows={formation(size).length}>
        <TacticalPitchSvg stadium />
        {pair.map((team, i) => {
          const placed = team ? placePlayers(size, team, people) : [];
          // A substitution or a new lineup invalidates swaps and gestures on that side.
          const base = JSON.stringify(placed);
          const draft = team && drafts[team.id];
          const order = draft?.base === base ? draft.order : placed;
          const selected = chosen?.team === team?.id && chosen?.base === base ? chosen.index : null;
          return (
            <Half
              key={JSON.stringify([i, size, team?.id, base, editing, user?.player_profile?.primary_position])}
              top={i === 0} user={user} people={people} team={team} size={size} editing={editing}
              order={order} selected={selected}
              chooseSlot={index => select({ team: team.id, base, index })}
              swap={(from, to) => {
                select(undefined);
                setDrafts(prev => ({ ...prev, [team.id]: { base, order: swapPositions(order, from, to) } }));
              }}
            />
          );
        })}
      </div>
      <div className="field-help" aria-live="polite">
        <span>{!game ? "Перетащите «Вы» на позицию в своей команде"
          : editing ? "Перетащите игрока или выберите две позиции в одной команде"
          : "Перетащите игрока в своей половине поля"}</span>
        {game && (editing || Object.keys(drafts).length > 0) && (
          <button aria-label="Сбросить расстановку" onClick={() => { setDrafts({}); select(undefined); }}>
            <RotateCcw size={17} />
          </button>
        )}
      </div>
      {last && <p className="field-note">Замена · {name(last.outgoing_id)} → {name(last.incoming_id)}</p>}
      {match && waiting.map(t => (
        <details key={t.id} className="field-reserve">
          <summary>{t.name} · ждёт выхода{t.players.includes(mine?.id) && " · вы"}</summary>
          {t.players.map(person).filter(Boolean).map(p => <div key={p.id}><PlayerName p={p} user={user} /></div>)}
        </details>
      ))}
      {!!reserve.length && (
        <details className="field-reserve">
          <summary>Резерв при записи · {reserve.length}</summary>
          {reserve.map((p, i) => (
            <div key={p.id}>
              {i + 1}. <PlayerName p={p} user={user} />
            </div>
          ))}
        </details>
      )}
    </section>
  );
}

function PlayerName({ p, user }: { p: GameParticipant; user: User }) {
  if (!isPubliclyVisiblePlayer(p)) return <span>{p.display_name}</span>;
  return (
    <Link to={p.user_id === user.id ? "/cabinet/profile" : "/cabinet/players/" + p.user_id}>
      {p.display_name} ↗
    </Link>
  );
}

interface HalfProps {
  user: User | null;
  people: GameParticipant[];
  team?: Team;
  top: boolean;
  size: number;
  editing: boolean;
  order: Slots;
  selected: number | null;
  chooseSlot: (index: number) => void;
  swap: (from: number, to: number) => void;
}

function Half({ user, people, team, top, size, editing, order, selected, chooseSlot, swap }: HalfProps) {
  const rows = pitchLines(size, top);
  const preferred = rows.find(r => r.role === (user?.player_profile?.primary_position ?? "MID"));
  const [solo, setSolo] = useState(preferred?.start ?? 0);
  const navigate = useNavigate();
  const { drag, handlers } = usePitchDrag((from, to) => {
    if (team) swap(from, to);
    else if (from === solo) setSolo(to);
  });

  function tap(index: number, p?: GameParticipant) {
    if (!team) return setSolo(index);
    if (editing) {
      if (selected === null) chooseSlot(index);
      else swap(selected, index);
    } else if (p && isPubliclyVisiblePlayer(p)) {
      navigate(p.user_id === user.id ? "/cabinet/profile" : "/cabinet/players/" + p.user_id);
    }
  }

  const sideName = team?.name ?? (top ? "Соперники" : "Моя команда");
  return (
    <div className="field-side" data-kit={team?.color ?? (top ? "red" : "blue")}
      role="group" aria-label={sideName}>
      {rows.map(({ count, role, start, y }) => (
        <div key={start} className="field-line" style={{ "--depth": y + "%", "--span": (76 + y * .24) + "%" } as CSSProperties}>
          {Array.from({ length: count }, (_, i) => {
            const index = start + i;
            const p = people.find(person => person.id === order[index]);
            const visible = p && isPubliclyVisiblePlayer(p);
            const mine = team ? visible && p.user_id === user?.id : !top && solo === index;
            const label = mine ? "Вы" : p?.is_masked ? "Игрок" : p?.display_name || roles[role];
            const avatar = mine ? user?.avatar_url : visible ? p.avatar_url : null;
            const moving = drag?.from === index;
            const canDrag = team ? !!p : mine;
            return (
              <button
                key={i}
                className={mine ? "field-self" : ""}
                data-slot={index}
                data-draggable={canDrag || undefined}
                data-moving={moving || undefined}
                data-target={drag?.target === index && !moving || undefined}
                disabled={team ? !editing && !p : top}
                aria-pressed={team ? (editing ? selected === index : undefined) : mine}
                aria-label={POSITION_LABELS[role] + " · " + label}
                {...handlers(index, () => tap(index, p))}
              >
                <span className="field-piece" style={moving ? {
                  transform: `translate(${drag.dx}px, ${drag.dy}px) scale(1.12)`,
                } : undefined}>
                  <span className="field-token">
                    {avatar ? <PlayerAvatar avatarUrl={avatar} name={label} size={36} /> :
                      p?.is_masked ? <LockKeyhole size={16} /> : <Shirt size={19} />}
                    {p && team?.captain === p.id && <small>К</small>}
                  </span>
                  <b>{label}</b>
                </span>
              </button>
            );
          })}
        </div>
      ))}
    </div>
  );
}
