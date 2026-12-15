import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
export default defineConfig({
  root: import.meta.dirname,
  plugins: [react()],
  cacheDir: import.meta.dirname + "/../node_modules/.vite-measure",
  server: { host: "127.0.0.1", port: 5197, strictPort: true, proxy: { "/api": { target: "http://127.0.0.1:4410", ws: true, changeOrigin: false, headers: { origin: "http://127.0.0.1:4410" } } } },
});
