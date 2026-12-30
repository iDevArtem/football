import { type ReactNode, useEffect, useLayoutEffect, useRef, useState } from "react";
import { ChevronRight } from "lucide-react";
import type { FieldEntry } from "../../types/community";
import { getTelegramWebApp } from "../../utils/pwa";
import { Presence, useExitProps } from "../ui/Presence";
import { prefersReducedMotion } from "../home/homeUtils";
import { finishRun, rememberSeats, runToGroup, type Positions } from "./arrivals";
import { stepField, type FieldFrame } from "./contacts";
import { chatAppearance, placeSpeech, type Speech } from "./chat";
import { Footballer, warmField } from "./Footballer";
import { startFieldClock } from "./fieldClock";
import { actionFrame, arrange, ballGroups, behindPlayer, occupied, placePreview, rollBall, type Box } from "./movement";
import { pitchBounds } from "./shots";
import { jumpLift } from "./breakaway";
import { headerLift } from "./headers";
import { fieldPage, group, keeperSlots, waiting, type Runner } from "./players";

interface Props {
  rows: FieldEntry[];
  squads?: Runner[][];
  highlightedGame?: string;
  selected?: string;
  select: (key: string) => void;
  paused: boolean;
  closeTeam?: number;
  speech?: Speech[];
  typing?: boolean;
}

function SpeechBubble({ message }: { message: Speech }) {
  return (
    <span {...useExitProps()} aria-hidden="true" className="field-speech" data-emoji={!!message.reaction}>
      <span>{message.reaction || message.text}</span>
    </span>
  );
}

export function FieldPark({ children }: { children: ReactNode }) {
  const park = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const frame = park.current;
    const ground = frame.querySelector<HTMLElement>(".field-ground");
    let previous: { chat: boolean; x: number; y: number; width: number; tall: boolean };
    let motion: Animation | undefined;
    // Resize the pitch once, then move its rendered surface. Interpolating the
    // park's width would recalculate every player's position on every frame.
    const observer = new ResizeObserver(() => {
      const before = previous;
      const chat = frame.parentElement.hasAttribute("data-chat");
      const x = frame.clientWidth / 2;
      const y = frame.clientHeight / 2;
      const width = ground.offsetWidth;
      const tall = x <= y;
      previous = { chat, x, y, width, tall };
      if (before && before.tall !== tall) ground.setAttribute("data-turned", "");
      if (!before || before.chat === chat || !width || !ground.animate || prefersReducedMotion()) return;
      motion?.cancel();
      const from = tall === before.tall
        ? { transform: `translate(-50%, -50%) translate(${before.x - x}px, ${before.y - y}px) scale(${before.width / width})` }
        : { opacity: .35 };
      motion = ground.animate([from, {}], { duration: 200, easing: "cubic-bezier(.2,.78,.24,1)" });
    });
    observer.observe(frame);
    return () => {
      motion?.cancel();
      observer.disconnect();
    };
  }, []);
  return (
    <div className="field-park" ref={park}>
      <div className="field-ground">{children}</div>
    </div>
  );
}

