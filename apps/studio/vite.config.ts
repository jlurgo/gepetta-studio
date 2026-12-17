import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import { defineConfig } from "vite";

// The app's version is the desktop app's (the one releases are numbered by).
const { version } = JSON.parse(readFileSync(new URL("../desktop/package.json", import.meta.url), "utf8")) as { version: string };

export default defineConfig({
  plugins: [react()],
  define: { __APP_VERSION__: JSON.stringify(version) },
  // Relative paths so the built app also loads from file:// inside Electron.
  base: "./",
  server: {
    host: "127.0.0.1",
    port: 5173,
    strictPort: true,
    // File-change events (FSEvents) proved unreliable on some Macs: poll so edits always show up.
    watch: { usePolling: true, interval: 300 },
  },
});
