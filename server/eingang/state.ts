// What Alex did with Eingang items (done, later, thumbs, chosen option, edits), kept on the server so a
// reload, a cleared cache or another device shows the same Eingang. One JSON file, written atomically.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../core/config.ts";
import { route } from "../core/http.ts";
import { publish } from "../core/live.ts";
import { applyStatePatch, type Mark } from "../../web/src/lib/eingangDone.ts";

const FILE = join(DATA, "eingang.json");
type Items = Record<string, Mark>;
let items: Items = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};

function write() {
  writeFileSync(FILE + ".tmp", JSON.stringify(items), { mode: 0o600 });
  renameSync(FILE + ".tmp", FILE);
}

export function eingangRoutes() {
  route("GET", "/api/eingang/state", () => ({ items }));
  /** Upserts the given items; null removes one, except an old done mark, which keeps its tombstone
   *  (lib/eingangDone.ts: an old window's cleanup must not bring done items back on every device). */
  route("POST", "/api/eingang/state", async (req) => {
    const b = await req.body();
    const patch = applyStatePatch(items, (b?.items ?? {}) as Record<string, Mark | null>, Date.now());
    write();
    // Every other open window (and device) takes the change over at once.
    publish({ t: "eingang.changed", items: patch, from: typeof b?.from === "string" ? b.from : null });
    return { ok: true };
  });
}

/** What Alex did with one item (done, later …), for the server's own passes (reply drafts skip done cards). */
export const eingangItem = (id: string) => items[id] as { done?: unknown; later?: number } | undefined;