export function Playground({ rows, squads, highlightedGame, paused, selected, select, closeTeam, speech = [], typing }: Props) {
  const close = closeTeam !== undefined;
  const [small] = useState(() => matchMedia("(max-width: 940px), (max-height: 540px)"));
  const [compact, setCompact] = useState(small.matches);
  const [anchor, setAnchor] = useState(selected);
  useEffect(() => {
    const resize = () => setCompact(small.matches);
    small.addEventListener("change", resize);
    return () => small.removeEventListener("change", resize);
  }, [small]);
  useEffect(() => {
    if (selected) setAnchor(selected);
  }, [selected]);

  const { visible, start, remaining } = fieldPage(rows, compact, selected || anchor);
  const groups = squads ?? (visible.length ? visible.map(group) : [group()]);
  const bench = visible.flatMap(waiting).slice(0, 2);
  const teamOf = (id: string) => closeTeam ?? (start + groups.findIndex((g) => g[0].call === id)) % 6;
  const players = groups.flat();
  const [turn, setTurn] = useState(0);
  const { speaking, sideline, groups: conversations, queue } = placeSpeech(players, speech, turn);
  useLayoutEffect(() => {
    setTurn(0);
    if (!queue) return;
    const timer = window.setInterval(() => setTurn((n) => n + 1), 1800);
    return () => window.clearInterval(timer);
  }, [queue]);
  const keepers = close ? [] : keeperSlots(groups);
  const roles = keepers.map(i => i + "-" + players[i].key).join(",");
  const keys = players.map((p) => p.key).join(",") + "/" + roles;
  const sizes = groups.map((g) => g.length).join(",");
  const hasCalls = !!squads || visible.length > 0;
  useEffect(() => {
    if (!close && hasCalls) return warmField();
  }, [close, hasCalls, keys, sizes]);
  const pitch = useRef<HTMLDivElement>(null);
  const seats = useRef<HTMLDivElement>(null);
  const last = useRef<{ keys: string; active: Set<string>; participant?: string; points: Positions }>();
  const benchKeys = bench.map((p) => p.key).join(",");
  const time = useRef(0);
  const game = useRef(new Map<string, ReturnType<typeof ballGroups>[number]>());
  const scene = useRef<{ keys: string; width: number; height: number; field?: FieldFrame;
    arriving: Map<number, number>; newcomers: Set<number> }>();
  const writer = typing && players.find(p => p.self);
  const [aiming, setAiming] = useState<string>();
  const target = [...players, ...bench].find((p) => p.key === aiming);
  const stopped = paused || !!selected || !!target;
  const highlight = target?.call ?? selected;

  useLayoutEffect(() => {
    const root = pitch.current!;
    const actors = root.querySelectorAll<HTMLElement>(".pitch-person");
    const teams = ballGroups(groups.map((g) => g.length), players);
    const nodes = root.querySelectorAll<HTMLElement>(".pitch-pass");
    const balls = teams.map((fresh, i) => {
      const id = groups[i].map(p => p.key).join(",") + "/" + roles;
      const previous = game.current.get(id);
      const team = previous?.first === fresh.first ? previous : fresh;
      const ball = nodes[i];
      const icon = ball.querySelector("span")!;
      return { id, team, ball, icon, diameter: 0, x: 0, y: 0, lift: 0, frame: -1 };
    });
    game.current = new Map(balls.map(b => [b.id, b.team]));
    const teamsInPlay = balls.map(item => item.team);
    const before = last.current;
    if (scene.current?.keys !== keys) {
      scene.current = { keys, width: 0, height: 0, arriving: new Map(), newcomers: new Set() };
      actors.forEach(actor => { delete actor.dataset.running; });
    }
    const view = scene.current;
    const points: Positions = new Map();
    const active = new Set(players.map((p) => p.key));
    const participant = players.find((p) => p.self && p.key !== p.call)?.key;
    last.current = { keys, active, points, participant };
    let origin: DOMRect;
    let layout: ReturnType<typeof arrange>;
    let width: number, height: number;
    const busy = new Set<number>();
    const runners = Array.from(actors, (actor, i) => {
      const point = { x: 0, y: 0 };
      points.set(players[i].key, point);
      const sprite = actor.querySelector<HTMLElement>(".field-actor")!;
      return { actor, sprite, point, facing: 0, pose: -1, x: NaN, y: NaN, activity: sprite.dataset.activity };
    });
    const previews = runners.flatMap(({ actor }, i) => {
      const label = actor.querySelector<HTMLElement>(".call-preview");
      return label ? [{ label, i, w: 0, h: 0 }] : [];
    });
    function positionPreviews(roaming: Set<number>) {
      const placed: Box[] = [];
      // After two balls collide, both owners can be crossing other groups.
      for (const i of roaming) {
        const { x, y } = runners[i];
        const r = layout[i].size / 2;
        const { keeper } = layout[i];
        const half = keeper?.dive || keeper?.rush?.tackle ? r : r * .45;
        placed.push({ left: x - half, right: x + half, top: y - r, bottom: y + r * 1.2, keeper: !!layout[i].keeper });
      }
      function position({ label, i, w, h }: typeof previews[number]) {
        const { x, y, pose } = runners[i];
        const headroom = pose >= 336 ? headerLift(pose) * layout[i].size : 0;
        const box = placePreview(layout[i], x, y - headroom, w, h, width, height, placed);
        placed.push(box);
        const side = box.side === "left" || box.side === "right";
        const arrow = side ? y - box.top : x - box.left;
        if (label.dataset.side !== box.side) label.dataset.side = box.side;
        label.style.transform = `translate(${(box.left - x).toFixed(2)}px, ${(box.top - y).toFixed(2)}px)`;
        label.style.setProperty("--pointer", arrow.toFixed(2) + "px");
      }
      for (const item of previews) if (!roaming.has(item.i)) position(item);
      for (const item of previews) if (roaming.has(item.i)) position(item);
      placed.splice(0, roaming.size);
      for (const { ball, x, y, lift, diameter } of balls) {
        const r = diameter / 2;
        ball.toggleAttribute("data-under-preview", placed.some(b => x + r > b.left && x - r < b.right &&
          y - lift + r > b.top && y - lift - r < b.bottom));
      }
    }
    function draw(dt = 0) {
      if (!layout) return;
      busy.clear();
      runners.forEach(({ actor, sprite }, i) => {
        // Keep the first pose planted until this player's stride is ready.
        if (!sprite.dataset.playing || occupied(actor.dataset)) busy.add(i);
      });
      const roaming = new Set<number>();
      for (const i of keepers) roaming.add(i);
      view.field = stepField(layout, teamsInPlay, dt, busy, balls[0].diameter / 2, view.field, view.arriving);
      view.arriving.forEach((_, i) => {
        const offset = view.field.offsets[i];
        if (Math.hypot(offset.x, offset.y) < 2) {
          view.arriving.delete(i);
          const newcomer = view.newcomers.delete(i);
          finishRun(actors[i], newcomer);
          if (newcomer && actors[i].dataset.greeting) {
            const team = teamsInPlay.find(t => i >= t.first && i < t.first + t.count);
            team.practice.welcome = i;
            team.practice.greetUntil = team.practice.time + 1.5;
          }
        }
      });
      balls.forEach((item, index) => {
        const { team, ball, icon } = item;
        const pass = view.field.frames[index];
        if (team.retrieval || team.reception) roaming.add(team.from);
        ball.toggleAttribute("data-behind", behindPlayer(layout, 0, pass, view.field.poses));
        ball.toggleAttribute("data-net", pass.inNet);
        const field = layout[team.first].pitch;
        const covered = field && (field.vertical
          ? pass.y > field.frontHigh && Math.abs(pass.x - field.goal) < field.halfMouth
          : (pass.x < field.frontLow || pass.x > field.frontHigh) && Math.abs(pass.y - field.goal) < field.halfMouth);
        ball.toggleAttribute("data-mesh", !!covered);
        const frame = rollBall(team.spin, dt ? pass.x - item.x : 0, dt ? pass.y - item.y : 0, item.diameter);
        item.x = pass.x;
        item.y = pass.y;
        item.lift = pass.lift;
        ball.style.transform = `translate3d(${pass.x}px, ${pass.y}px, 0) translate(-50%, -50%)`;
        icon.style.transform = `translateY(${-pass.lift}px)`;
        if (frame !== item.frame) {
          item.frame = frame;
          icon.style.backgroundPosition = `${frame % 32 * 100 / 31}% ${Math.floor(frame / 32) * 100 / 7}%`;
        }
        pass.poses.forEach(({ x, y, facing, frame }, j) => {
          const index = team.first + j;
          const runner = runners[index];
          const { actor, sprite, point } = runner;
          if (x !== runner.x || y !== runner.y) {
            runner.x = x;
            runner.y = y;
            actor.style.transform = `translate3d(${x}px, ${y}px, 0) translate(-50%, -50%)`;
          }
          point.x = origin.left + x;
          point.y = origin.top + y;
          const action = team.practice.action;
          const activity = action?.player === index ? action.kind : undefined;
          if (activity !== runner.activity) {
            if (activity) sprite.dataset.activity = activity;
            else delete sprite.dataset.activity;
            runner.activity = activity;
          }
          if (runner.facing !== facing) {
            runner.facing = facing;
            actor.style.setProperty("--turn", String(facing));
          }
          const pose = actionFrame(actor.dataset, time.current, frame);
          if (runner.pose !== pose) {
            if (pose >= 312 || runner.pose >= 312 || runner.pose < 0) {
              const lift = pose >= 336 ? headerLift(pose) : jumpLift(pose);
              sprite.toggleAttribute("data-jump", lift > 0);
              if (lift) sprite.style.setProperty("--jump", lift * 100 + "%");
            }
            runner.pose = pose;
            sprite.style.setProperty("--pose", `${pose % 9 * 100 / 8}% ${Math.floor(pose / 9) * 100 / 39}%`);
            // The close-up can switch from the preview atlas mid-stride.
            if (close) sprite.style.setProperty("--detail-pose", `${pose % 8 * 100 / 7}% ${Math.floor(pose / 8) * 100 / 21}%`);
          }
        });
      });
      positionPreviews(roaming);
    }
    function measure() {
      origin = root.getBoundingClientRect();
      rememberSeats(seats.current, points);
      const { clientWidth: w, clientHeight: h } = root;
      if (!w || !h) return;
      width = w;
      height = h;
      if (view.width !== width || view.height !== height) {
        view.field = undefined;
        view.width = width;
        view.height = height;
      }
      const ground = root.parentElement;
      const bounds = close ? undefined
        : pitchBounds(ground.clientWidth, ground.clientHeight, root.offsetLeft, root.offsetTop);
      layout = arrange(sizes.split(",").map(Number), w, h, close, bounds, keepers, !close && !squads);
      actors.forEach((actor, i) => {
        const { size, preview } = layout[i];
        actor.style.setProperty("--runner", size + "px");
        if (preview) {
          actor.style.setProperty("--preview-width", preview.width + "px");
          actor.dataset.compact = String(preview.compact);
          actor.dataset.multiline = String(preview.multiline);
        }
      });
      balls.forEach((item) => {
        const diameter = Math.max(8, layout[item.team.first].size * (close ? 0.15 : 0.19));
        item.diameter = diameter;
        item.ball.style.setProperty("--ball", diameter + "px");
      });
      for (const item of previews) {
        item.w = item.label.offsetWidth;
        item.h = item.label.offsetHeight;
      }
      draw();
    }
    const resize = new ResizeObserver(measure);
    resize.observe(root);
    for (const { label } of previews) resize.observe(label, { box: "border-box" });
    measure();
    if (layout && before && before.keys !== keys && (close || !selected)) {
      actors.forEach((actor, i) => {
        const p = players[i];
        if (before.active.has(p.call)) {
          const previousRun =
            p.self && before.participant ? before.points.get(before.participant) : undefined;
          const run = runToGroup(
            actor,
            before.points.get(p.key) ?? previousRun,
            !before.active.has(p.key),
            stopped || prefersReducedMotion(),
          );
          if (run) {
            const pose = view.field.poses[i];
            pose.x += run.dx;
            pose.y += run.dy;
            view.arriving.set(i, Math.max(run.speed, layout[i].size * 1.5));
            if (run.newcomer) view.newcomers.add(i);
          }
        }
      });
      if (view.arriving.size) draw();
    }
    const stop = stopped ? undefined : startFieldClock(compact, (elapsed) => {
      time.current += elapsed;
      draw(elapsed);
    }, getTelegramWebApp());
    return () => {
      resize.disconnect();
      stop?.();
    };
  }, [keys, benchKeys, sizes, stopped, close, compact]);

  return (
    <>
      <div ref={seats} className="pitch-bench" role="group" aria-label="Ждут принятия">
        {bench.map((p, i) => (
          <button
            key={p.key}
            data-seat={p.key}
            data-team={teamOf(p.call)}
            data-highlight={highlight === p.call}
            aria-label={p.name + " · На лавке · Открыть игру"}
            onPointerEnter={(e) => {
              if (e.pointerType === "mouse") setAiming(p.key);
            }}
            onPointerLeave={() => setAiming(undefined)}
            onFocus={() => setAiming(p.key)}
            onBlur={() => setAiming(undefined)}
            onClick={() => select(p.call)}
          >
            <Footballer team={i ? 2 : 1} index={i} seated />
            <b>{p.name}</b>
          </button>
        ))}
      </div>
      {!!sideline.length && (
        <div className="field-sideline" aria-hidden="true" data-paused={paused}>
          {sideline.map((message) => (
            <div key={message.id} data-reaction={message.reaction}>
              <Footballer {...chatAppearance(message)} reaction={paused ? null : message.reaction} />
              <SpeechBubble message={message} />
            </div>
          ))}
        </div>
      )}
      <div className="playground" ref={pitch} data-paused={stopped}>
        {groups.flatMap((g) =>
          g.map((p, i) => {
            const team = teamOf(p.call);
            const message = speaking.get(p.key);
            const actor = (
              <>
                <Footballer
                  motion={close ? "close" : "field"}
                  reactionId={message?.id}
                  team={team}
                  index={i}
                  reaction={stopped || message?.reaction === "👋" ? null : message?.reaction}
                />
                {!!i && (
                  <span className="pitch-hello" aria-hidden="true">
                    Привет!
                  </span>
                )}
              </>
            );
            if (close)
              return (
                <div className="pitch-person" key={p.key} data-team={team} aria-hidden="true">
                  {actor}
                </div>
              );
            return (
              <button
                type="button"
                className="pitch-person"
                key={p.key}
                data-team={team}
                data-yard-game={squads ? p.call : undefined}
                data-lit={highlightedGame ? highlightedGame === p.call : undefined}
                aria-label={
                  !p.call
                    ? "Ищу игру"
                    : squads ? [p.name, p.title, p.time].filter(Boolean).join(" · ")
                    : p.name +
                      (i ? " · Открыть игру" : " · " + p.title + (p.recruiting ? " · Нужны игроки" : "") + " · " + (p.playingLabel || p.time)) +
                      (p.pending ? " · Без ответа " + p.pending : "")
                }
                aria-haspopup={squads ? undefined : "dialog"}
                aria-expanded={squads ? undefined : selected === p.call}
                data-highlight={squads ? target === p : highlight === p.call}
                data-self={p.self}
                data-reaction={message?.reaction}
                data-speaking={!!message}
                data-typing={writer?.key === p.key || undefined}
                data-conversation={conversations.has(p.call)}
                data-leader={i === 0}
                onPointerEnter={(e) => {
                  if (e.pointerType === "mouse") setAiming(p.key);
                }}
                onFocus={(e) => {
                  if (e.currentTarget.matches(":focus-visible")) setAiming(p.key);
                }}
                onBlur={() => setAiming(undefined)}
                onPointerLeave={() => setAiming(undefined)}
                onPointerDown={() => setAiming(p.key)}
                onPointerCancel={() => setAiming(undefined)}
                onPointerUp={() => setAiming(undefined)}
                onClick={() => {
                  setAiming(undefined);
                  select(p.call);
                }}
              >
                {actor}
                <Presence>{message && <SpeechBubble key={message.id} message={message} />}</Presence>
                {!i && !squads && (
                  <span className="call-preview" data-started={!!p.playingLabel || undefined} data-recruiting={p.recruiting || undefined} aria-hidden="true">
                    {p.recruiting && <span className="call-needed">Нужны игроки</span>}
                    <strong>{p.title}</strong>
                    <span>{p.playingLabel || p.time}</span>
                    {!!p.pending && <small>{p.pending}</small>}
                  </span>
                )}
                <b className="player-name">{p.name}</b>
              </button>
            );
          }),
        )}
        {groups.map((g) => (
          <div className="pitch-pass" key={g[0].key} aria-hidden="true">
            <span />
          </div>
        ))}
      </div>
      {!!remaining && (
        <button className="field-more" onClick={() => setAnchor(rows[start ? 0 : 4].id)}>
          {start ? "Назад" : "Ещё " + remaining}
          <ChevronRight size={16} />
        </button>
      )}
    </>
  );
}
