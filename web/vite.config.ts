// The web app. In development Vite serves it on :5173 and passes /api (HTTP, SSE and the Hermes
// WebSocket) to the Jeff server on :4410; the server's guard accepts that origin.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const server = `http://127.0.0.1:${process.env.JEFF_PORT ?? 4410}`;

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  // Old hashed files stay: a window still on the previous build can load them while it reloads.
  build: { outDir: "dist", emptyOutDir: false },
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": { target: server, ws: true, changeOrigin: false } } },
});
