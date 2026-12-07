// Jeff's WhatsApp service (moved from legacy-app-v2/services/wa-baileys on 2026-12-07, code unchanged; launchd
// dev.mosesgdev.jeff.whatsapp on mini1, state stays in ~/.local/share/jeff-whatsapp so the pairing is kept).
// Originally the predecessor's WhatsApp sidecar: a linked device (WhatsApp Web multi-device protocol via Baileys, plain WebSocket, no browser)
// that speaks the WAB_URL contract server/wab.ts proxies (127.0.0.1:4320, bearer token).
//
//   node index.ts                         daemon (launchd): never prints a QR; /health says needs_link when not linked
//   node index.ts --pair                  first run: link as a device (QR in the terminal), then exits
//   node index.ts --pair --phone 43660…   same with an 8-character pairing code instead of a QR
//   node index.ts --fake                  no WhatsApp: sample chats, echoes every action (tests, UI work)
//   node index.ts --import-names f.json   seed names from legacy-app' $LOS_HOME/whatsapp/names.json ({ jid: name })
//
// Env: WA_DATA, WA_HOST, WA_PORT, WA_HISTORY_DAYS, WA_LOG (see src/config.ts). Design notes: README.md.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { parseArgs } from "node:util";
import { ensureDirs, ensureToken, loadConfig, log } from "./src/config.ts";
import { Store } from "./src/db.ts";
import { Hub } from "./src/events.ts";
import { FakeBackend } from "./src/fake.ts";
import { createHttpServer } from "./src/http.ts";
import { NameBook } from "./src/names.ts";
import { Service } from "./src/service.ts";
import type { Backend } from "./src/types.ts";

const { values: args } = parseArgs({
  options: {
    pair: { type: "boolean", default: false },
    fake: { type: "boolean", default: false },
    phone: { type: "string" },
    "import-names": { type: "string" },
    help: { type: "boolean", short: "h", default: false },
  },
  strict: true,
});

if (args.help) {
  console.log("usage: node index.ts [--pair [--phone <number>]] [--fake] [--import-names <names.json>]");
  process.exit(0);
}

const cfg = loadConfig();
ensureDirs(cfg);
const token = ensureToken(cfg);
const store = new Store(cfg.dbFile);
const names = new NameBook(store);
const hub = new Hub();

if (args["import-names"]) {
  const file = args["import-names"];
  const src = JSON.parse(readFileSync(file, "utf8")) as Record<string, unknown>;
  let n = 0;
  for (const [jid, name] of Object.entries(src)) {
    if (typeof name !== "string" || !/@(s\.whatsapp\.net|lid|g\.us)$/.test(jid)) continue;
    if (jid.endsWith("@g.us")) names.setSubject(jid, name);
    else names.setSaved(jid, name);
    n++;
  }
  log(`imported ${n} names from ${file}`);
  store.close();
  process.exit(0);
}

if (args.fake && existsSync(join(cfg.authDir, "creds.json"))) {
  log(`refusing --fake: ${cfg.data} holds a real WhatsApp session. Point WA_DATA at an empty directory for fake mode.`);
  process.exit(1);
}

let service: Service | undefined;
// A LID <-> phone pairing becoming known moves the LID's chat onto the phone-number chat.
names.onPair = (lid, pn) => {
  store.migrateSender(lid, pn);
  if (store.migrateChat(lid, pn)) service?.emitChat(pn);
};

if (args.pair) {
  const { runPair } = await import("./src/baileys.ts");
  const ok = await runPair({ cfg, store, names, phone: args.phone });
  store.close();
  process.exit(ok ? 0 : 1);
}

let backend: Backend;
if (args.fake) {
  backend = new FakeBackend(store, names, hub);
} else {
  const { BaileysBackend } = await import("./src/baileys.ts");
  backend = new BaileysBackend({ cfg, store, names, hub });
}
service = new Service({ cfg, store, names, hub, backend });
service.start();

const server = createHttpServer({ token, service });
await new Promise<void>((resolve, reject) => {
  server.once("error", reject);
  server.listen(cfg.port, cfg.host, () => resolve());
});
const addr = server.address();
const port = typeof addr === "object" && addr ? addr.port : cfg.port;
log(`listening on http://${cfg.host}:${port} (${args.fake ? "fake mode, no WhatsApp connection" : "live"}), state in ${cfg.data}`);

await backend.start();

let closing = false;
async function shutdown(signal: string) {
  if (closing) return;
  closing = true;
  log(`${signal}: shutting down`);
  const force = setTimeout(() => process.exit(0), 5000);
  force.unref();
  service?.stop();
  hub.close();
  server.close();
  server.closeAllConnections();
  await backend.stop().catch(() => {});
  store.close();
  process.exit(0);
}
process.on("SIGINT", () => void shutdown("SIGINT"));
process.on("SIGTERM", () => void shutdown("SIGTERM"));
process.on("unhandledRejection", (e) => log(`unhandled rejection: ${(e as Error)?.stack ?? e}`));
