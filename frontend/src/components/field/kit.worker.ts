import { tintKit } from "../home/kitArt";

interface Sheet {
  id: number;
  bitmap: ImageBitmap;
  color: string;
}

async function paint({ id, bitmap, color }: Sheet) {
  let blob: Blob | null = null;
  let canvas: OffscreenCanvas | undefined;
  try {
    canvas = new OffscreenCanvas(bitmap.width, bitmap.height);
    const ctx = canvas.getContext("2d", { willReadFrequently: true })!;
    ctx.drawImage(bitmap, 0, 0);
    tintKit(ctx, [color, color]);
    blob = await canvas.convertToBlob();
  } catch {
    // Some WebViews support OffscreenCanvas but lack 2D or PNG encoding.
  } finally {
    bitmap.close();
    if (canvas) canvas.width = 0;
  }
  self.postMessage({ id, blob });
}

// One 1344×3024 close-up alone requires 16 MiB of RGBA storage.
let queue = Promise.resolve();
self.onmessage = ({ data }: MessageEvent<Sheet>) => {
  queue = queue.then(() => paint(data));
};
