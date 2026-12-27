import { createHash } from "node:crypto";
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    {
      name: "footbolink-build-version",
      apply: "build",
      enforce: "post",
      generateBundle(_, bundle) {
        // The entry hashes in the final HTML include lazy imports. Identical
        // builds on different replicas must advertise the same version.
        const page = bundle["index.html"];
        if (page?.type !== "asset" || typeof page.source !== "string") this.error("Missing index.html");
        const version = createHash("sha256").update(page.source).digest("hex").slice(0, 12);
        page.source = page.source.replace("</head>", `  <meta name="app-version" content="${version}">\n  </head>`);
        this.emitFile({ type: "asset", fileName: "version.json", source: JSON.stringify({ version }) });
      },
    },
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      manifestFilename: "manifest.webmanifest",
      // Icons are downloaded on demand and must not block worker installation.
      includeManifestIcons: false,
      manifest: {
        id: "/",
        name: "Футбол",
        short_name: "Футбол",
        description: "Организация футбольных матчей, составов и клубов",
        lang: "ru",
        start_url: "/",
        scope: "/",
        display: "standalone",
        display_override: ["standalone", "minimal-ui"],
        orientation: "any",
        background_color: "#123c2a",
        theme_color: "#123c2a",
        categories: ["sports", "social"],
        icons: [
          {
            src: "/pwa/pwa-192x192.png",
            sizes: "192x192",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa/pwa-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "any",
          },
          {
            src: "/pwa/pwa-maskable-512x512.png",
            sizes: "512x512",
            type: "image/png",
            purpose: "maskable",
          },
        ],
        shortcuts: [
          {
            name: "Афиша",
            short_name: "Афиша",
            url: "/games",
            icons: [{ src: "/pwa/pwa-192x192.png", sizes: "192x192" }],
          },
          {
            name: "Мои игры",
            short_name: "Игры",
            url: "/cabinet/games",
            icons: [{ src: "/pwa/pwa-192x192.png", sizes: "192x192" }],
          },
          {
            name: "Профиль",
            short_name: "Профиль",
            url: "/cabinet/profile",
            icons: [{ src: "/pwa/pwa-192x192.png", sizes: "192x192" }],
          },
        ],
      },
      workbox: {
        // Keep the same scope and precache name so activation evicts the old shell.
        globPatterns: ["offline.html"],
        inlineWorkboxRuntime: true,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: null,
        runtimeCaching: [
          {
            urlPattern: ({ request, url, sameOrigin }) =>
              sameOrigin && request.mode === "navigate" && !/^\/(api|healthz)(\/|$)/.test(url.pathname),
            handler: "NetworkOnly",
            options: { precacheFallback: { fallbackURL: "/offline.html" } },
          },
          {
            urlPattern: /^https:\/\/telegram\.org\/js\/telegram-web-app\.js/,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "telegram-sdk-cache",
              expiration: {
                maxEntries: 2,
                maxAgeSeconds: 60 * 60 * 24 * 7,
              },
            },
          },
        ],
      },
    }),
  ],
  server: {
    port: 5173,
    proxy: {
      "/api": {
        target: "http://localhost:8000",
        changeOrigin: true,
      },
    },
  },
  build: {
    outDir: "dist",
    rollupOptions: {
      output: {
        // Keep the framework cacheable across releases and avoid one request per shared icon.
        manualChunks: {
          vendor: ["react", "react-dom", "react-router-dom", "lucide-react"],
        },
      },
    },
  },
});
