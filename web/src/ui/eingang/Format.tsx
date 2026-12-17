// The formatting bar under an editable draft (DESIGN.md "Formatierungsleiste"): bold, italic, strikethrough, link,
// list, code, only what the draft's network can carry (lib/richtext.ts formatsFor). Shortcuts ⌘B ⌘I ⌘⇧X ⌘K ⌘⇧8 ⌘E.
// Full strength while the draft has focus or the pointer; the draft keeps its small HTML (Cards.tsx clean), and
// richtext.ts turns it into what each network sends.
import { useEffect, useRef, useState } from "react";
import { Icon, type IconName } from "../ui.tsx";
import type { Format } from "../../lib/richtext.ts";

const META: Record<Format, { icon: IconName; label: string; kbd: string }> = {
  bold: { icon: "bold", label: "Fett", kbd: "⌘B" },
  italic: { icon: "italic", label: "Kursiv", kbd: "⌘I" },
  strike: { icon: "strike", label: "Durchgestrichen", kbd: "⌘⇧X" },
  link: { icon: "link", label: "Link", kbd: "⌘K" },
  list: { icon: "list", label: "Liste", kbd: "⌘⇧8" },
  code: { icon: "code", label: "Code", kbd: "⌘E" },
};
const CMD: Partial<Record<Format, string>> = { bold: "bold", italic: "italic", strike: "strikeThrough", list: "insertUnorderedList" };

const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const inside = (ed: HTMLElement, tag: string) => {
  const n = getSelection()?.anchorNode;
  const el = n && (n.nodeType === 1 ? (n as Element) : n.parentElement);
  const hit = el?.closest(tag);
  return hit && ed.contains(hit) ? (hit as HTMLElement) : null;
};
/** Which marks the caret sits in, for aria-pressed. */
function stateOf(ed: HTMLElement): Partial<Record<Format, boolean>> {
  const q = (c: string) => {
    try {
      return document.queryCommandState(c);
    } catch {
      return false;
    }
  };
  return { bold: q("bold"), italic: q("italic"), strike: q("strikeThrough"), list: !!inside(ed, "ul,ol"), link: !!inside(ed, "a"), code: !!inside(ed, "code") };
}

/** A shortcut → its format, or null. */
export function shortcut(e: { key: string; code?: string; metaKey: boolean; ctrlKey: boolean; shiftKey: boolean; altKey: boolean }): Format | null {
  if (!(e.metaKey || e.ctrlKey) || e.altKey) return null;
  const k = e.key.toLowerCase();
  if (!e.shiftKey && k === "b") return "bold";
  if (!e.shiftKey && k === "i") return "italic";
  if (!e.shiftKey && k === "k") return "link";
  if (!e.shiftKey && k === "e") return "code";
  if (e.shiftKey && k === "x") return "strike";
  if (e.shiftKey && (e.code === "Digit8" || k === "*" || k === "8")) return "list";
  return null;
}

export function FormatBar({ ed, formats }: { ed: React.RefObject<HTMLElement | null>; formats: Format[] }) {
  const [on, setOn] = useState<Partial<Record<Format, boolean>>>({});
  const [link, setLink] = useState<{ url: string; range: Range | null } | null>(null);
  const linkIn = useRef<HTMLInputElement>(null);
  const has = (f: Format) => formats.includes(f);

  const apply = (f: Format) => {
    const el = ed.current;
    if (!el) return;
    el.focus();
    if (f === "link") {
      const sel = getSelection();
      const a = inside(el, "a");
      return setLink({ url: a?.getAttribute("href") ?? "", range: sel && sel.rangeCount ? sel.getRangeAt(0).cloneRange() : null });
    }
    if (f === "code") {
      const c = inside(el, "code");
      if (c) c.replaceWith(document.createTextNode(c.textContent ?? ""));
      else {
        const t = getSelection()?.toString() ?? "";
        if (t) document.execCommand("insertHTML", false, `<code>${esc(t)}</code>`);
      }
      el.dispatchEvent(new Event("input", { bubbles: true }));
    } else document.execCommand(CMD[f]!, false);
    setOn(stateOf(el));
  };
  const applyRef = useRef(apply);
  applyRef.current = apply;

  useEffect(() => {
    const el = ed.current;
    if (!el) return;
    const sel = () => {
      const n = getSelection()?.anchorNode;
      if (n && el.contains(n)) setOn(stateOf(el));
    };
    const key = (e: KeyboardEvent) => {
      const f = shortcut(e);
      if (!f || !formats.includes(f)) return;
      e.preventDefault();
      e.stopPropagation();
      applyRef.current(f);
    };
    document.addEventListener("selectionchange", sel);
    el.addEventListener("keydown", key);
    return () => (document.removeEventListener("selectionchange", sel), el.removeEventListener("keydown", key));
  }, [ed, formats.join()]);
  useEffect(() => {
    if (link) requestAnimationFrame(() => linkIn.current?.focus());
  }, [!!link]);

  const setUrl = () => {
    const el = ed.current;
    if (!link || !el) return;
    let url = link.url.trim();
    if (url && !/^(https?:|mailto:)/i.test(url)) url = (/@/.test(url) && !/\//.test(url) ? "mailto:" : "https://") + url;
    el.focus();
    const sel = getSelection();
    if (link.range && sel) (sel.removeAllRanges(), sel.addRange(link.range));
    if (!url) document.execCommand("unlink", false);
    else if (sel && !sel.isCollapsed) document.execCommand("createLink", false, url);
    else document.execCommand("insertHTML", false, `<a href="${esc(url)}">${esc(url.replace(/^mailto:/, ""))}</a>`);
    setLink(null);
    setOn(stateOf(el));
  };

  return (
    <div className="rd-ftbw">
      <div className="rd-ftb" role="toolbar" aria-label="Formatierung">
        {formats.map((f) => (
          <button
            key={f}
            type="button"
            className="rd-ftb-b"
            aria-label={META[f].label}
            aria-pressed={!!on[f]}
            data-tip={`${META[f].label} ${META[f].kbd}`}
            // keep the draft's selection: the button never takes focus from it
            onMouseDown={(e) => e.preventDefault()}
            onClick={() => apply(f)}
          >
            <Icon name={META[f].icon} size={14} />
          </button>
        ))}
      </div>
      {link && has("link") && (
        <div className="rd-ftb-pop" role="dialog" aria-label="Link">
          <input
            ref={linkIn}
            className="rd-ftb-in"
            value={link.url}
            placeholder="https:// oder Mailadresse"
            aria-label="Link-Adresse"
            onChange={(e) => setLink({ ...link, url: e.target.value })}
            onKeyDown={(e) => {
              if (e.key === "Enter") (e.preventDefault(), setUrl());
              if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), setLink(null), ed.current?.focus());
            }}
            onBlur={() => setLink(null)}
          />
          <span className="rd-ftb-k">↩</span>
        </div>
      )}
    </div>
  );
}
