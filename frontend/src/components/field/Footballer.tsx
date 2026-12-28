import { type CSSProperties, useEffect, useRef } from "react";
import { dress } from "../home/kitArt";
import { prefersReducedMotion } from "../home/homeUtils";
import { reactions, type Reaction } from "./chat";
import { motionSheet } from "./motionSheet";

const shirts = ["yellow", "blue", "red", "purple", "green", "white"];
const frames = [2, 0, 1];

// Reuse each cutout for the field, its shadow and the close-up.
const atlases = ["players", "players-alt", "gestures", "gestures-alt"];
const stills = atlases.map(name => new URL(`../../../assets/field-${name}.webp`, import.meta.url).href);
const closeUps = [0, 1, 2, 3].map(model => new URL(`../../../assets/field-play-${model}.webp`, import.meta.url).href);
const cutouts = new Map<string, Promise<string>>();
const sheets: HTMLImageElement[] = [];
function cutout(team: number, frame: number, sheet: number) {
  const color = shirts[team];
  const key = color + frame + sheet;
  if (!cutouts.has(key)) {
    if (!sheets[sheet]) {
      const image = new Image();
      image.src = stills[sheet];
      sheets[sheet] = image;
    }
    const atlas = sheets[sheet];
    const render = atlas.decode().then(() => {
      const canvas = document.createElement("canvas");
      dress(canvas, atlas, frame, [color, color], sheet < 2 ? 2 : 5);
      return new Promise<string>((resolve, reject) => {
        canvas.toBlob((blob) => (blob ? resolve(URL.createObjectURL(blob)) : reject()), "image/png");
      });
    });
    cutouts.set(key, render.catch(error => {
      cutouts.delete(key);
      if (sheets[sheet] === atlas) delete sheets[sheet];
      throw error;
    }));
  }
  return cutouts.get(key)!;
}

// Share a tinted sheet between players in the same kit. Only retain it
// while it is on screen, especially the larger close-up version.
const playing = new Map<string, { url: Promise<string>; users: number; model: number }>();

function loadMotion(team: number, model: number, close: boolean) {
  const key = [team, model, close].join("-");
  if (!playing.has(key)) {
    // The 9×40 overview continues after the 176 common poses with saves and headers.
    const src = close
      ? closeUps[model]
      : new URL(`../../../assets/field-small-${model}.webp`, import.meta.url).href;
    const url = motionSheet(key, src, shirts[team]);
    playing.set(key, { url, users: 0, model });
  }
  const sheet = playing.get(key)!;
  sheet.users++;
  return {
    url: sheet.url,
    release() {
      if (--sheet.users === 0) queueMicrotask(() => {
        if (sheet.users) return;
        playing.delete(key);
        sheet.url.then(url => URL.revokeObjectURL(url), () => {});
      });
    },
  };
}

// Warm only the field's immutable images. Do not install a service worker
// route or fetch every combination of model and shirt for a close-up.
const warmed = new Set<string>();
export function warmField() {
  const connection = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  if (connection?.saveData || connection?.effectiveType?.includes("2g")) return;
  const visible = [...playing.values()];
  let cancelled = false;
  async function warm() {
    await Promise.allSettled(visible.map(sheet => sheet.url));
    const sources = [
      new URL("../../../assets/field-close.webp", import.meta.url).href,
      ...visible.map(sheet => closeUps[sheet.model]),
      ...stills,
      new URL("../../../assets/grass.webp", import.meta.url).href,
    ];
    for (const src of sources) {
      if (warmed.has(src)) continue;
      await new Promise<void>(resolve => {
        if (window.requestIdleCallback) window.requestIdleCallback(() => resolve(), { timeout: 2000 });
        else window.setTimeout(resolve, 150);
      });
      if (cancelled || document.hidden || !navigator.onLine) return;
      warmed.add(src);
      await new Promise<void>(resolve => {
        const image = new Image();
        image.fetchPriority = "low";
        image.onload = () => resolve();
        image.onerror = () => { warmed.delete(src); resolve(); };
        image.src = src;
      });
    }
  }
  void warm();
  return () => { cancelled = true; };
}

export function Footballer({
  team,
  index,
  seated = false,
  reaction,
  reactionId,
  motion,
}: {
  team: number;
  index: number;
  seated?: boolean;
  reaction?: Reaction | null;
  reactionId?: string;
  motion?: "field" | "close";
}) {
  const actor = useRef<HTMLSpanElement>(null);
  const frame = seated ? 3 : frames[index % 3];
  const sheet = seated ? index % 2 : (team + Math.floor(index / 3)) % 2;
  const model = index % 3 === 0 ? sheet : 1 + index % 3;
  useEffect(() => {
    const el = actor.current;
    let active = true;
    const small = motion && loadMotion(team, model, false);
    const large = motion === "close" ? loadMotion(team, model, true) : null;
    function show(url: string, detailed = false) {
      if (active) {
        delete el.dataset.fallback;
        el.toggleAttribute("data-detailed", detailed);
        if (motion) el.dataset.playing = "true";
        el.style.setProperty("--sprite", "url(" + url + ")");
      }
    }
    if (small) {
      let detailed = false;
      small.url.then(url => { if (!detailed) show(url); }, () => {});
      if (large) large.url.then(url => { detailed = true; show(url, true); }, () => {});
    } else {
      cutout(team, frame, sheet).then(show, () => {
        if (active) el.dataset.fallback = "true";
      });
    }
    return () => {
      active = false;
      delete el.dataset.playing;
      el.style.removeProperty("--sprite");
      small?.release();
      large?.release();
    };
  }, [team, model, frame, sheet, motion]);
  useEffect(() => {
    if (!reaction || prefersReducedMotion()) return;
    const el = actor.current;
    let active = true;
    const finish = () => {
      active = false;
      el.style.removeProperty("--gesture");
      delete el.dataset.gesture;
    };
    const timer = window.setTimeout(finish, reaction === "⚽" ? 950 : 1800);
    const pose = (index % 3) * 5 + Object.keys(reactions).indexOf(reaction);
    cutout(team, pose, sheet + 2)
      .then((url) => {
        if (!active) return;
        el.style.setProperty("--gesture", "url(" + url + ")");
        el.dataset.gesture = reaction;
      })
      .catch(() => {
        /* Keep the regular pose and speech bubble. */
      });
    return () => {
      window.clearTimeout(timer);
      finish();
    };
  }, [index, team, sheet, reaction, reactionId]);
  const pose = motion ? { "--ready": `${model * 100 / 3}% ${team * 20}%` } as CSSProperties : undefined;
  return <span className="field-actor" ref={actor} aria-hidden="true" data-frame={frame} data-motion={motion} style={pose} />;
}

export function Portrait({
  team,
  index,
  seated = false,
}: {
  team: number;
  index: number;
  seated?: boolean;
}) {
  return (
    <span className="group-face">
      <Footballer team={team} index={index} seated={seated} />
    </span>
  );
}
