import { useEffect, useRef } from "react";
import { dress, tintKit } from "../home/kitArt";
import { prefersReducedMotion } from "../home/homeUtils";
import { reactions, type Reaction } from "./chat";

const shirts = ["yellow", "blue", "red", "purple", "green", "white"];
const frames = [2, 0, 1];

// Reuse each cutout for the field, its shadow and the close-up. Load gestures on demand.
const atlases = ["players", "players-alt", "gestures", "gestures-alt"];
const cutouts = new Map<string, Promise<string>>();
const sheets: HTMLImageElement[] = [];
function cutout(team: number, frame: number, sheet: number) {
  const color = shirts[team];
  const key = color + frame + sheet;
  if (!cutouts.has(key)) {
    if (!sheets[sheet]) {
      const image = new Image();
      image.src = new URL(`../../../assets/field-${atlases[sheet]}.webp`, import.meta.url).href;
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
    cutouts.set(key, render);
  }
  return cutouts.get(key)!;
}

// Share a tinted sheet between players in the same kit. Only retain it
// while it is on screen, especially the larger close-up version.
const playing = new Map<string, { url: Promise<string>; users: number }>();

function loadMotion(team: number, model: number, close: boolean) {
  const key = [team, model, close].join("-");
  if (!playing.has(key)) {
    const image = new Image();
    image.src = new URL(`../../../assets/field-play-${model}.webp`, import.meta.url).href;
    const url = image.decode().then(() => {
      const canvas = document.createElement("canvas");
      canvas.width = canvas.height = close ? image.naturalWidth : 8 * 128;
      const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
      ctx.drawImage(image, 0, 0, canvas.width, canvas.height);
      tintKit(ctx, [shirts[team], shirts[team]]);
      return new Promise<string>((resolve, reject) => {
        canvas.toBlob(blob => blob ? resolve(URL.createObjectURL(blob)) : reject());
      });
    });
    playing.set(key, { url, users: 0 });
  }
  const sheet = playing.get(key)!;
  sheet.users++;
  return {
    url: sheet.url,
    release() {
      if (--sheet.users === 0) {
        playing.delete(key);
        sheet.url.then(url => URL.revokeObjectURL(url), () => {});
      }
    },
  };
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
  useEffect(() => {
    const el = actor.current;
    let active = true;
    cutout(team, frame, sheet)
      .then((url) => {
        if (!active) return;
        delete el.dataset.fallback;
        el.style.setProperty("--sprite", "url(" + url + ")");
      })
      .catch(() => {
        if (active) el.dataset.fallback = "true";
      });
    return () => {
      active = false;
    };
  }, [frame, team, sheet]);
  useEffect(() => {
    if (!motion) return;
    const el = actor.current;
    const model = index % 3 === 0 ? sheet : 1 + index % 3;
    const atlas = loadMotion(team, model, motion === "close");
    let active = true;
    atlas.url.then(url => {
      if (active) {
        el.style.setProperty("--motion", "url(" + url + ")");
        el.dataset.playing = "true";
      }
    }).catch(() => {
      // The individual still is already available if the motion sheet fails.
    });
    return () => {
      active = false;
      delete el.dataset.playing;
      el.style.removeProperty("--motion");
      atlas.release();
    };
  }, [team, index, sheet, motion]);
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
  return <span className="field-actor" ref={actor} aria-hidden="true" data-frame={frame} />;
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
