// One turn of Jeff's: while it works, a trace of steps (tools, thoughts, remarks), finished tools in a row folded
// into "N Tools"; once the answer is there, the whole way folds into one row ("4 Tools · 12 s nachgedacht · 1:20")
// above it and only the answer stays big. Rows follow shadcn AI Elements' Tool/Reasoning/Subagent pattern,
// rebuilt in Jeff's tokens (chat.css "trace"), no Tailwind, no Radix.
import { memo, useEffect, useState, type ReactNode } from "react";
import type { ChatMsg, Part, Steer, ThinkPart, ToolPart } from "../../../lib/hermes.ts";
import { Icon, Spinner, type IconName } from "../../ui.tsx";
import { CopyButton, Rich, answerText } from "./Rich.tsx";
import { cleanPreview } from "../../../lib/preview.ts";
import { activityWord } from "../../../lib/working.ts";

const TOOLS: Record<string, [IconName, string]> = {
  terminal: ["term", "Terminal"],
  process_manage: ["term", "Prozess"],
  read_file: ["doc", "Lesen"],
  write_file: ["edit", "Schreiben"],
  patch: ["edit", "Bearbeiten"],
  search_files: ["search", "Dateien suchen"],
  web_search: ["web", "Websuche"],
  web_extract: ["web", "Seite lesen"],
  execute_code: ["term", "Code ausführen"],
  vision_analyze: ["search", "Bild ansehen"],
  skill_view: ["doc", "Skill"],
  skills_list: ["doc", "Skills"],
  skill_manage: ["doc", "Skill ändern"],
  delegate_task: ["branch", "Subagent"],
  Subagent: ["branch", "Subagent"],
  Task: ["branch", "Subagent"],
  Agent: ["branch", "Subagent"],
  Bash: ["term", "Terminal"],
  shell: ["term", "Terminal"],
  Read: ["doc", "Lesen"],
  Write: ["edit", "Schreiben"],
  Edit: ["edit", "Bearbeiten"],
  MultiEdit: ["edit", "Bearbeiten"],
  apply_patch: ["edit", "Bearbeiten"],
  Grep: ["search", "Im Code suchen"],
  Glob: ["search", "Dateien finden"],
  WebFetch: ["web", "Seite lesen"],
  WebSearch: ["web", "Websuche"],
  TodoWrite: ["ticket", "Aufgaben"],
  session_search: ["search", "Sessions durchsuchen"],
  memory: ["pin", "Gedächtnis"],
  clarify: ["talk", "Frage"],
  todo: ["ticket", "Aufgaben"],
};

export function toolInfo(name: string): [IconName, string] {
  if (TOOLS[name]) return TOOLS[name];
  if (name.startsWith("browser")) return ["web", "Browser"];
  if (name.startsWith("mcp__")) return toolInfo(name.split("__").pop() ?? name);
  if (/buzz/i.test(name)) return ["buzz", "Buzz"];
  if (/mail|gmail/i.test(name)) return ["mail", "Mail"];
  return ["gear", name.replace(/_/g, " ")];
}

export function statusLabel(status: string | null) {
  if (!status || status === "denkt nach") return "Denkt nach";
  if (status === "schreibt") return "Schreibt";
  if (/\s/.test(status) || status.length > 30) return status;
  return toolInfo(status)[1];
}

export function useNow(on: boolean, every = 1000) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    if (!on) return;
    const t = setInterval(() => setNow(Date.now()), every);
    return () => clearInterval(t);
  }, [on, every]);
  return now;
}

export function dur(s: number) {
  const n = Math.max(1, Math.round(s));
  return n < 60 ? `${n} s` : `${Math.floor(n / 60)}:${String(n % 60).padStart(2, "0")}`;
}

/* ---------- the trace: tools, reasoning, subagents (shadcn AI Elements' Tool/Reasoning pattern, in our tokens) ----------
   Every step is one row of the same shape: icon · name in words · what it worked on · status · time, closed by
   default; a click opens what went in and what came out (JSON indented, never a raw wall). */

