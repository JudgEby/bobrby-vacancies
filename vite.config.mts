import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";

const pkg = JSON.parse(readFileSync(new URL("./package.json", import.meta.url), "utf8")) as {
  version: string;
};

/**
 * The static interface build: `web/` mounts the shared React screens with
 * hash routes, so the output loads from any folder (later Capacitor and the
 * desktop shell). In development and preview `/api` is proxied to the local
 * server on port 3000.
 */
export default defineConfig({
  root: "web",
  base: "./",
  plugins: [react()],
  resolve: {
    alias: {
      "@": fileURLToPath(new URL(".", import.meta.url)),
    },
  },
  define: {
    "process.env.NEXT_PUBLIC_APP_VERSION": JSON.stringify(pkg.version),
  },
  build: {
    outDir: "../build/web",
    emptyOutDir: true,
  },
  server: {
    port: 5173,
    proxy: { "/api": "http://localhost:3000" },
  },
  preview: {
    port: 4173,
    proxy: { "/api": "http://localhost:3000" },
  },
});
