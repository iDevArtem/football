/// <reference types="vite/client" />
import { tintKit } from "../home/kitArt";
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

export async function motionSheet(image: HTMLImageElement, color: string) {
  await image.decode();
  const blob = await paintInWorker(image, color).catch(() => null);
  if (blob) return URL.createObjectURL(blob);

  const canvas = document.createElement("canvas");
  canvas.width = image.naturalWidth;
  canvas.height = image.naturalHeight;
  const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
  ctx.drawImage(image, 0, 0);
  tintKit(ctx, [color, color]);
  return new Promise<string>((resolve, reject) => {
    canvas.toBlob(result => result ? resolve(URL.createObjectURL(result)) : reject());
  });
}
