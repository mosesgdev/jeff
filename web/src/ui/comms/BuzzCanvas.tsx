// A channel's Canvas as Buzz Desktop has it (src/bundled/channels/canvas-panel.tsx, CanvasView.tsx, CanvasEditor.tsx,
// CanvasHistory.tsx, CanvasRevisionMenu.tsx, CanvasRevisionDiff.tsx; Apache 2.0, commit a3811ada2c63, see NOTICE):
// the header offers "Canvas" only when the channel has a saved, non-empty one; the side pane shows it as Markdown.
// "Bearbeiten" edits it with Buzz's formatting tools (the Markdown marks set apart while typing) or as plain
// "Markdown-Quelle"; "Speichern" publishes it as Alex, only if the relay's version is still the one the draft began
// from (else the draft stays). "Versionen" lists the saved versions; one opens with its changes against the current
// one and "Wiederherstellen" publishes it again (the current version stays in the history).
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { buzzCanvas, buzzCanvasHistory, buzzCanvasSave, type BuzzCanvas, type BuzzCanvasVersion } from "../../lib/buzz.ts";
import { FORMATS, applyFormat, formatKey, type BuzzFormat } from "../../lib/buzzFormat.ts";
import { Button, IconButton, Segmented, cx } from "../ui.tsx";
import { BuzzMd } from "./BuzzMd.tsx";
import { DraftMirror } from "./BuzzDraft.tsx";
import { Dialog } from "./BuzzChannelActs.tsx";

// One read per channel and visit of the page; opening the pane reads again.
const seen = new Map<string, Promise<BuzzCanvas | null>>();
const read = (c: string, ch: string, fresh = false) => {
  const k = `${c}|${ch}`;
  if (fresh || !seen.has(k)) seen.set(k, buzzCanvas(c, ch).then((r) => r.canvas, () => null));
  return seen.get(k)!;
};

/** Whether the channel has a Canvas (Buzz CanvasLauncher: shown only when there is one). */
export function useHasCanvas(c: string, ch: string, dm: boolean) {
  const [has, setHas] = useState(false);
  useEffect(() => {
    setHas(false);
    if (dm) return;
    let live = true;
    read(c, ch).then((d) => live && setHas(!!d?.content.trim()));
    return () => void (live = false);
  }, [c, ch, dm]);
  return has;
}

const when = (s: number) => new Date(s * 1000).toLocaleDateString("de-AT", { day: "numeric", month: "short", year: new Date(s * 1000).getFullYear() === new Date().getFullYear() ? undefined : "numeric" });
const stamp = (s: number) => `${when(s).replace(/\.$/, "")}, ${new Date(s * 1000).toLocaleTimeString("de-AT", { hour: "2-digit", minute: "2-digit" })}`;

/** Line changes from `a` to `b` (longest common subsequence), as Buzz's CanvasRevisionDiff lists them. */
export function lineDiff(a: string, b: string): { op: " " | "-" | "+"; line: string }[] {
  const x = a.split("\n"), y = b.split("\n");
  if (x.length * y.length > 4_000_000) return [...x.map((line) => ({ op: "-" as const, line })), ...y.map((line) => ({ op: "+" as const, line }))];
  const n = x.length, m = y.length;
  const L = Array.from({ length: n + 1 }, () => new Uint32Array(m + 1));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: { op: " " | "-" | "+"; line: string }[] = [];
  let i = 0, j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) (out.push({ op: " ", line: x[i] }), i++, j++);
    else if (L[i + 1][j] >= L[i][j + 1]) out.push({ op: "-", line: x[i++] });
    else out.push({ op: "+", line: y[j++] });
  }
  while (i < n) out.push({ op: "-", line: x[i++] });
  while (j < m) out.push({ op: "+", line: y[j++] });
  return out;
}

type Mode = "view" | "edit" | "history";

