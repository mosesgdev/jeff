// Small JSON files in data/ that survive restarts (links, read marks, Eingang state).
// Writes are debounced and atomic (tmp + rename), so a reader never sees half a file.
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dataPath } from "./config.ts";

export class JsonFile<T extends object> {
  readonly path: string;
  value: T;
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(name: string, initial: T) {
    this.path = dataPath(name);
    this.value = existsSync(this.path) ? { ...initial, ...JSON.parse(readFileSync(this.path, "utf8")) } : initial;
  }

  /** Change the value and schedule one write. */
  update(fn: (v: T) => void) {
    fn(this.value);
    this.timer ??= setTimeout(() => this.flush(), 300);
  }

  flush() {
    if (this.timer) clearTimeout(this.timer);
    this.timer = null;
    const tmp = `${this.path}.${process.pid}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.value, null, 1), { mode: 0o600 });
    renameSync(tmp, this.path);
  }
}
