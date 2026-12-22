import { useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { X } from "lucide-react";
import { SoccerBallGlyph } from "../home/MatchEventCard";
import { prefersReducedMotion } from "../home/homeUtils";
import { PitchMarkings } from "../home/OverheadArt";
import { rememberSeats, runToGroup, type Positions } from "./arrivals";
import { Footballer } from "./Footballer";
import { arrange, ballGroups, playBall, walk } from "./movement";
import type { Runner } from "./players";

interface Props {
  groups: Runner[][];
  bench: Runner[];
  selected?: string;
  select: (key?: string) => void;
  paused: boolean;
  children: ReactNode;
}

export function Playground({ groups, bench, paused, selected, select, children }: Props) {
  const players = groups.flat();
  const keys = players.map(p => p.key).join(",");
  const sizes = groups.map(g => g.length).join(",");
  const pitch = useRef<HTMLDivElement>(null);
  const seats = useRef<HTMLDivElement>(null);
  const last = useRef<{ keys: string; active: Set<string>; participant?: string; points: Positions }>();
  const benchKeys = bench.map(p => p.key).join(",");
  const bubble = useRef<HTMLDivElement>(null);
  const time = useRef(0);
  const starts = useRef(new Map<string, number>());
  const [aiming, setAiming] = useState<string>();
  const index = players.findIndex(p => p.key === selected);
  const teamIndex = groups.findIndex(g => g[0].call === players[index]?.call);
  const stopped = paused || index >= 0 || players.some(p => p.key === aiming);
  const count = players.length;
  const highlight = [...players, ...bench].find(p => p.key === aiming)?.call ?? players[index]?.call;

  useLayoutEffect(() => {
    const root = pitch.current!;
    const actors = root.querySelectorAll<HTMLElement>(".pitch-person");
    const teams = ballGroups(groups.map(g => g.length));
    const nodes = root.querySelectorAll<HTMLElement>(".pitch-pass");
    const balls = teams.map((team, i) => {
      const id = groups[i][0].key;
      const ball = nodes[i];
      const start = starts.current.get(id) ?? time.current;
      return { id, start, team, ball, icon: ball.querySelector("svg")! };
    });
    starts.current = new Map(balls.map(b => [b.id, b.start]));
    const before = last.current;
    const points: Positions = new Map();
    const active = new Set(players.map(p => p.key));
    const participant = players.find(p => p.self && p.key !== p.call)?.key;
    last.current = { keys, active, points, participant };
    let origin: DOMRect;
    let layout: ReturnType<typeof arrange>;
    let frame = 0;
    let previous = 0;
    function draw() {
      const t = time.current;
      const kicks = new Set<number>();
      balls.forEach(({ team, start, ball, icon }) => {
        const pass = playBall(layout, t, team, start);
        if (pass.kick >= 0) kicks.add(pass.kick);
        ball.style.transform = `translate3d(${pass.x}px, ${pass.y}px, 0) translate(-50%, -50%)`;
        icon.style.transform = `translateY(${-pass.lift}px) rotate(${(t - start) * 230}deg)`;
      });
      actors.forEach((actor, i) => {
        const { x, y, facing, shift } = walk(layout, i, t);
        points.set(players[i].key, { x: origin.left + x, y: origin.top + y });
        actor.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
        actor.style.setProperty("--turn", String(facing));
        if (layout[i].preview) actor.style.setProperty("--shift", shift + "px");
        actor.classList.toggle("kicking", kicks.has(i));
      });
    }
    function measure() {
      origin = root.getBoundingClientRect();
      rememberSeats(seats.current, points);
      const { clientWidth: w, clientHeight: h } = root;
      layout = arrange(sizes.split(",").map(Number), w, h);
      actors.forEach((actor, i) => {
        const { size, nameWidth, preview } = layout[i];
        actor.style.setProperty("--runner", size + "px");
        actor.style.setProperty("--name-width", nameWidth + "px");
        if (preview) {
          actor.style.setProperty("--preview-width", preview.width + "px");
          actor.dataset.compact = String(preview.compact);
        }
      });
      balls.forEach(({ team, ball }) => {
        ball.style.setProperty("--ball", Math.max(10, Math.min(26, layout[team.first].size * .38)) + "px");
      });
      draw();
      const card = bubble.current;
      if (!card || index < 0) return;
      const { x, y } = walk(layout, index, time.current);
      const left = Math.min(w - card.offsetWidth, Math.max(0, x - card.offsetWidth / 2));
      const above = y > h / 2 || y > card.offsetHeight + layout[index].size * .6;
      const top = above ? y - layout[index].size * .56 - card.offsetHeight : y + layout[index].size * .6;
      card.dataset.side = above ? "above" : "below";
      card.style.left = left + "px";
      card.style.top = Math.max(0, Math.min(top, h - card.offsetHeight)) + "px";
      card.style.setProperty("--tip", (x - left) + "px");
    }
    function tick(now: number) {
      frame = requestAnimationFrame(tick);
      if (previous && now - previous < 30) return;
      if (previous) time.current += Math.min(64, now - previous) / 1000;
      previous = now;
      draw();
    }
    const resize = new ResizeObserver(measure);
    resize.observe(root);
    if (bubble.current) resize.observe(bubble.current);
    measure();
    if (before && before.keys !== keys) {
      actors.forEach((actor, i) => {
        const p = players[i];
        if (before.active.has(p.call)) {
          const previousRun = p.self && before.participant ? before.points.get(before.participant) : undefined;
          runToGroup(actor, before.points.get(p.key) ?? previousRun, !before.active.has(p.key), prefersReducedMotion());
        }
      });
    }
    if (!stopped) frame = requestAnimationFrame(tick);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
    };
  }, [keys, benchKeys, sizes, stopped, index]);

  function close() {
    pitch.current?.querySelectorAll<HTMLButtonElement>(".pitch-person")[index]?.focus();
    select(undefined);
  }

  return (
    <>
      <div ref={seats} className="pitch-bench" role="group" aria-label="Ждут принятия"
        onScroll={e => { if (last.current) rememberSeats(e.currentTarget, last.current.points); }}>
        {bench.map(p => (
          <button key={p.key} data-seat={p.key} data-team={groups.findIndex(g => g[0].call === p.call)}
            data-highlight={highlight === p.call} aria-label={p.name + " · На лавке · Открыть клич"}
            onMouseEnter={() => setAiming(p.key)} onMouseLeave={() => setAiming(undefined)}
            onFocus={() => setAiming(p.key)} onBlur={() => setAiming(undefined)}
            onClick={() => select(p.call)}>
            <Footballer seated />
            <b className="call-chip">{p.name}</b>
          </button>
        ))}
      </div>
    <div className="field-turf playground" ref={pitch} data-paused={stopped} data-crowded={count > 18}
      onClick={e => { if (e.target === e.currentTarget) select(undefined); }}
      onKeyDown={e => { if (e.key === "Escape" && index >= 0) close(); }}>
      <PitchMarkings />
      {players.map((p, i) => {
        const team = groups.findIndex(g => g[0].call === p.call);
        const number = groups[team].indexOf(p) + 1;
        const leader = number === 1;
        return (
          <button type="button" className="pitch-person" key={p.key} data-team={team}
            aria-label={p.name + (leader ? " · Открыть клич · " + p.description : " · Клич группы") +
              (p.pending ? " · Откликов без ответа " + p.pending : "")}
            aria-expanded={index === i} data-highlight={highlight === p.call} data-self={p.self} data-leader={leader}
            onPointerEnter={e => { if (e.pointerType === "mouse") setAiming(p.key); }}
            onFocus={e => { if (e.currentTarget.matches(":focus-visible")) setAiming(p.key); }}
            onBlur={() => setAiming(undefined)}
            onPointerLeave={() => setAiming(undefined)}
            onPointerDown={() => setAiming(p.key)}
            onPointerCancel={() => setAiming(undefined)}
            onPointerUp={() => setAiming(undefined)}
            onClick={e => {
              select(index === i ? undefined : p.key);
              if (e.detail === 0) requestAnimationFrame(() => bubble.current?.querySelector("button")?.focus());
            }}>
            <Footballer number={number} />
            {leader && (
              <span className="call-preview" aria-hidden="true" data-hidden={team === teamIndex}>
                <span>{p.description}</span>
                {!!p.pending && <small>{p.pending}</small>}
              </span>
            )}
            {!leader && <span className="pitch-hello" aria-hidden="true">Привет!</span>}
            <b className="call-chip player-name">{p.name}</b>
          </button>
        );
      })}
      {groups.map(g => (
        <div className="pitch-pass" key={g[0].key} aria-hidden="true"><SoccerBallGlyph size={24} /></div>
      ))}
      {index >= 0 && (
        <div key={selected} className="pitch-bubble" data-team={teamIndex} role="region" aria-label="Клич" ref={bubble}>
          <button type="button" aria-label="Закрыть клич" className="bubble-close" onClick={close}><X size={18} /></button>
          <div className="bubble-body">{children}</div>
        </div>
      )}
    </div>
    </>
  );
}
