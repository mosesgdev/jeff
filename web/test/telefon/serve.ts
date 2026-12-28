// Serves the phone's test page for app/test/call.e2e.cjs (its first line is the address): node web/test/telefon/serve.ts
import { createServer } from "vite";
import react from "@vitejs/plugin-react";

const vite = await createServer({ configFile: false, root: import.meta.dirname, publicDir: import.meta.dirname + "/../../public", cacheDir: import.meta.dirname + "/../../../node_modules/.vite-telefon-e2e", plugins: [react()], logLevel: "error", server: { host: "127.0.0.1", port: 0 }, optimizeDeps: { include: ["react", "react-dom/client", "react/jsx-dev-runtime"] } });
await vite.listen();
console.log(`http://127.0.0.1:${(vite.httpServer!.address() as { port: number }).port}`);
process.stdin.resume().on("end", () => process.exit(0));