export function CanvasPane({ c, ch, title, onClose }: { c: string; ch: string; title: string; onClose: () => void }) {
  const [doc, setDoc] = useState<BuzzCanvas | null | undefined>(undefined);
  const [mode, setMode] = useState<Mode>("view");
  const draftKey = `jeff.buzz.canvas:${c}:${ch}`;
  // The draft and the version it began from, kept on this device until saved or dropped.
  const [draft, setDraftState] = useState<{ text: string; base: string | null } | null>(() => {
    try {
      return JSON.parse(localStorage.getItem(draftKey) ?? "null");
    } catch {
      return null;
    }
  });
  const setDraft = (d: { text: string; base: string | null } | null) => (setDraftState(d), d ? localStorage.setItem(draftKey, JSON.stringify(d)) : localStorage.removeItem(draftKey));
  const [source, setSource] = useState(false);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const load = () =>
    read(c, ch, true).then((d) => {
      setDoc(d);
      return d;
    });
  useEffect(() => {
    setDoc(undefined);
    void load();
  }, [c, ch]);
  const dirty = !!draft && !!doc && draft.text !== doc.content;
  const startEdit = () => {
    if (!doc) return;
    if (!draft) setDraft({ text: doc.content, base: doc.id });
    setMode("edit");
    setErr(null);
  };
  const save = async () => {
    if (!draft || busy) return;
    setBusy(true);
    setErr(null);
    try {
      await buzzCanvasSave(c, ch, draft.text, draft.base);
      setDraft(null);
      await load();
      setMode("view");
      setNote("Canvas gespeichert.");
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
    setBusy(false);
  };
  const reload = async () => {
    setDraft(null);
    setErr(null);
    const d = await load();
    if (d && mode === "edit") setDraft({ text: d.content, base: d.id });
  };
  return (
    <div className="bz-thread pane bz-canvas" aria-label={`Canvas in ${title}`}>
      <header className="bz-rh">
        <h2 className="bz-title rd-tr">Canvas</h2>
        <span className="bz-meta rd-tr rd-sp">in {title}</span>
        <IconButton icon="x" label="Canvas schließen (Esc)" onClick={onClose} />
      </header>
      {doc && (
        <div className="bz-cnv-bar" role="toolbar" aria-label="Canvas">
          {doc.canWrite ? (
            <Segmented label="Canvas-Modus" value={mode === "edit" ? "edit" : "view"} options={[["view", "Ansehen"], ["edit", "Bearbeiten"]]} onChange={(v) => (v === "edit" ? startEdit() : setMode("view"))} />
          ) : (
            <span className="bz-meta">Nur lesen</span>
          )}
          <Button size="sm" variant={mode === "history" ? "secondary" : "quiet"} icon="clock" onClick={() => setMode(mode === "history" ? "view" : "history")} aria-pressed={mode === "history"}>
            Versionen
          </Button>
          {mode === "edit" && (
            <>
              <span className="rd-sp" />
              <IconButton icon="code" label="Markdown-Quelle" on={source} aria-pressed={source} onClick={() => setSource(!source)} />
              <Button size="sm" variant="primary" disabled={busy || !dirty} onClick={() => void save()}>
                {busy ? "Speichert …" : "Speichern"}
              </Button>
            </>
          )}
        </div>
      )}
      {err && (
        <div className="bz-cnv-errw">
          <div className="bz-cnv-err" role="alert">
            <p>{err}</p>
            {/geändert|anderer Canvas/.test(err) && (
              <Button size="sm" onClick={() => void reload()}>
                Gespeicherten Canvas laden
              </Button>
            )}
          </div>
        </div>
      )}
      {note && !err && (
        <p className="bz-cnv-note" role="status" onAnimationEnd={() => setNote(null)}>
          {note}
        </p>
      )}
      {mode === "edit" && draft && doc ? (
        <CanvasEditor key={source ? "src" : "fmt"} text={draft.text} source={source} onChange={(text) => setDraft({ ...draft, text })} onSave={() => void save()} onDiscard={dirty ? () => (setDraft({ text: doc.content, base: doc.id }), setErr(null)) : undefined} />
      ) : mode === "history" && doc ? (
        <CanvasHistory c={c} ch={ch} head={doc} canWrite={doc.canWrite} dirty={dirty} onRestored={async () => (setDraft(null), await load(), setMode("view"), setNote("Version wiederhergestellt."))} />
      ) : (
        <article className="bz-cnv" tabIndex={-1} aria-label="Gespeicherter Canvas" aria-busy={doc === undefined}>
          {doc === undefined ? null : doc?.content.trim() ? (
            <>
              <BuzzMd text={doc.content} />
              <p className="bz-cnv-by">
                Zuletzt gespeichert von {doc.by}, {when(doc.at).replace(/\.$/, "")}.{dirty ? " Ein ungespeicherter Entwurf liegt unter „Bearbeiten“." : ""}
              </p>
            </>
          ) : (
            <p className="bz-cnv-by">{doc === null ? "Der Canvas lässt sich gerade nicht laden." : doc.canWrite ? "Dieser Kanal hat noch keinen Canvas. Mit „Bearbeiten“ legst du ihn an." : "Dieser Kanal hat noch keinen Canvas."}</p>
          )}
        </article>
      )}
    </div>
  );
}

/** The editor: Buzz's formatting tools over the Markdown (marks set apart while typing), or the plain source. */
function CanvasEditor({ text, source, onChange, onSave, onDiscard }: { text: string; source: boolean; onChange: (t: string) => void; onSave: () => void; onDiscard?: () => void }) {
  const ta = useRef<HTMLTextAreaElement>(null);
  const mir = useRef<HTMLDivElement>(null);
  const sel = useRef<{ start: number; end: number } | null>(null);
  useLayoutEffect(() => {
    const el = ta.current, r = sel.current;
    if (el && r) (sel.current = null, el.focus(), el.setSelectionRange(r.start, r.end));
    if (el && mir.current) mir.current.scrollTop = el.scrollTop;
  }, [text]);
  const format = (f: BuzzFormat) => {
    const el = ta.current;
    if (!el) return;
    const r = applyFormat(el.value, el.selectionStart, el.selectionEnd, f);
    sel.current = { start: r.start, end: r.end };
    onChange(r.text);
  };
  const chips = useMemo(() => [], []);
  return (
    <div className={cx("bz-cnv-ed", source && "src")}>
      {!source && (
        <div className="bz-cnv-tools" role="toolbar" aria-label="Formatierung">
          {FORMATS.map((x) => (
            <IconButton key={x.f} icon={x.icon} size={15} label={`${x.label} (${x.kbd})`} onMouseDown={(e) => e.preventDefault()} onClick={() => format(x.f)} />
          ))}
          {onDiscard && (
            <Button size="sm" variant="quiet" className="bz-cnv-drop" onClick={onDiscard}>
              Entwurf verwerfen
            </Button>
          )}
        </div>
      )}
      <div className="bz-cnv-box">
        {!source && (
          <div className="bz-cnv-mir bz-cnv-f" aria-hidden="true" ref={mir}>
            <DraftMirror text={text} chips={chips} />
          </div>
        )}
        <textarea
          ref={ta}
          className={cx("bz-cnv-f", !source && "mirrored")}
          aria-label={source ? "Canvas-Markdown" : "Canvas"}
          placeholder="Schreib deinen Canvas …"
          value={text}
          spellCheck
          onChange={(e) => onChange(e.target.value)}
          onScroll={(e) => mir.current && (mir.current.scrollTop = e.currentTarget.scrollTop)}
          onKeyDown={(e) => {
            if ((e.metaKey || e.ctrlKey) && e.key === "s") return (e.preventDefault(), onSave());
            const f = formatKey(e);
            if (f) (e.preventDefault(), format(f));
          }}
        />
      </div>
    </div>
  );
}

/** Buzz CanvasHistory: the saved versions, newest first; one opens with its changes against the current one. */
function CanvasHistory({ c, ch, head, canWrite, dirty, onRestored }: { c: string; ch: string; head: BuzzCanvas; canWrite: boolean; dirty: boolean; onRestored: () => void }) {
  const [list, setList] = useState<BuzzCanvasVersion[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [sel, setSel] = useState<string | null>(null);
  const [ask, setAsk] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    buzzCanvasHistory(c, ch).then((r) => setList(r.versions), (e) => setErr(String(e?.message ?? e)));
  }, [c, ch, head.id]);
  const v = list?.find((x) => x.id === sel) ?? null;
  const diff = useMemo(() => (v && v.content !== head.content ? lineDiff(head.content, v.content) : null), [v, head.content]);
  const restore = async () => {
    if (!v) return;
    setBusy(true);
    setErr(null);
    try {
      await buzzCanvasSave(c, ch, v.content, head.id, v.id);
      setAsk(false);
      onRestored();
    } catch (e) {
      setErr(String((e as Error)?.message ?? e));
    }
    setBusy(false);
  };
  if (err && !list) return <p className="bz-cnv-err" role="alert">{err}</p>;
  if (!list) return <p className="bz-cnv-by bz-cnv-pad">Lade Versionen …</p>;
  return (
    <div className="bz-cnv-hist">
      <ul className="bz-cnv-vl" aria-label="Gespeicherte Versionen">
        {list.map((x) => (
          <li key={x.id}>
            <button type="button" className={cx("bz-cnv-v", x.id === sel && "on")} aria-current={x.id === sel || undefined} onClick={() => setSel(x.id === sel ? null : x.id)}>
              <span className="bz-cnv-vw rd-tr">{x.by}</span>
              <span className="bz-cnv-vt rd-num">{stamp(x.at)}</span>
              {x.id === head.id && <span className="bz-cnv-vc">Aktuell</span>}
            </button>
          </li>
        ))}
        {!list.length && <li className="bz-cnv-by">Keine gespeicherten Versionen.</li>}
      </ul>
      {v && (
        <section className="bz-cnv-vd" aria-label="Gewählte Version">
          {v.id === head.id || !diff ? (
            <p className="bz-cnv-by">Gleich wie die aktuelle Version.</p>
          ) : (
            <>
              <h3 className="bz-cnv-dh">Änderungen zur aktuellen Version</h3>
              <pre className="bz-cnv-diff" aria-label="Änderungen">
                {diff.map((d, i) => (
                  <span key={i} className={cx("bz-cnv-dl", d.op === "+" ? "add" : d.op === "-" ? "del" : "same")}>
                    <span className="bz-cnv-op" aria-label={d.op === "+" ? "neu" : d.op === "-" ? "entfernt" : undefined}>{d.op}</span> {d.line || " "}
                  </span>
                ))}
              </pre>
              {canWrite && (
                <Button size="sm" variant="primary" onClick={() => setAsk(true)}>
                  Diese Version wiederherstellen
                </Button>
              )}
            </>
          )}
        </section>
      )}
      {ask && v && (
        <Dialog title="Diese Version wiederherstellen?" desc={dirty ? "Das veröffentlicht die gewählte Version und verwirft deinen ungespeicherten Entwurf." : "Das veröffentlicht die gewählte Version. Die aktuelle bleibt im Verlauf."} onClose={() => setAsk(false)} busy={busy}>
          {err && <p className="bz-dlg-err" role="alert">{err}</p>}
          <div className="bz-dlg-f">
            <Button size="sm" onClick={() => setAsk(false)} disabled={busy}>
              Abbrechen
            </Button>
            <Button size="sm" variant="primary" onClick={() => void restore()} disabled={busy}>
              {busy ? "Einen Moment …" : "Wiederherstellen"}
            </Button>
          </div>
        </Dialog>
      )}
    </div>
  );
}
