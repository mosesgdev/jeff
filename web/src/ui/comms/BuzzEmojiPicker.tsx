// Buzz's full emoji picker (bundled/emoji EmojiPicker.tsx, ReactionPicker.tsx, emoji-usage.ts), for reactions and
// the composer: a search field (Buzz's ranking, buzzEmoji.ts searchEmoji), "Oft genutzt" (this device, shared by
// both uses), the community's own emoji (sets kind 30030, :code: with its picture) and every emoji-mart category with
// its German name, a row of category buttons on top and the hovered emoji's name at the bottom.
// Opens beside its trigger, inside the window; Esc or a click outside closes it, Enter takes the first hit.
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import de from "@emoji-mart/data/i18n/de.json";
import { buzzEmoji, buzzMediaSrc } from "../../lib/buzz.ts";
import { emojiData, normalize, searchEmoji, type EmojiMatch } from "../../lib/buzzEmoji.ts";
import { Icon, cx } from "../ui.tsx";

export type Custom = { code: string; url: string };
const RECENT_KEY = "jeff.buzz.emoji.recent";
const RECENT_MAX = 24;
/** Buzz FrequentlyUsed.DEFAULTS, for a device that has used none yet. */
const DEFAULT_RECENT = ["👍", "✅", "👀", "🙏", "❤️", "😂", "🎉", "🔥"];
export const recentEmoji = (): string[] => {
  try {
    const l = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(l) && l.length ? l.filter((x) => typeof x === "string").slice(0, RECENT_MAX) : DEFAULT_RECENT;
  } catch {
    return DEFAULT_RECENT;
  }
};
/** A use moves the emoji to the front (Buzz emoji-usage.ts: removing a reaction is not a use). */
export const usedEmoji = (e: string) => localStorage.setItem(RECENT_KEY, JSON.stringify([e, ...recentEmoji().filter((x) => x !== e)].slice(0, RECENT_MAX)));

const customCache = new Map<string, Promise<Custom[]>>();
/** The community's emoji, loaded once per community and page (a new set comes with the next page load). */
export function useCustomEmoji(c: string): Custom[] {
  const [list, setList] = useState<Custom[]>([]);
  useEffect(() => {
    let live = true;
    if (!customCache.has(c)) customCache.set(c, buzzEmoji(c).then((r) => r.emoji, () => (customCache.delete(c), [])));
    void customCache.get(c)!.then((l) => live && setList(l));
    return () => void (live = false);
  }, [c]);
  return list;
}
const CODE = /^:([a-z0-9_-]{1,64}):$/i;
/** One reaction or emoji as Buzz draws it: a community :code: as its picture, else the character. */
export function EmojiGlyph({ e, custom, size = "1em" }: { e: string; custom: Record<string, string> | Custom[]; size?: string }) {
  const code = CODE.exec(e)?.[1]?.toLowerCase();
  if (!code) return <>{e}</>;
  const url = Array.isArray(custom) ? custom.find((x) => x.code === code)?.url : custom[code];
  if (!url) return <Icon name="smile" size={14} />;
  return <img className="bz-cemo" src={buzzMediaSrc(url)} alt={e} title={e} style={{ width: size, height: size }} draggable={false} />;
}

type Cell = { key: string; e: string; name: string; url?: string };
type Section = { id: string; label: string; cells: Cell[] };
type Raw = Awaited<ReturnType<typeof emojiData>>;
const CATS = de.categories as Record<string, string>;

