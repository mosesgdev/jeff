// One turn of Jeff's: while it works, a trace of steps (tools, thoughts, remarks), finished tools in a row folded
// into "N Tools"; once the answer is there, the whole way folds into one row ("2:40 gearbeitet · 5 Zwischenstände",
// lib/turnSum.ts) above it and only the answer stays big. What the agent does right now stands on the status pill above
// the composer (StatusPill.tsx), not here. Rows follow shadcn AI Elements' Tool/Reasoning/Subagent pattern,
// rebuilt in Jeff's tokens (chat.css "trace"), no Tailwind, no Radix.
import { memo, useEffect, useMemo, useState, type ReactNode } from "react";
import type { ChatMsg, Part, Steer, ThinkPart, ToolPart } from "../../../lib/hermes.ts";
import { Icon, Spinner, type IconName } from "../../ui.tsx";
import { CopyButton, Rich, answerText } from "./Rich.tsx";
import { cleanPreview } from "../../../lib/preview.ts";
import { firstSentence, splitTurn, stepsLabel, turnSummary } from "../../../lib/turnSum.ts";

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
  // T3's own names for its built-in steps (agent/t3.ts toItem)
  Befehl: ["term", "Terminal"],
  Datei: ["edit", "Bearbeiten"],
  Suche: ["search", "Im Code suchen"],
  Websuche: ["web", "Websuche"],
  Plan: ["ticket", "Aufgaben"],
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

/** A word that is happening now: grey with a light band running over it (static grey with Reduce Motion). */
export function Shimmer({ text }: { text: string }) {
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

/** One Zwischenstand of a finished turn: when it came (only where the data says it) and its first sentence. Open, the
 *  line stays as it is and the whole text stands under it. */
function Update({ text, at }: { text: string; at?: number }) {
  const [open, setOpen] = useState(false);
  const head = useMemo(() => firstSentence(text), [text]);
  return (
    <div className={"rd-upd" + (open ? " open" : "")}>
      <button type="button" className="rd-upd-h" onClick={() => setOpen(!open)} aria-expanded={open}>
        {at != null && <time className="rd-upd-t">{new Date(at).toLocaleTimeString("de-DE", { hour: "2-digit", minute: "2-digit" })}</time>}
        <span className="rd-upd-s">{head}</span>
        <span className="rd-tr8-chev">
          <Icon name="right" size={12} />
        </span>
      </button>
      {open && (
        <div className="rd-upd-b">
          <Rich text={text} />
        </div>
      )}
    </div>
  );
}

/** Tools and thoughts of a finished turn, one level under its Zwischenstände. */
function DeepSteps({ steps }: { steps: Part[] }) {
  const [open, setOpen] = useState(false);
  const tools = steps.some((x) => x.t === "tool");
  return (
    <TraceRow icon={tools ? "checks" : "brain"} name={stepsLabel(steps)} state={failedIn(steps) ? "bad" : undefined} open={open} onToggle={() => setOpen(!open)} className="deep">
      <Steps items={steps} live={false} group={false} />
    </TraceRow>
  );
}

const failedIn = (ps: Part[]) => ps.some((x) => x.t === "tool" && x.failed);

/** One of Jeff's turns. Memoized: a finished turn renders again only when its message changes. */
export const AgentTurn = memo(function AgentTurn({ m, live }: { m: ChatMsg; live: boolean }) {
  const [open, setOpen] = useState(false);
  // The answer = the text after the last step; earlier texts were Zwischenstände on the way.
  const { way, answer, updates, steps } = splitTurn(m, live);

  if (live) {
    const thinking = way.at(-1)?.t === "think" && !answer.trim();
    return (
      <>
        {way.length > 0 && <Steps items={way} live thinking={thinking} />}
        {answer.trim() && <Rich text={answer} streaming />}
      </>
    );
  }

  // Finished: the whole way folds into one row above the answer; a failed step shows on it already.
  return (
    <>
      {way.length > 0 && (
        <TraceRow icon="checks" name={turnSummary({ took: m.took, updates: updates.length, cut: m.cut })} state={failedIn(steps) ? "bad" : undefined} open={open} onToggle={() => setOpen(!open)} className="sum">
          {updates.length ? (
            <div className="rd-upds">
              {updates.map((x, i) => (
                <Update key={i} text={x.text} at={x.at} />
              ))}
              {steps.length > 0 && <DeepSteps steps={steps} />}
            </div>
          ) : (
            <Steps items={steps} live={false} group={false} />
          )}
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
  unclear: ["Unklar", "Vielleicht angekommen: erst im Verlauf nachsehen, nicht gleich nochmal senden"],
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
