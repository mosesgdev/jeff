// What Alex did with Eingang items (done, later, thumbs, chosen option, edits), kept on the server so a
// reload, a cleared cache or another device shows the same Eingang. One JSON file, written atomically.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { DATA } from "../core/config.ts";
import { route } from "../core/http.ts";
import { publish } from "../core/live.ts";

const FILE = join(DATA, "eingang.json");
type Items = Record<string, unknown>;
let items: Items = existsSync(FILE) ? JSON.parse(readFileSync(FILE, "utf8")) : {};

function write() {
  writeFileSync(FILE + ".tmp", JSON.stringify(items), { mode: 0o600 });
  renameSync(FILE + ".tmp", FILE);
}

export function eingangRoutes() {
  route("GET", "/api/eingang/state", () => ({ items }));
  /** Upserts the given items; null removes one. */
  route("POST", "/api/eingang/state", async (req) => {
    const b = await req.body();
    const patch = (b?.items ?? {}) as Record<string, unknown>;
    for (const [k, v] of Object.entries(patch)) {
      if (v === null) delete items[k];
      else items[k] = v;
    }
    write();
    // Every other open window (and device) takes the change over at once.
    publish({ t: "eingang.changed", items: patch, from: typeof b?.from === "string" ? b.from : null });
    return { ok: true };
  });
}

/** What Alex did with one item (done, later …), for the server's own passes (reply drafts skip done cards). */
export const eingangItem = (id: string) => items[id] as { done?: unknown; later?: number } | undefined;