export function EmojiPicker({ c, anchor, onPick, onClose, label = "Emoji" }: { c: string; anchor: HTMLElement | null; onPick: (e: string) => void; onClose: () => void; label?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  // A click outside closes it; one on its own trigger is the trigger's (it toggles).
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as Node;
      if (ref.current?.contains(t) || anchor?.contains(t)) return;
      onClose();
    };
    document.addEventListener("pointerdown", down, true);
    return () => document.removeEventListener("pointerdown", down, true);
  }, [anchor]);
  const custom = useCustomEmoji(c);
  const [data, setData] = useState<Raw | null>(null);
  useEffect(() => void emojiData().then(setData, () => {}), []);
  const [q, setQ] = useState("");
  const [hits, setHits] = useState<readonly EmojiMatch[] | null>(null);
  const [hover, setHover] = useState<Cell | null>(null);
  const [pos, setPos] = useState<{ left: number; top: number } | null>(null);
  useEffect(() => {
    if (!normalize(q)) return setHits(null);
    let live = true;
    void searchEmoji(q, 72).then((l) => live && setHits(l));
    return () => void (live = false);
  }, [q]);
  // Beside the trigger, inside the window: below it when there is room, else above.
  useLayoutEffect(() => {
    const place = () => {
      const r = anchor?.getBoundingClientRect();
      const el = ref.current;
      if (!r || !el) return;
      const w = el.offsetWidth, h = el.offsetHeight;
      const left = Math.max(8, Math.min(innerWidth - w - 8, r.right - w));
      const top = r.bottom + 6 + h < innerHeight - 8 ? r.bottom + 6 : Math.max(8, r.top - 6 - h);
      setPos({ left, top });
    };
    place();
    addEventListener("resize", place);
    return () => removeEventListener("resize", place);
  }, [anchor]);
  useEffect(() => field.current?.focus({ preventScroll: true }), []);
  const sections = useMemo<Section[]>(() => {
    const native = new Map<string, Cell>();
    if (data) for (const em of Object.values(data.emojis)) if (em.skins[0]?.native) native.set(em.id, { key: em.id, e: em.skins[0].native, name: em.id });
    const byChar = new Map([...native.values()].map((x) => [x.e, x]));
    const cust = custom.map((x) => ({ key: "c:" + x.code, e: `:${x.code}:`, name: x.code, url: x.url }));
    const recent = recentEmoji().flatMap((e) => (CODE.test(e) ? cust.filter((x) => x.e === e.toLowerCase()) : [byChar.get(e) ?? { key: "r:" + e, e, name: e }]));
    return [
      { id: "frequent", label: CATS.frequent ?? "Oft genutzt", cells: recent },
      ...(cust.length ? [{ id: "custom", label: "Community", cells: cust }] : []),
      ...(data?.categories ?? []).map((cat) => ({ id: cat.id, label: CATS[cat.id] ?? cat.id, cells: cat.emojis.flatMap((id) => native.get(id) ?? []) })),
    ];
  }, [data, custom]);
  const found = useMemo<Cell[] | null>(() => {
    if (!hits) return null;
    const n = normalize(q);
    const cust = custom.filter((x) => normalize(x.code).includes(n)).map((x) => ({ key: "c:" + x.code, e: `:${x.code}:`, name: x.code, url: x.url }));
    return [...cust, ...hits.map((h) => ({ key: h.id, e: h.text, name: h.shortcode }))];
  }, [hits, custom, q]);
  const take = (cell: Cell) => {
    usedEmoji(cell.e);
    onPick(cell.e);
  };
  const cellEl = (x: Cell) => (
    <button key={x.key} type="button" className="bz-ep-c" aria-label={x.name.replace(/_/g, " ")} onMouseEnter={() => setHover(x)} onFocus={() => setHover(x)} onClick={() => take(x)}>
      {x.url ? <img src={buzzMediaSrc(x.url)} alt="" draggable={false} /> : x.e}
    </button>
  );
  const jump = (id: string) => grid.current?.querySelector(`[data-sec="${id}"]`)?.scrollIntoView({ block: "start" });
  const root = typeof document !== "undefined" ? document.querySelector(".rd-root") : null;
  const node: ReactNode = (
    <div
      ref={ref}
      className="bz-ep rd-pop"
      role="dialog"
      aria-label={label}
      style={pos ? { left: pos.left, top: pos.top } : { visibility: "hidden" }}
      onKeyDown={(e) => {
        if (e.key === "Escape") (e.preventDefault(), e.stopPropagation(), onClose(), anchor?.focus());
      }}
    >
      <div className="bz-ep-s">
        <Icon name="search" size={14} />
        <input
          ref={field}
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Emoji suchen"
          aria-label="Emoji suchen"
          onKeyDown={(e) => {
            if (e.key === "Enter" && found?.[0]) (e.preventDefault(), take(found[0]));
          }}
        />
      </div>
      {!found && (
        <div className="bz-ep-t" role="toolbar" aria-label="Kategorien">
          {sections.map((s) => (
            <button key={s.id} type="button" className="bz-ep-tb" aria-label={s.label} data-tip={s.label} onClick={() => jump(s.id)}>
              {s.id === "frequent" ? <Icon name="clock" size={15} /> : s.cells[0]?.url ? <img src={buzzMediaSrc(s.cells[0].url)} alt="" /> : s.cells[0]?.e}
            </button>
          ))}
        </div>
      )}
      <div className="bz-ep-g" ref={grid}>
        {found ? (
          found.length ? (
            <section>
              <p className="bz-ep-h">{CATS.search ?? "Suchergebnisse"}</p>
              <div className="bz-ep-row">{found.map(cellEl)}</div>
            </section>
          ) : (
            <p className="bz-ep-none">Kein Emoji gefunden.</p>
          )
        ) : (
          sections.map((s) =>
            s.cells.length ? (
              <section key={s.id} data-sec={s.id}>
                <p className="bz-ep-h">{s.label}</p>
                <div className="bz-ep-row">{s.cells.map(cellEl)}</div>
              </section>
            ) : null,
          )
        )}
      </div>
      <div className={cx("bz-ep-f", !hover && "q")}>
        {hover ? (
          <>
            <span className="bz-ep-fe">{hover.url ? <img src={buzzMediaSrc(hover.url)} alt="" /> : hover.e}</span>
            <span className="rd-tr">:{hover.name}:</span>
          </>
        ) : (
          "Emoji wählen"
        )}
      </div>
    </div>
  );
  return root ? createPortal(node, root) : node;
}
