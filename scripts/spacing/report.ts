// The spacing check by hand: node scripts/spacing/report.ts [commit]   (default: as in pnpm test)
// Prints violations per file, before and now, and every new one. Exit 1 when there is a new one.
import { compare, say } from "./compare.ts";
import { scan, type Item } from "./scan.ts";
import { at, here, liveCommit } from "./states.ts";

const base = process.argv[2] ? { sha: process.argv[2], from: "angegeben" } : liveCommit();
const old = scan(at(base.sha));
const now = scan(here());
const r = compare(old, now);
const kinds = (xs: Item[]) => (["skala", "roh", "außen"] as const).map((k) => `${k} ${xs.filter((i) => i.kind === k).length}`).join(", ");
console.log(`Vergleich mit ${base.sha.slice(0, 7)} (${base.from})`);
for (const [f, c] of [...r.files].sort((a, b) => b[1].now - a[1].now)) console.log(`${String(c.before).padStart(5)} → ${String(c.now).padEnd(5)} ${f}`);
console.log(`Summe vorher ${old.items.length} (${kinds(old.items)}), jetzt ${now.items.length} (${kinds(now.items)}); verschoben oder umbenannt: ${r.moved}`);
for (const i of r.fresh) console.log("NEU " + say(i));
process.exitCode = r.fresh.length ? 1 : 0;
