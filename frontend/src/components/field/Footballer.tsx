import { useEffect, useRef } from "react";
import { dress } from "../home/kitArt";
import { prefersReducedMotion } from "../home/homeUtils";
import { reactions, type Reaction } from "./chat";

const shirts = ["yellow", "blue", "red", "purple", "green", "white"];
const frames = [2, 0, 1];

// Reuse each cutout for the field, its shadow and the close-up. Load gestures on demand.
const atlases = ["field-players", "field-players-alt", "field-gestures", "field-gestures-alt"];
const cutouts = new Map<string, Promise<string>>();
const sheets: HTMLImageElement[] = [];
function cutout(team: number, frame: number, sheet: number) {
  const color = shirts[team];
  const key = color + frame + sheet;
  if (!cutouts.has(key)) {
    if (!sheets[sheet]) {
      const image = new Image();
      image.src = "/assets/" + atlases[sheet] + ".webp";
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

export function Footballer({
  team,
  index,
  seated = false,
  reaction,
}: {
  team: number;
  index: number;
  seated?: boolean;
  reaction?: Reaction | null;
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
  }, [index, team, sheet, reaction]);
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
