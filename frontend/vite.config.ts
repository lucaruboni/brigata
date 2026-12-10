/// <reference types="vitest/config" />
import { defineConfig, loadEnv } from "vite";
import react from "@vitejs/plugin-react";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig(({ mode }) => {
  const env = loadEnv(mode, process.cwd(), "");
  const backend = env.VITE_BACKEND_URL || "http://localhost:8000";
  const proxy = Object.fromEntries(
    ["/api", "/healthz", "/admin", "/static"].map((p) => [
      p,
      { target: backend, changeOrigin: false, xfwd: true },
    ]),
  );
  return {
    plugins: [
      react(),
      VitePWA({
        registerType: "autoUpdate",
        injectRegister: "auto",
        includeAssets: ["offline.html", "apple-touch-icon.png", "favicon.svg"],
        manifest: {
          name: "Brigata",
          short_name: "Brigata",
          description: "Menu, fabbisogni e ordini per la cucina dell'albergo.",
          lang: "it",
          dir: "ltr",
          start_url: "/",
          scope: "/",
          display: "standalone",
          orientation: "any",
          background_color: "#f2f2ee",
          theme_color: "#f2f2ee",
          icons: [
            { src: "/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
            { src: "/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
            {
              src: "/icon-maskable-192.png",
              sizes: "192x192",
              type: "image/png",
              purpose: "maskable",
            },
            {
              src: "/icon-maskable-512.png",
              sizes: "512x512",
              type: "image/png",
              purpose: "maskable",
            },
          ],
        },
        workbox: {
          // Precache solo dell'app shell (js/css/html/icone). Nessuna risposta /api/ in cache.
          globPatterns: ["**/*.{js,css,html,svg,png,webmanifest,woff2}"],
          navigateFallback: "/index.html",
          navigateFallbackDenylist: [
            /^\/api(\/|$)/,
            /^\/admin(\/|$)/,
            /^\/static\/admin(\/|$)/,
            /^\/healthz/,
            /^\/offline\.html$/,
          ],
          cleanupOutdatedCaches: true,
          clientsClaim: true,
          skipWaiting: true,
          runtimeCaching: [
            {
              urlPattern: ({ url }) => /^\/(api|admin|healthz)(\/|$)/.test(url.pathname),
              handler: "NetworkOnly",
            },
          ],
        },
      }),
    ],
    server: { port: 5173, proxy },
    preview: { proxy },
    build: { sourcemap: false, target: "es2022" },
    test: {
      environment: "jsdom",
      globals: true,
      setupFiles: ["./src/test/setup.ts"],
      css: false,
    },
  };
});