/** A word that is happening now: grey with the working line's light band (static grey with Reduce Motion). */
function Shimmer({ text }: { text: string }) {
  return (
    <span className="rd-shimmer rd-tr8-shim">
      {text}
      <span className="rd-shim-w" aria-hidden="true">
        <span>{text}</span>
      </span>
    </span>
  );
}

type RowProps = { icon: IconName; name: ReactNode; ctx?: string; state?: "run" | "ok" | "bad"; time?: number; open?: boolean; onToggle?: () => void; children?: ReactNode; className?: string };

/** One trace row. Without children it does not open (and shows no chevron). */
function TraceRow({ icon, name, ctx, state, time, open, onToggle, children, className }: RowProps) {
  const can = !!children && !!onToggle;
  const head = (
    <>
      <span className="rd-tr8-i">
        <Icon name={icon} size={13} />
      </span>
      <span className="rd-tr8-n">{name}</span>
      {/* the argument takes all the room up to the meta columns and ends in … only when that is used up */}
      {ctx ? <span className="rd-tr8-c">{ctx}</span> : <span className="rd-sp" />}
      {/* meta columns of fixed width, so ✓/the spinner, the times and the chevrons line up from row to row; "läuft" is the
          spinner's tooltip, so the argument gets that width */}
      <span className="rd-tr8-st">{state === "bad" ? <span className="rd-tr8-bad">Fehler</span> : state === "ok" ? <span className="rd-tr8-ok" aria-label="fertig"><Icon name="check" size={11} /></span> : state === "run" ? <span className="rd-tr8-s" data-tip="läuft" aria-label="läuft"><Spinner size={10} /></span> : null}</span>
      <span className="rd-tr8-d">{time != null && time >= 0.1 ? dur(time) : null}</span>
      <span className="rd-tr8-chev">{can && <Icon name={open ? "down" : "right"} size={12} />}</span>
    </>
  );
  return (
    <div className={"rd-tr8" + (state === "run" ? " run" : state === "bad" ? " bad" : "") + (open ? " open" : "") + (className ? " " + className : "")}>
      {can ? (
        <button type="button" className="rd-tr8-h" onClick={onToggle} aria-expanded={!!open}>
          {head}
        </button>
      ) : (
        <div className="rd-tr8-h">{head}</div>
      )}
      {can && open && <div className="rd-tr8-b">{children}</div>}
    </div>
  );
}

function Detail({ label, text }: { label: string; text: string }) {
  return (
    <div className="rd-tr8-dt">
      <span className="rd-tr8-dl">{label}</span>
      <pre className="rd-tr8-pre">{text}</pre>
    </div>
  );
}

function Step({ s, live }: { s: ToolPart; live: boolean }) {
  const [open, setOpen] = useState(false);
  const [icon, label] = toolInfo(s.name);
  const running = live && !s.done;
  const now = useNow(running);
  const d = s.dur ?? (running && s.start ? (now - s.start) / 1000 : undefined);
  const long = !s.args && !s.out && (s.ctx?.length ?? 0) > 70;
  const body = s.args || s.out || long ? (
    <>
      {s.args ? <Detail label="Eingabe" text={s.args} /> : long ? <Detail label="Eingabe" text={s.ctx!} /> : null}
      {s.out && <Detail label="Ergebnis" text={s.out} />}
    </>
  ) : null;
  return (
    <TraceRow icon={icon} name={label} ctx={s.ctx} state={running ? "run" : s.failed ? "bad" : s.done ? "ok" : undefined} time={d} open={open} onToggle={() => setOpen(!open)}>
      {body}
    </TraceRow>
  );
}

/** Seconds a thought took, when Jeff saw it stream (stored history has no times). */
const thoughtSecs = (x: ThinkPart) => (x.start && x.end ? (x.end - x.start) / 1000 : undefined);

