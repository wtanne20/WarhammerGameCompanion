import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { VitePWA } from "vite-plugin-pwa";

export default defineConfig({
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "autoUpdate",
      injectRegister: false, // registered manually in main.jsx (see src/lib/swUpdate.js)
      includeAssets: ["favicon-32.png", "apple-touch-icon.png"],
      // Data/icon libraries are large (public/icons is ~19MB of SVGs) — cache
      // the app shell for offline use, but don't try to precache all of that
      // into the service worker; it's fetched (and browser-cached) on demand
      // instead via a runtime caching rule below.
      workbox: {
        // A new service worker takes over as soon as it's installed, instead
        // of waiting for every open tab to close. vite-plugin-pwa only turns
        // these on by itself when it injects the registration, and we
        // register manually (injectRegister: false), so without these lines
        // a refresh kept serving the old precached build. When the page
        // actually reloads onto the new version is decided in swUpdate.js.
        skipWaiting: true,
        clientsClaim: true,
        cleanupOutdatedCaches: true,
        globPatterns: ["**/*.{js,css,html,svg,png,ico}"],
        globIgnores: ["icons/**"],
        runtimeCaching: [
          {
            urlPattern: ({ url }) => url.pathname.includes("/data/") || url.pathname.includes("/icons/"),
            handler: "StaleWhileRevalidate",
            options: { cacheName: "army-tracker-data" },
          },
        ],
      },
      manifest: {
        name: "Army Tracker",
        short_name: "Army Tracker",
        description: "Warhammer 40k army list builder and tabletop companion",
        theme_color: "#14161A",
        background_color: "#14161A",
        display: "standalone",
        start_url: ".",
        scope: ".",
        icons: [
          { src: "pwa/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "pwa/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "pwa/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
        ],
      },
    }),
  ],
});
