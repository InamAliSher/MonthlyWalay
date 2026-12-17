import { execSync } from "node:child_process";
import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { VitePWA } from "vite-plugin-pwa";

function commitHash(): string {
  try {
    return execSync("git rev-parse --short HEAD", { encoding: "utf8" }).trim();
  } catch {
    return "dev";
  }
}

export default defineConfig({
  base: "./",
  define: { __COMMIT__: JSON.stringify(commitHash()) },
  plugins: [
    react(),
    tailwindcss(),
    VitePWA({
      registerType: "prompt",
      manifest: {
        name: "Monthly Walay",
        id: "./",
        categories: ["finance", "productivity"],
        short_name: "Monthly Walay",
        description: "Mahinay ka hisaab, sirf tabdeeli likhein.",
        lang: "ur-PK",
        dir: "ltr",
        start_url: "./",
        scope: "./",
        display: "standalone",
        background_color: "#F6F3EA",
        theme_color: "#1E4634",
        icons: [
          { src: "icons/icon-192.png", sizes: "192x192", type: "image/png" },
          { src: "icons/icon-512.png", sizes: "512x512", type: "image/png" },
          { src: "icons/maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" }
        ]
      },
      workbox: {
        navigateFallback: "index.html",
        globPatterns: ["**/*.{js,css,html,woff2,png,svg}"],
        globIgnores: ["**/*vietnamese*", "**/*latin-ext*"],
        maximumFileSizeToCacheInBytes: 900000
      }
    })
  ]
});