function Thought({ x, running }: { x: ThinkPart; running: boolean }) {
  const [open, setOpen] = useState(false);
  const now = useNow(running);
  const secs = running && x.start ? (now - x.start) / 1000 : thoughtSecs(x);
  const name = running ? <Shimmer text="Denkt nach…" /> : secs != null && secs >= 1 ? `${Math.round(secs)} s nachgedacht` : "Nachgedacht";
  return (
    <TraceRow icon="brain" name={name} className="think" open={open} onToggle={() => setOpen(!open)}>
      <div className="rd-tr8-t">{x.text.trim()}</div>
    </TraceRow>
  );
}

/** A remark between steps ("Ich schaue erst in den Thread …"): one line, all of it on click. */
function Remark({ text }: { text: string }) {
  const [open, setOpen] = useState(false);
  const flat = cleanPreview(text);
  return (
    <button type="button" className={"rd-tr8-say" + (open ? " open" : "")} onClick={() => setOpen(!open)} aria-expanded={open}>
      {open ? <Rich text={text} /> : <span className="rd-tr8-c">{flat}</span>}
    </button>
  );
}

const nTools = (n: number) => `${n} ${n === 1 ? "Tool" : "Tools"}`;
const toolTime = (ts: ToolPart[]) => {
  const t = ts.reduce((a, x) => a + (x.dur ?? 0), 0);
  return t > 0 ? t : undefined;
};

/** Several tools in a row, closed as "N Tools"; open, each tool is its own row. */
function ToolGroup({ tools, live }: { tools: ToolPart[]; live: boolean }) {
  const [open, setOpen] = useState(false);
  return (
    <TraceRow icon="checks" name={nTools(tools.length)} state={tools.some((t) => t.failed) ? "bad" : "ok"} time={toolTime(tools)} open={open} onToggle={() => setOpen(!open)} className="grp">
      <div className="rd-trace">
        {tools.map((t) => (
          <Step key={t.id} s={t} live={live} />
        ))}
      </div>
    </TraceRow>
  );
}

type Run = { k: "tools"; tools: ToolPart[] } | { k: "one"; part: Part; i: number };
/** Consecutive tools (finished) fold into one group; a running tool, thoughts and remarks stand alone. */
function runsOf(items: Part[], live: boolean): Run[] {
  const out: Run[] = [];
  items.forEach((x, i) => {
    const last = out.at(-1);
    if (x.t === "tool" && (!live || x.done)) {
      if (last?.k === "tools") last.tools.push(x);
      else out.push({ k: "tools", tools: [x] });
    } else out.push({ k: "one", part: x, i });
  });
  return out;
}

function Steps({ items, live, thinking, group = true }: { items: Part[]; live: boolean; thinking?: boolean; group?: boolean }) {
  const runs: Run[] = group ? runsOf(items, live) : items.map((part, i) => ({ k: "one", part, i }));
  return (
    <div className={"rd-trace" + (live ? " live" : "")}>
      {runs.map((r, n) => {
        if (r.k === "tools") return r.tools.length === 1 ? <Step key={r.tools[0].id} s={r.tools[0]} live={live} /> : <ToolGroup key={"g" + r.tools[0].id} tools={r.tools} live={live} />;
        const x = r.part;
        return x.t === "tool" ? <Step key={x.id} s={x} live={live} /> : x.t === "think" ? <Thought key={"t" + r.i} x={x} running={!!thinking && n === runs.length - 1} /> : <Remark key={"r" + r.i} text={x.text} />;
      })}
    </div>
  );
}

/** One of Jeff's turns. Memoized: a finished turn renders again only when its message changes (status and
 *  since are passed only to the running one). */
