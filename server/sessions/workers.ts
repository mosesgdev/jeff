// A Hermes session's background workers: the tracked background processes Hermes started for it (the
// terminal tool with background=true; Hermes keeps them in processes.json with the session as parent).
// They show in the session's side panel, and the session counts as running while any of them runs.
import { readFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export type Worker = { id: string; command: string; startedAt: number; pid: number };

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return (e as NodeJS.ErrnoException).code === "EPERM";
  }
};

/** Every running tracked process, by the stored session it belongs to. */
export function workersByParent(homes = [join(homedir(), ".hermes")], read = (f: string) => readFileSync(f, "utf8"), isAlive = alive): Map<string, Worker[]> {
  const out = new Map<string, Worker[]>();
  for (const h of homes) {
    let rows: any[] = [];
    try {
      const d = JSON.parse(read(join(h, "processes.json")));
      rows = Array.isArray(d) ? d : Object.values(d ?? {});
    } catch {
      continue;
    }
    for (const r of rows) {
      const parent = String(r.parent_session_id || r.owner_task_id || "");
      const pid = Number(r.pid);
      if (!parent || !pid || r.exited === true || !isAlive(pid)) continue;
      const w: Worker = { id: String(r.session_id), command: String(r.command ?? ""), startedAt: Math.round(Number(r.started_at ?? 0) * 1000), pid };
      out.set(parent, [...(out.get(parent) ?? []), w]);
    }
  }
  return out;
}

/** A short name for a worker: the script it runs and its argument (`run_batch.sh 010`), else the command. */
export function workerLabel(command: string) {
  // A script fanned out with xargs: its name and how many run at once.
  const fan = /xargs\b[^|;&]*?-P\s*(\d+)[^|;&]*?(\S*?([\w.-]+\.(?:sh|py|ts|js|mjs)))\b/.exec(command);
  if (fan) return `${fan[3]} · ${fan[1]} parallel`;
  const first = command.split(/\n|;|&&|\|\|/).map((x) => x.trim().replace(/^time\s+/, "")).find((x) => x && !/^(cd|export|source|set|mkdir)\b/.test(x)) ?? command;
  const t = first.replace(/\s+/g, " ").trim();
  return t.length > 60 ? t.slice(0, 59) + "…" : t;
}

/** Progress a worker reports in its output: the last "12/91" or "12 von 91". */
export function progressIn(output: string): { done: number; total: number } | null {
  const all = [...output.matchAll(/(\d{1,5})\s*(?:\/|von|of)\s*(\d{1,5})\b/g)].map((m) => ({ done: +m[1], total: +m[2] })).filter((p) => p.total > 0 && p.done <= p.total);
  return all.length ? all[all.length - 1] : null;
}
