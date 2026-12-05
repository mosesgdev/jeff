// The web app. In development Vite serves it on :5173 and passes /api (HTTP, SSE and the Hermes
// WebSocket) to the Jeff server on :4410; the server's guard accepts that origin.
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";

const server = `http://127.0.0.1:${process.env.JEFF_PORT ?? 4410}`;

export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  build: { outDir: "dist", emptyOutDir: true },
  server: { host: "127.0.0.1", port: 5173, strictPort: true, proxy: { "/api": { target: server, ws: true, changeOrigin: false } } },
});
