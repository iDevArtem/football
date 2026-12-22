import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false,
      manifestFilename: "manifest.webmanifest",
      // The PNG icons are already included by the Workbox glob below.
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
        orientation: "portrait-primary",
        background_color: "#100b1f",
        theme_color: "#100b1f",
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
        globPatterns: ["**/*.{js,css,html,woff,svg,png,webp,ico}"],
        globIgnores: ["**/pwa/splash/**"],
        // Only Vite bundles are fingerprinted. Public fonts and artwork need revisions.
        dontCacheBustURLsMatching: /^assets\/.+-[\w-]{8}\.(?:js|css)$/,
        cleanupOutdatedCaches: true,
        clientsClaim: true,
        skipWaiting: true,
        navigateFallback: "/index.html",
        navigateFallbackDenylist: [/^\/api(?:[/?]|$)/, /^\/healthz(?:\?|$)/],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.startsWith("/api/"),
            handler: "NetworkOnly",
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
  },
});
