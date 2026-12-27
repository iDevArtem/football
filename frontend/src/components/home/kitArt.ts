export const kits: Record<string, string> = {
  blue: "#52bcff",
  yellow: "#ffcf09",
  red: "#ff6865",
  purple: "#bc94ff",
  green: "#54dc92",
  white: "#ffffff",
};

// The two kit channels in the atlas are magenta and blue. Preserve folds and highlights
// when mapping them to the actual pair, independently of who scored or won.
export function dress(
  canvas: HTMLCanvasElement,
  image: HTMLImageElement,
  frame: number,
  colors: string[],
  columns = 3,
) {
  const size = image.naturalWidth / columns;
  canvas.width = canvas.height = Math.floor(size) - 6;
  const ctx = canvas.getContext("2d", { willReadFrequently: true });
  if (!ctx) return;
  ctx.drawImage(
    image,
    3 + (frame % columns) * size,
    3 + Math.floor(frame / columns) * size,
    canvas.width,
    canvas.height,
    0,
    0,
    canvas.width,
    canvas.height,
  );
  tintKit(ctx, colors);
}

export function tintKit(ctx: CanvasRenderingContext2D | OffscreenCanvasRenderingContext2D, colors: string[]) {
  const { canvas } = ctx;
  const rgb = colors.map((color) =>
    kits[color]
      .slice(1)
      .match(/../g)
      .map((x) => parseInt(x, 16)),
  );
  const pixels = ctx.getImageData(0, 0, canvas.width, canvas.height);
  const data = pixels.data;
  for (let i = 0; i < data.length; i += 4) {
    if (!data[i + 3]) continue;
    const r = data[i],
      g = data[i + 1],
      b = data[i + 2];
    const first = r > b;
    const key = first ? Math.min(r - g, 2 * (b - g)) : Math.min(b - r, 2 * (b - g));
    if (key < 3) continue;
    const weight = Math.min(1, (key - 3) / 20);
    const light = Math.min(r, g, b);
    const shade = (Math.max(r, b) - light) / 255;
    for (let c = 0; c < 3; c++) {
      data[i + c] += weight * (light + shade * rgb[first ? 0 : 1][c] - data[i + c]);
    }
  }
  ctx.putImageData(pixels, 0, 0);
}
