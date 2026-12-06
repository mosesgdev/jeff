// One terminal: a login shell on a pseudo-terminal (shell.py) wired to a WebSocket. Used by the Jeff server
// for shells on its own machine (mini1) and by scripts/t3-agent.ts for shells on the MacBook.
//
// Wire format (both directions over one WebSocket):
//   page -> shell: binary frame = keystrokes; text frame = JSON control: { t: "resize", cols, rows }
//   shell -> page: binary frame = terminal output; text frame = JSON control: { t: "info", machine, cwd, how } | { t: "exit" }
//
// The shell gets a clean environment (home, user, shell, language): never the server's own variables,
// which carry keys (Buzz, Hermes) the server loaded for itself.
import { spawn } from "node:child_process";
import { existsSync, statSync } from "node:fs";
import { homedir, userInfo } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { WebSocket } from "ws";

const PTY_PY = join(dirname(fileURLToPath(import.meta.url)), "shell.py");
const PATH = `${join(homedir(), ".local/bin")}:/opt/homebrew/bin:/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin`;

export type TermInfo = { machine: string; cwd: string; how: string };

/** The folder, if it is one; otherwise the home folder. */
export const usableDir = (d: string | null | undefined) => {
  try {
    if (d && statSync(d).isDirectory()) return d;
  } catch {
    /* gone */
  }
  return null;
};

/** `~/…` for a path in the home folder, as the pane's header shows it. */
export const tilde = (p: string) => (p === homedir() ? "~" : p.startsWith(homedir() + "/") ? "~" + p.slice(homedir().length) : p);

function shellEnv(): NodeJS.ProcessEnv {
  const u = userInfo();
  const shell = process.env.SHELL || u.shell || "/bin/zsh";
  return { HOME: homedir(), USER: u.username, LOGNAME: u.username, SHELL: shell, PATH, LANG: process.env.LANG || "de_DE.UTF-8", TERM: "xterm-256color", TERM_PROGRAM: "Jeff" };
}

const MAX_SHELLS = 12;
let open = 0;

/** Runs a shell in `cwd` for this socket until either side ends. */
export function serveTerminal(ws: WebSocket, info: TermInfo) {
  if (open >= MAX_SHELLS) return ws.close(1013, "zu viele Terminals offen");
  const cwd = usableDir(info.cwd) ?? homedir();
  const python = ["/usr/bin/python3", "/opt/homebrew/bin/python3"].find(existsSync) ?? "python3";
  const p = spawn(python, ["-I", PTY_PY, cwd], { cwd, env: shellEnv(), stdio: ["pipe", "pipe", "pipe", "pipe"] });
  open++;
  const ctl = p.stdio[3] as NodeJS.WritableStream;
  const send = (d: Buffer | string, binary: boolean) => ws.readyState === WebSocket.OPEN && ws.send(d, { binary });
  send(JSON.stringify({ t: "info", machine: info.machine, cwd: tilde(cwd), how: info.how }), false);
  p.stdout!.on("data", (d: Buffer) => send(d, true));
  p.stderr!.on("data", (d: Buffer) => console.warn("[term]", d.toString().trim().slice(0, 300)));
  ws.on("message", (d, binary) => {
    if (binary) return void p.stdin!.write(d as Buffer);
    try {
      const m = JSON.parse(d.toString());
      if (m.t === "resize") {
        const cols = Math.max(10, Math.min(500, Number(m.cols) | 0));
        const rows = Math.max(2, Math.min(300, Number(m.rows) | 0));
        ctl.write(`${rows} ${cols}\n`);
      } else if (m.t === "in" && typeof m.d === "string") p.stdin!.write(m.d);
    } catch {
      /* not ours */
    }
  });
  let ended = false;
  p.on("exit", () => {
    ended = true;
    open--;
    send(JSON.stringify({ t: "exit" }), false);
    ws.close(1000, "exit");
  });
  p.on("error", (e) => (send(`\r\n[Jeff] Terminal startet nicht: ${e.message}\r\n`, true), ws.close(1011)));
  ws.on("close", () => {
    if (ended) return;
    p.stdin!.end();
    setTimeout(() => !ended && p.kill("SIGKILL"), 3000).unref();
  });
}

/** Passes a page socket through to a terminal socket on another machine (frames unchanged). */
export function pipeTerminal(page: WebSocket, url: string, headers: Record<string, string>, machine: string) {
  const far = new WebSocket(url, { headers, perMessageDeflate: false });
  const early: [Buffer, boolean][] = [];
  const hold = (d: Buffer, b: boolean) => early.push([d, b]);
  page.on("message", hold);
  far.on("open", () => {
    page.off("message", hold);
    early.splice(0).forEach(([d, b]) => far.send(d, { binary: b }));
    page.on("message", (d, b) => far.readyState === WebSocket.OPEN && far.send(d as Buffer, { binary: b }));
  });
  far.on("message", (d, b) => page.readyState === WebSocket.OPEN && page.send(d as Buffer, { binary: b }));
  const fail = (why: string) => {
    if (page.readyState === WebSocket.OPEN) {
      page.send(JSON.stringify({ t: "info", machine, cwd: "", how: "" }));
      page.send(Buffer.from(`\r\n[Jeff] ${machine} ist nicht erreichbar (${why}).\r\n`), { binary: true });
      page.close(1011, "unreachable");
    }
  };
  far.on("error", (e) => fail(e.message));
  far.on("unexpected-response", (_req, res) => fail(`HTTP ${res.statusCode}`));
  far.on("close", (code) => page.readyState === WebSocket.OPEN && page.close(code === 1005 || code === 1006 ? 1000 : code));
  page.on("close", () => far.readyState <= WebSocket.OPEN && far.close());
}
