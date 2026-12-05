// Talking to the Jeff server: JSON in, JSON out, errors as Error with the server's message.

export async function get<T = any>(path: string): Promise<T> {
  const r = await fetch(path);
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
  return d as T;
}

export async function post<T = any>(path: string, body: unknown = {}): Promise<T> {
  const r = await fetch(path, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
  return d as T;
}

export type AreaInfo = { id: string; label: string; logo?: string; color?: string; buzz: { community: string; channel: string } | null; /** The repository T3 sessions of this Bereich work in (its folder name), null = none. */ repo?: string | null };
export type JeffConfig = { user: { name: string }; agent: { name: string; avatar?: string }; areas: AreaInfo[] };

export type ShellApi = {
  kind: "electron";
  notify(title: string, body: string): Promise<void>;
  setTheme(mode: "light" | "dark" | "system"): Promise<void>;
  onKey(fn: (k: string) => void): () => void;
  browser: {
    list(): Promise<{ active: number | null; tabs: BrowserTab[] }>;
    open(url: string, opts?: { background?: boolean }): Promise<number>;
    activate(id: number): Promise<void>;
    close(id: number): Promise<void>;
    navigate(id: number, url: string): Promise<void>;
    back(id: number): Promise<void>;
    forward(id: number): Promise<void>;
    reload(id: number): Promise<void>;
    setBounds(b: { x: number; y: number; width: number; height: number } | null): Promise<void>;
    agent(action: string, args: unknown): Promise<unknown>;
    onState(fn: (s: { active: number | null; tabs: BrowserTab[] }) => void): () => void;
    onNotice(fn: (n: { text: string }) => void): () => void;
  };
};
export type BrowserTab = { id: number; url: string; title: string; favicon?: string | null; loading?: boolean; canBack?: boolean; canForward?: boolean };

/** The Electron shell, when Jeff runs in its own window (null in a plain browser tab). */
export const shell = (): ShellApi | null => (window as unknown as { jeffShell?: ShellApi }).jeffShell ?? null;
