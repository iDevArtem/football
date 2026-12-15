import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const frontendDir = path.resolve(__dirname, "..");
const pwaDir = path.join(frontendDir, "public", "pwa");
const splashDir = path.join(pwaDir, "splash");
const oswaldFontPath = path.join(frontendDir, "public", "assets", "Oswald_700Bold.woff");

const require = createRequire(import.meta.url);
const resvgPath =
  process.env.RESVG_MODULE || "/tmp/pwa-gen/node_modules/@resvg/resvg-js";
const { Resvg } = require(resvgPath);

fs.mkdirSync(splashDir, { recursive: true });

const iconSvg = fs.readFileSync(path.join(pwaDir, "icon.svg"), "utf8");
const innerIconMarkup = iconSvg
  .replace(/^<svg[^>]*>/, "")
  .replace(/<\/svg>\s*$/, "");

const transparentEmblemMarkup = innerIconMarkup.replace(
  /<rect width="512" height="512"[^>]*\/>/g,
  ""
);

function renderSvgToPng(svgString, width, height, fontFiles = []) {
  const resvg = new Resvg(svgString, {
    fitTo: { mode: "width", value: width },
    font: {
      fontFiles,
      loadSystemFonts: true,
      defaultFontFamily: "Oswald",
    },
  });
  const rendered = resvg.render();
  if (rendered.width !== width || rendered.height !== height) {
    throw new Error(
      `Rendered ${rendered.width}x${rendered.height}, expected ${width}x${height}`
    );
  }
  return rendered.asPng();
}

// 1. Standard icons
const standardIcons = [
  { name: "favicon-16x16.png", size: 16 },
  { name: "favicon-32x32.png", size: 32 },
  { name: "apple-touch-icon.png", size: 180 },
  { name: "pwa-192x192.png", size: 192 },
  { name: "pwa-512x512.png", size: 512 },
];

for (const { name, size } of standardIcons) {
  const png = renderSvgToPng(iconSvg, size, size);
  fs.writeFileSync(path.join(pwaDir, name), png);
  console.log(`Generated ${name} (${size}x${size})`);
}

// 2. Maskable 512x512 icon (emblem scaled to 78% inside 80% safe zone on #100b1f)
const maskableSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512" width="512" height="512">
  <rect width="512" height="512" fill="#100b1f" />
  <g transform="translate(56.32 56.32) scale(0.78)">
    ${innerIconMarkup}
  </g>
</svg>`;
fs.writeFileSync(
  path.join(pwaDir, "pwa-maskable-512x512.png"),
  renderSvgToPng(maskableSvg, 512, 512)
);
console.log("Generated pwa-maskable-512x512.png (512x512)");

// 3. iOS Portrait Splash Screens
const iosSplashSizes = [
  [1320, 2868],
  [1290, 2796],
  [1206, 2622],
  [1179, 2556],
  [1284, 2778],
  [1170, 2532],
  [1125, 2436],
  [828, 1792],
  [750, 1334],
];

const fontFiles = fs.existsSync(oswaldFontPath) ? [oswaldFontPath] : [];

for (const [w, h] of iosSplashSizes) {
  const emblemSize = Math.round(Math.min(w, h) * 0.3);
  const emblemScale = emblemSize / 512;
  const emblemX = Math.round((w - emblemSize) / 2);
  const emblemY = Math.round(h * 0.42 - emblemSize / 2);
  const titleY = emblemY + emblemSize + Math.round(emblemSize * 0.34);
  const fontSize = Math.round(emblemSize * 0.24);
  const barWidth = Math.round(emblemSize * 0.32);
  const barHeight = Math.max(4, Math.round(emblemSize * 0.022));
  const barX = Math.round((w - barWidth) / 2);
  const barY = titleY + Math.round(fontSize * 0.42);

  const splashSvg = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${w} ${h}" width="${w}" height="${h}">
    <defs>
      <radialGradient id="topGlow" cx="50%" cy="6%" r="58%">
        <stop offset="0%" stop-color="#6c26bd" stop-opacity="0.34" />
        <stop offset="55%" stop-color="#1a1030" stop-opacity="0.22" />
        <stop offset="100%" stop-color="#100b1f" stop-opacity="0" />
      </radialGradient>
      <radialGradient id="midGlow" cx="50%" cy="42%" r="36%">
        <stop offset="0%" stop-color="#ffce48" stop-opacity="0.16" />
        <stop offset="100%" stop-color="#100b1f" stop-opacity="0" />
      </radialGradient>
      <linearGradient id="accentBar" x1="0%" y1="0%" x2="100%" y2="0%">
        <stop offset="0%" stop-color="#ffbc31" />
        <stop offset="50%" stop-color="#ffe17a" />
        <stop offset="100%" stop-color="#ffc139" />
      </linearGradient>
    </defs>
    <rect width="${w}" height="${h}" fill="#100b1f" />
    <rect width="${w}" height="${h}" fill="url(#topGlow)" />
    <rect width="${w}" height="${h}" fill="url(#midGlow)" />
    <g transform="translate(${emblemX} ${emblemY}) scale(${emblemScale})">
      ${transparentEmblemMarkup}
    </g>
    <text
      x="${Math.round(w / 2)}"
      y="${titleY}"
      text-anchor="middle"
      fill="#faf8ff"
      font-family="Oswald, Impact, Arial Narrow, sans-serif"
      font-weight="700"
      font-size="${fontSize}"
      letter-spacing="${Math.round(fontSize * 0.12)}"
    >ФУТБОЛ</text>
    <rect x="${barX}" y="${barY}" width="${barWidth}" height="${barHeight}" rx="${Math.round(barHeight / 2)}" fill="url(#accentBar)" />
  </svg>`;

  const filename = `iphone-${w}x${h}.png`;
  const png = renderSvgToPng(splashSvg, w, h, fontFiles);
  fs.writeFileSync(path.join(splashDir, filename), png);
  console.log(`Generated splash/${filename} (${w}x${h})`);
}
