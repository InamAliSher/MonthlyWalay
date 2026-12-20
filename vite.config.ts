import { execSync } from "node:child_process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig, type Plugin } from "vite";
import { VitePWA } from "vite-plugin-pwa";

function commitHash(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "dev";
  }
}

// Preload the two fonts first paint actually uses, so the swap
// lands before layout settles instead of shifting the safha (CLS).
function fontPreload(): Plugin {
  return {
    name: "mw-font-preload",
    transformIndexHtml: {
      order: "post",
      handler(_html, ctx) {
        const files = Object.keys(ctx.bundle ?? {}).filter(
          (f) => f.includes("public-sans-latin-wght-normal") || f.includes("noto-nastaliq-urdu-arabic-wght-normal")
        );
        return files.map((f) => ({
          tag: "link",
          attrs: { rel: "preload", as: "font", type: "font/woff2", crossorigin: true, href: `/${f}` },
          injectTo: "head" as const
        }));
      }
    }
  };
}

export default defineConfig({
  build: {
    rollupOptions: {
      output: {
        manualChunks: (id: string) => (id.includes("node_modules/react") ? "react-vendor" : undefined)
      }
    }
  },
  base: "/",
  define: { __COMMIT__: JSON.stringify(commitHash()) },
  plugins: [
    fontPreload(),
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      manifest: {
        name: "Monthly Walay",
        id: "/",
        categories: ["finance", "productivity"],
        short_name: "Monthly Walay",
        description: "Mahinay ka hisaab, sirf tabdeeli likhein.",
        lang: "ur-PK",
        dir: "ltr",
        start_url: "/",
        scope: "/",
        display: "standalone",
        background_color: "#F3F5F1",
        theme_color: "#1E4634",
        shortcuts: [
          { name: "Aaj ka hisaab", short_name: "Aaj", url: "/#/aaj" },
          { name: "Mahina", short_name: "Mahina", url: "/#/mahina" },
          { name: "Operator", short_name: "Operator", url: "/#/operator" }
        ],
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      workbox: {
        navigateFallback: "index.html",
        navigateFallbackDenylist: [
          /^\/robots\.txt$/,
          /^\/about(\.html|\/)?$/,
          /^\/404(\.html|\/)?$/,
          /^\/sitemap\.xml$/,
          /^\/assets\//,
          /^\/icons\//,
          /^\/og\.png$/,
          /^\/favicon\.svg$/,
          /^\/manifest\.webmanifest$/,
          /^\/\.well-known\//,
          /^\/downloads\//,
          /^\/api\//,
          /^\/sw\.js$/,
          /^\/workbox-/,
          /^\/404\.html$/
        ],
        globPatterns: ["**/*.{js,css,html,woff2,png,svg}"],
        // Nastaliq latin subsets are not precached: Urdu text uses the
        // arabic subset, Latin glyphs fall back to Public Sans offline.
        // Operator and screenshot (dist-*) chunks ARE precached: both
        // are core flows (route hisaab, card image) and must open
        // offline first time, not only after a lucky online visit.
        globIgnores: ["**/*vietnamese*", "**/*latin-ext*", "**/noto-nastaliq-urdu-latin-*", "og.png", "fonts/**", "icons/**", "about.html", "about.css", "assets/404.html"],
        runtimeCaching: [
          {
            urlPattern: /\/assets\/.*\.js$/,
            handler: "StaleWhileRevalidate",
            options: {
              cacheName: "mw-js",
              expiration: { maxEntries: 32, maxAgeSeconds: 60 * 60 * 24 * 30 },
              cacheableResponse: { statuses: [200] }
            }
          }
        ],
        maximumFileSizeToCacheInBytes: 900000
      }
    })
  ]
});
