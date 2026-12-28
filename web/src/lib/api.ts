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

/** PATCH, PUT or DELETE with a JSON body. */
export async function send<T = any>(method: "PATCH" | "PUT" | "DELETE", path: string, body?: unknown): Promise<T> {
  const r = await fetch(path, { method, headers: body === undefined ? undefined : { "Content-Type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
  const d = await r.json().catch(() => ({}));
  if (!r.ok) throw new Error(d.error ?? `HTTP ${r.status}`);
  return d as T;
}

export type AreaInfo = { id: string; label: string; /** The label in the config file (the name before any rename in the app). */ configLabel?: string; /** Logo URL: uploaded in the app, or from the config; null = the colour block. */ logo?: string | null; /** true = uploaded in the app (can be removed there). */ customLogo?: boolean; /** The logo is an app icon (opaque, square): shown edge to edge. */ logoFull?: boolean; /** A side project: Heute protects its focus time first every day. */ focus?: boolean; color?: string | null; buzz: { community: string; channel: string } | null; /** The repository T3 sessions of this Bereich work in (its folder name), null = none. */ repo?: string | null };
export type JeffConfig = { user: { name: string }; agent: { name: string; avatar?: string }; areas: AreaInfo[] };

export type ShellApi = {
  kind: "electron";
  /** A native notification with sound; `target` comes back through onNotifyOpen when Alex clicks it. */
  notify(title: string, body: string, opts?: { subtitle?: string; target?: { session?: string; item?: string }; id?: string; sound?: boolean; act?: { session: string; reply?: "answer" | "send"; approve?: boolean } }): Promise<void>;
  /** A click on a notification (the window is already in front). Missing in older app builds. */
  onNotifyOpen?(fn: (target: { session?: string; item?: string }) => void): () => void;
  /** The server's notices still open (GET /api/notify/open, live `notify.open`): the shell closes every other one. */
  syncNotify?(open: string[]): Promise<void>;
  /** The Dock badge (0 = none). Missing in older app builds. */
  setBadge?(n: number): Promise<void>;
  setTheme(mode: "light" | "dark" | "system"): Promise<void>;
  /** The navigation form: the shell moves the traffic lights into the navbar ("top") or the corner. Missing in older builds. */
  setNav?(mode: "left" | "top"): Promise<void>;
  /** Fokusmodus (index.tsx): the shell hides the traffic lights while it is on. Missing in older builds. */
  setFocusMode?(on: boolean): Promise<void>;
  /** A JPEG data URL (under 100 KB) of that part of the page, CSS px of the window. Missing in older app builds. */
  capture?(r: { x: number; y: number; width: number; height: number }): Promise<string | null>;
  /** macOS refuses Jeff the screen recording (sharing in GPT Live), and where to allow it. Missing in older app builds. */
  screenBlocked?(): Promise<boolean>;
  screenSettings?(): Promise<void>;
  /** The phone with Jeff (lib/phone.ts): how the call stands, for the floating panel and the launcher (null = no call).
   *  Their buttons come back as "jeff-call" events. Missing in older app builds. */
  call?(s: { on: boolean; error: boolean; label: string; viz: string; muted: boolean; share: string } | null): Promise<void>;
  onKey(fn: (k: string) => void): () => void;
  /** A jeff:// link (the Mac launcher, mac/) asks the main window to show a view (index.tsx View). Missing in older app builds. */
  onOpen?(fn: (view: string) => void): () => void;
  /** The native Mac launcher (app/launcher.cjs, lib/launcher.ts). Missing in older app builds. */
  launcher?: {
    /** The running launcher and its shortcut ("" = taken by another app); null = none answers. */
    status(): Promise<{ shortcut: string } | null>;
    /** Opens its panel (an open one stays open); true = it did. */
    open(): Promise<boolean>;
  };
  /** Clipboard history, kept on this Mac only (app/clipboard.cjs). Missing in older app builds. */
  clipboard?: {
    list(): Promise<ClipEntry[]>;
    get(id: string): Promise<{ kind: "text"; text: string } | { kind: "files"; files: ClipFile[] } | null>;
    remove(id: string): Promise<void>;
    clear(): Promise<void>;
    /** Files copied in Finder, with their bytes. */
    pasteFiles(): Promise<ClipFile[]>;
    /** Cmd+V while Finder files are on the clipboard. */
    onPasteFiles(fn: () => void): () => void;
  };
  /** Dictation through Hex on this Mac (app/hex.cjs). Missing in older app builds. */
  hex?: {
    available(): Promise<boolean>;
    /** Resolves with the text when the recording ends ("" = nothing heard). */
    start(): Promise<string>;
    stop(): Promise<boolean>;
    cancel(): Promise<boolean>;
  };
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
    /** Annotate mode in a tab (app/annotate.cjs); older shells lack it. */
    annotate?(id: number, on: boolean): Promise<boolean>;
    onAnnotate?(fn: (e: { tab: number; on: boolean; pick?: RawPick }) => void): () => void;
    /** Device size of a tab (lib/viewport.ts; null = normal). Older shells lack it. */
    device?(id: number, d: { name: string; scale: number } | null): Promise<boolean>;
    /** The native device menu at that point of the app page; the choice or null. */
    deviceMenu?(current: string, at: { x: number; y: number }): Promise<string | null>;
    /** Whether 1Password's extension runs in the browser (app/onepassword.cjs). Older shells lack it. */
    onePasswordReady?(): Promise<boolean>;
    /** Opens 1Password's popup under that rect of the app page (CSS px). */
    onePassword?(at: { x: number; y: number; width: number; height: number }): Promise<boolean>;
    /** A picture of the tab as it shows now (JPEG data URL, null = none). Older shells lack it. */
    snapshot?(id: number): Promise<string | null>;
    onState(fn: (s: { active: number | null; tabs: BrowserTab[] }) => void): () => void;
    onNotice(fn: (n: { text: string }) => void): () => void;
  };
};
export type ClipEntry = { id: string; kind: "text" | "image" | "files"; at: number; text?: string; paths?: string[]; w?: number; h?: number; thumb?: string | null };
export type ClipFile = { name: string; type: string; data: Uint8Array };
export const clipToFile = (f: ClipFile) => new File([f.data as BlobPart], f.name, { type: f.type });
/** A pick from annotate mode as the shell sends it (checked there, still page data). */
export type RawPick = import("./pick.ts").RawPick;
export type BrowserTab = { id: number; url: string; title: string; favicon?: string | null; loading?: boolean; canBack?: boolean; canForward?: boolean };

/** The Electron shell, when Jeff runs in its own window (null in a plain browser tab). */
export const shell = (): ShellApi | null => (window as unknown as { jeffShell?: ShellApi }).jeffShell ?? null;
