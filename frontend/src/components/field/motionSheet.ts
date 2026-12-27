/// <reference types="vite/client" />
import { tintKit } from "../home/kitArt";
import { appVersion } from "../../pwa/registerPwa";
import { cachedSprite } from "./spriteCache";
import KitWorker from "./kit.worker?worker&inline";

// Share one worker across the visible teams, releasing it after the batch.
let worker: Worker | undefined;
let sequence = 0;
const pending = new Map<number, (blob: Blob | null) => void>();

function stop() {
  worker?.terminate();
  worker = undefined;
  for (const resolve of pending.values()) resolve(null);
  pending.clear();
}

async function paintInWorker(image: HTMLImageElement, color: string) {
  if (typeof Worker === "undefined" || typeof OffscreenCanvas === "undefined" ||
      typeof createImageBitmap === "undefined") return null;
  const bitmap = await createImageBitmap(image);
  try {
    if (!worker) {
      // Inline the small worker to avoid a dependent request after image.decode().
      worker = new KitWorker();
      worker.onerror = worker.onmessageerror = stop;
      worker.onmessage = ({ data: { id, blob } }) => {
        pending.get(id)?.(blob);
        pending.delete(id);
        if (!pending.size) stop();
      };
    }
    const id = ++sequence;
    worker.postMessage({ id, bitmap, color }, [bitmap]);
    return new Promise<Blob | null>(resolve => pending.set(id, resolve));
  } catch {
    bitmap.close();
    if (!pending.size) stop();
    return null;
  }
}

async function paint(src: string, color: string) {
  const image = new Image();
  image.src = src;
  await image.decode();
  const blob = await paintInWorker(image, color).catch(() => null);
  if (blob) return blob;

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  tintKit(ctx, [color, color]);
  return new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(result => {
      canvas.width = 0;
      if (result) resolve(result);
      else reject(new Error("Cannot encode player atlas"));
    });
  });
}

// Keep the previous pose until the browser can paint the replacement.
async function decode(blob: Blob) {
  const image = new Image();
  const url = URL.createObjectURL(blob);
  image.src = url;
  try {
    await image.decode();
    return url;
  } catch (error) {
    URL.revokeObjectURL(url);
    throw error;
  }
}

export function motionSheet(key: string, src: string, color: string) {
  return cachedSprite(key, appVersion(), () => paint(src, color), decode);
}
