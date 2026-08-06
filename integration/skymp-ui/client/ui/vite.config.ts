import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import { resolve } from "node:path";

/** Bundle IIFE autocontido para injeção no CEF existente (sem type=module). */
export default defineConfig({
  plugins: [react()],
  base: "./",
  resolve: {
    alias: {
      "@shared": resolve(__dirname, "../../shared"),
    },
  },
  define: {
    "process.env.NODE_ENV": JSON.stringify(
      process.env.VITEST ? "development" : "production",
    ),
  },
  build: {
    outDir: resolve(__dirname, "../../dist/ui"),
    emptyOutDir: true,
    cssCodeSplit: false,
    assetsInlineLimit: 4096,
    rollupOptions: {
      input: resolve(__dirname, "src/main.tsx"),
      output: {
        format: "iife",
        name: "CrowsHud",
        entryFileNames: "crows-hud.js",
        assetFileNames: (info) => {
          if (info.name && info.name.endsWith(".css")) return "crows-hud.css";
          return "assets/[name][extname]";
        },
        inlineDynamicImports: true,
      },
    },
  },
  test: {
    environment: "jsdom",
  },
});