export const AgentTurn = memo(function AgentTurn({ m, live, status, since }: { m: ChatMsg; live: boolean; status: string | null; since: number | null }) {
  const [open, setOpen] = useState(false);
  const now = useNow(live);
  const raw: Part[] = m.parts?.length ? m.parts : m.text ? [{ t: "text", text: m.text }] : [];
  const parts = raw.filter((x) => x.t === "tool" || x.text.trim());
  const tools = parts.filter((x): x is ToolPart => x.t === "tool");
  const thoughts = parts.filter((x): x is ThinkPart => x.t === "think");
  // The answer = the text after the last step; earlier texts were remarks on the way.
  let last = -1;
  parts.forEach((x, i) => x.t !== "text" && (last = i));
  const way = parts.slice(0, last + 1);
  let answer = parts.slice(last + 1).map((x) => (x.t === "text" ? x.text : "")).join("");
  // A turn that ended on a step (a question, an interruption) still shows its last words.
  if (!live && !answer.trim()) answer = ([...parts].reverse().find((x): x is { t: "text"; text: string } => x.t === "text")?.text ?? "");

  if (live) {
    // While a thought streams its own row says "Denkt nach…"; the working line would say it twice.
    const thinking = parts.at(-1)?.t === "think";
    return (
      <>
        {way.length > 0 && <Steps items={way} live thinking={thinking} />}
        {answer.trim() && <Rich text={answer} streaming />}
        {/* The working line (DESIGN.md "Working line"): what Jeff does right now, shimmering, in message size.
            The animated Jeff beside the turn is the face; time and steps stay quiet after it. */}
        {!thinking && (
          <div className="rd-working" aria-live="polite">
            <span key={activityWord(status)} className="rd-shimmer">
              {activityWord(status)}
              {/* the light band: a masked copy of the word that moves (transform only, no repaint per frame) */}
              <span className="rd-shim-w" aria-hidden="true">
                <span>{activityWord(status)}</span>
              </span>
            </span>
            {since || tools.length > 0 ? <span className="rd-i3">{[since ? dur((now - since) / 1000) : "", tools.length ? nTools(tools.length) : ""].filter(Boolean).join(" · ")}</span> : null}
          </div>
        )}
      </>
    );
  }

  // Finished: the whole way folds into one row above the answer.
  const thoughtTime = thoughts.reduce((a, x) => a + (thoughtSecs(x) ?? 0), 0);
  const sumName = tools.length
    ? nTools(tools.length) + (thoughts.length ? ` · ${thoughtTime >= 1 ? `${Math.round(thoughtTime)} s nachgedacht` : "nachgedacht"}` : "")
    : thoughtTime >= 1
      ? `${Math.round(thoughtTime)} s nachgedacht`
      : "Nachgedacht";
  return (
    <>
      {way.length > 0 && (
        <TraceRow icon={tools.length ? "checks" : "brain"} name={sumName} state={tools.some((t) => t.failed) ? "bad" : undefined} time={m.took} open={open} onToggle={() => setOpen(!open)} className="sum">
          <Steps items={way} live={false} group={false} />
        </TraceRow>
      )}
      {answer.trim() && <Rich text={answer} />}
      {answer.trim() && (
        <div className="rd-cpybar">
          <CopyButton text={() => answerText(answer)} tip="Antwort als Markdown kopieren" />
        </div>
      )}
    </>
  );
});

const STEER: Record<Steer, [string, string]> = {
  sending: ["Wird gesendet", "Geht an die laufende Antwort"],
  steered: ["Gelenkt", "Jeff liest es nach dem aktuellen Schritt, die Antwort läuft weiter"],
  redirected: ["Umgelenkt", "Jeff hat den Schritt abgebrochen und arbeitet jetzt daran"],
  queued: ["Eingereiht", "Jeff antwortet darauf direkt nach dieser Antwort"],
  sent: ["Angekommen", "An die laufende Antwort übergeben"],
  failed: ["Nicht angekommen", "Senden fehlgeschlagen, bitte nochmal"],
};
export function SteerTag({ state }: { state: Steer }) {
  const [label, tip] = STEER[state];
  return (
    <div className={"rd-steer " + state} data-tip={tip}>
      {state === "sending" ? <span className="rd-wdot" /> : <Icon name={state === "failed" ? "x" : state === "queued" ? "cal" : "reply"} size={11} />}
      {label}
    </div>
  );
}
