// Aussehen (features.redesign): the look of one place, "Eingang und Module" or an area. Background (none,
// a built-in wallpaper, an own picture or short video by click or drag and drop), fit, focus point, dim,
// blur, halftone (presets, dot size, angle, contrast, shape, colour), surfaces Solide / Glas / Klar, light or
// dark and the ground tint. The readability guard (Background.tsx) says when it adjusted something.
// Everything stays on this device. Spec: jeff-app-mockup.html v16 (apSheet).
import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { AreaLook } from "./areas.ts";
import { copyLook, guardOf, HALFTONE_PRESETS, lookOf, MEDIA_ACCEPT, MEDIA_TYPES, mediaOf, removeMedia, resetLook, setLook, setMedia, useLookState, WALLPAPER_NAME, wallpaperThumb, type Look } from "./look.ts";
import { Chip, Icon, IconButton, LinkButton, Range, Segmented, Switch, cx } from "./ui.tsx";
import { get, post } from "../lib/api.ts";
import type { Quiet } from "../lib/notify.ts";

export const LIGHT_TINTS = ["#f1f2f4", "#f5f2ec", "#f2f1f5", "#eef3ef", "#f3f3f3"];
export const DARK_TINTS = ["#141414", "#15171b", "#1a1714", "#131714", "#18161b"];

function Slider({ k, label, min, max, step = 1, unit, look, onChange }: { k: keyof Look; label: string; min: number; max: number; step?: number; unit: string; look: Look; onChange: (p: Partial<Look>) => void }) {
  return (
    <label className="rd-apsl">
      <span className="rd-row">
        <span>{label}</span>
        <span className="rd-sp" />
        <span className="rd-mono rd-i3">
          {look[k] as number}
          {unit}
        </span>
      </span>
      <Range min={min} max={max} step={step} value={look[k] as number} aria-label={label} onChange={(e) => onChange({ [k]: +e.target.value } as Partial<Look>)} />
    </label>
  );
}

export function Aussehen({ k, area, areas, onClose }: { k: string; area?: AreaLook; areas: AreaLook[]; onClose: () => void }) {
  useLookState();
  const l = lookOf(k);
  const m = mediaOf(k);
  const gd = guardOf(k);
  const [err, setErr] = useState("");
  const [drag, setDrag] = useState(false);
  const [all, setAll] = useState(false);
  const [out, setOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const set = (p: Partial<Look>) => setLook(k, p);
  const close = () => {
    setOut(true);
    setTimeout(onClose, 150);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (ref.current && !ref.current.contains(t) && !t.closest?.("[data-looks-open]")) close();
    };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down, true);
    };
  });
  const files = async (fl: FileList | null | undefined) => {
    const f = fl?.[0];
    if (!f) return;
    if (!MEDIA_TYPES.test(f.type)) return setErr("Nur PNG, JPG, WebP, GIF, MP4 oder WebM.");
    setErr("");
    const e = await setMedia(k, f, f.name, true);
    if (e) setErr(e);
  };
  const dropProps = {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes("Files")) (e.preventDefault(), setDrag(true));
    },
    onDragLeave: () => setDrag(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDrag(false);
      void files(e.dataTransfer.files);
    },
  };
  const has = l.bg !== "none" && (l.bg !== "custom" || !!m);
  const ground = area ? (l.dark ? area.groundDark : area.ground) : l.dark ? "#141414" : "#f3f3f3";
  const tile = (v: Look["bg"], label: string, style: CSSProperties, extra?: React.ReactNode) => (
    <button type="button" className={cx("rd-apt", l.bg === v && "on")} onClick={() => (set({ bg: v }), setErr(""))} data-tip={label} aria-label={label} aria-pressed={l.bg === v} style={style}>
      {extra}
    </button>
  );

  return (
    <div ref={ref} className={cx("rd-pop", "rd-sheet", out && "out")} role="dialog" aria-label="Aussehen">
      <div className="rd-row" style={{ gap: 8 }}>
        <span style={{ fontWeight: 600, fontFamily: "var(--f-head)", fontSize: 15 }}>Aussehen</span>
        <span className="rd-i4 rd-tr rd-sp" style={{ fontSize: 12 }}>
          {area ? area.name : "Eingang und Module"}
        </span>
        <IconButton icon="x" label="Schließen (Esc)" onClick={close} />
      </div>

      <section className="rd-apsec">
        <p className="rd-lbl">
          Hintergrund
          {l.bg !== "none" && (
            <span className="rd-i4" style={{ fontWeight: 400 }}>
              {" "}
              · {l.bg === "custom" ? "Eigenes Bild" : WALLPAPER_NAME[l.bg]}
            </span>
          )}
        </p>
        <div className="rd-row" style={{ gap: 5, marginTop: 10 }}>
          {tile("none", "Ohne", { background: ground })}
          {(["grad", "grain", "night"] as const).map((n) => tile(n, WALLPAPER_NAME[n], { backgroundImage: `url(${wallpaperThumb(n)})` }))}
          {m ? (
            <span {...dropProps} style={{ display: "contents" }}>
              {tile("custom", "Eigenes Bild", { backgroundImage: `url(${m.thumb})` }, m.type === "video" ? <span className="rd-aptag"><Icon name="play" size={9} /></span> : null)}
            </span>
          ) : (
            <label className={cx("rd-apt", "up", drag && "drag")} {...dropProps} role="button" tabIndex={0} data-tip="Eigenes Bild" aria-label="Eigenes Bild hochladen" onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.currentTarget.querySelector("input") as HTMLInputElement)?.click()}>
              <Icon name="plus" size={14} />
              <input type="file" accept={MEDIA_ACCEPT} hidden onChange={(e) => void files(e.target.files)} />
            </label>
          )}
        </div>
        {err && <p className="rd-apnote">{err}</p>}
        {m ? (
          <div className="rd-row rd-apfile" {...dropProps}>
            <span className="rd-tr rd-sp rd-i2" style={{ fontSize: 12 }}>
              {m.name}
            </span>
            <label className={cx("rd-link", drag && "drag")} role="button" tabIndex={0} style={{ cursor: "pointer" }}>
              Ersetzen
              <input type="file" accept={MEDIA_ACCEPT} hidden onChange={(e) => void files(e.target.files)} />
            </label>
            <LinkButton onClick={() => removeMedia(k)}>Entfernen</LinkButton>
          </div>
        ) : (
          <p className="rd-i4" style={{ fontSize: 11.5, marginTop: 8 }}>
            Eigenes Bild oder kurzes Video: auf die Kachel ziehen oder klicken.
          </p>
        )}
        {l.bg === "none" && (
          <>
            {area && (
              <>
                <p className="rd-el" style={{ marginTop: 14 }}>
                  Grundton
                </p>
                <div className="rd-row" style={{ gap: 10, marginTop: 8 }}>
                  {(l.dark ? DARK_TINTS : LIGHT_TINTS).map((t) => {
                    const on = l.ground === t;
                    return <button key={t} type="button" className={cx("rd-swb", on && "on")} style={{ background: t }} onClick={() => set({ ground: t })} aria-label={`Grundton ${t}`} aria-pressed={on} />;
                  })}
                </div>
              </>
            )}
            <div style={{ marginTop: 12 }}>
              <Segmented
                value={l.dark ? "dunkel" : "hell"}
                onChange={(v) => set({ dark: v === "dunkel", ground: undefined })}
                label="Hell oder dunkel"
                options={[
                  ["hell", "Hell"],
                  ["dunkel", "Dunkel"],
                ]}
              />
            </div>
          </>
        )}
        {l.bg !== "none" && (
          <>
            <p className="rd-el" style={{ marginTop: 14 }}>
              Anpassung
            </p>
            <div style={{ marginTop: 8 }}>
              <Segmented
                value={l.fit}
                onChange={(v) => set({ fit: v })}
                label="Anpassung"
                options={[
                  ["cover", "Füllen"],
                  ["contain", "Einpassen"],
                  ["tile", "Kacheln"],
                ]}
              />
            </div>
            <div className="rd-row" style={{ gap: 12, marginTop: 12 }}>
              <span className="rd-el rd-sp">Fokuspunkt</span>
              <div className="rd-apfg" role="group" aria-label="Fokuspunkt">
                {[0, 0.5, 1].map((y) =>
                  [0, 0.5, 1].map((x) => (
                    <button key={`${x},${y}`} type="button" className={l.fx === x && l.fy === y ? "on" : undefined} onClick={() => set({ fx: x, fy: y })} aria-label={`Fokus ${["oben", "Mitte", "unten"][y * 2]} ${["links", "Mitte", "rechts"][x * 2]}`} aria-pressed={l.fx === x && l.fy === y}>
                      <span />
                    </button>
                  )),
                )}
              </div>
            </div>
            <Slider k="dim" label="Abdunkeln" min={0} max={60} unit=" %" look={l} onChange={set} />
            <Slider k="blur" label="Weichzeichnen" min={0} max={24} unit=" px" look={l} onChange={set} />
            <div style={{ marginTop: 10 }}>
              <Segmented
                value={l.dark ? "dunkel" : "hell"}
                onChange={(v) => set({ dark: v === "dunkel" })}
                label="Hell oder dunkel"
                options={[
                  ["hell", "Hell"],
                  ["dunkel", "Dunkel"],
                ]}
              />
            </div>
          </>
        )}
      </section>

      {l.bg !== "none" && (
        <section className="rd-apsec" style={{ paddingTop: 4 }}>
          <Switch on={l.ht} onChange={(v) => set({ ht: v })} label="Halftone" className="rd-apsw" />
          {l.ht && (
            <>
              <div className="rd-row" style={{ gap: 6, margin: "2px 0 4px" }}>
                {Object.keys(HALFTONE_PRESETS).map((n) => (
                  <Chip key={n} onClick={() => set({ ht: true, ...HALFTONE_PRESETS[n] })}>
                    {n}
                  </Chip>
                ))}
              </div>
              <Slider k="dot" label="Punktgröße" min={2} max={14} unit=" px" look={l} onChange={set} />
              <Slider k="ang" label="Winkel" min={0} max={90} unit="°" look={l} onChange={set} />
              <Slider k="con" label="Kontrast" min={50} max={250} step={5} unit=" %" look={l} onChange={set} />
              <p className="rd-el" style={{ marginTop: 12 }}>
                Form
              </p>
              <div style={{ marginTop: 8 }}>
                <Segmented
                  value={l.shape}
                  onChange={(v) => set({ shape: v })}
                  label="Form"
                  options={[
                    ["dot", "Punkt"],
                    ["line", "Linie"],
                    ["grid", "Raster"],
                  ]}
                />
              </div>
              <p className="rd-el" style={{ margin: "12px 0 2px" }}>
                Farbe
              </p>
              <div role="radiogroup" aria-label="Farbe">
                {(
                  [
                    ["paper", "Schwarz auf Papier"],
                    ["area", "Bereichsfarbe"],
                    ["duo", "Duoton"],
                  ] as const
                ).map(([v, lab]) => (
                  <button key={v} type="button" role="radio" aria-checked={l.col === v} className={cx("rd-row", "rd-aprad", l.col === v && "on")} onClick={() => set({ col: v })}>
                    <span className="rad" />
                    {lab}
                  </button>
                ))}
              </div>
              {l.col === "duo" && (
                <div className="rd-row" style={{ gap: 16, margin: "6px 0 0 24px" }}>
                  <label className="rd-row rd-apcl">
                    Tinte
                    <input type="color" value={l.ink} onChange={(e) => set({ ink: e.target.value })} />
                  </label>
                  <label className="rd-row rd-apcl">
                    Papier
                    <input type="color" value={l.paper} onChange={(e) => set({ paper: e.target.value })} />
                  </label>
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section className="rd-apsec">
        <p className="rd-lbl">Flächen</p>
        <div style={{ marginTop: 10 }}>
          <Segmented
            value={l.surf}
            onChange={(v) => set({ surf: v })}
            label="Flächen"
            options={[
              ["solid", "Solide"],
              ["glass", "Glas"],
              ["clear", "Klar"],
            ]}
          />
        </div>
        {l.surf === "glass" && (
          <>
            <Slider k="op" label="Transparenz" min={40} max={95} unit=" % deckend" look={l} onChange={set} />
            <Slider k="gblur" label="Unschärfe" min={0} max={40} unit=" px" look={l} onChange={set} />
          </>
        )}
        {!has && l.surf !== "solid" && <p className="rd-apnote">Wirkt, sobald ein Hintergrund gewählt ist.</p>}
        {has && gd?.adj && <p className="rd-apnote">Für Lesbarkeit angepasst</p>}
      </section>

      <Mitteilungen />

      <div className="rd-row" style={{ gap: 16, paddingTop: 12, borderTop: "1px solid var(--hair)" }}>
        {area && (
          <button type="button" className="rd-qlink" onClick={() => (copyLook(k, areas.map((a) => a.id)), setAll(true))}>
            {all ? "Für alle übernommen" : "Für alle Bereiche übernehmen"}
          </button>
        )}
        <span className="rd-sp" />
        <button type="button" className="rd-qlink" onClick={() => (resetLook(k), setAll(false), setErr(""))}>
          Zurücksetzen
        </button>
      </div>
    </div>
  );
}

/** Ruhezeiten for notifications (server/notify/quiet.ts): at night only Freigaben and failures come through, on
 *  the Mac and the iPhone alike. Kept on the server, the same setting as in the iPhone's Einstellungen. */
function Mitteilungen() {
  const [q, setQ] = useState<Quiet | null>(null);
  const [err, setErr] = useState("");
  useEffect(() => void get<{ quiet: Quiet }>("/api/notify/settings").then((d) => setQ(d.quiet), () => setErr("Einstellung nicht erreichbar.")), []);
  const save = (p: Partial<Quiet>) => {
    if (!q) return;
    setQ({ ...q, ...p });
    post<{ quiet: Quiet }>("/api/notify/settings", { quiet: p }).then(
      (d) => (setQ(d.quiet), setErr("")),
      () => setErr("Nicht gespeichert."),
    );
  };
  return (
    <section className="rd-apsec">
      <p className="rd-lbl">Mitteilungen</p>
      {q && (
        <>
          <Switch on={q.on} onChange={(v) => save({ on: v })} label="Ruhezeiten" className="rd-apsw" />
          {q.on && (
            <div className="rd-row" style={{ gap: 8, marginTop: 4, fontSize: 12.5 }}>
              <label className="rd-row rd-apcl">
                Von
                <input type="time" value={q.from} onChange={(e) => e.target.value && save({ from: e.target.value })} aria-label="Ruhezeit ab" />
              </label>
              <label className="rd-row rd-apcl">
                bis
                <input type="time" value={q.to} onChange={(e) => e.target.value && save({ to: e.target.value })} aria-label="Ruhezeit bis" />
              </label>
            </div>
          )}
          <p className="rd-i4" style={{ fontSize: 11.5, marginTop: 8 }}>
            {q.on ? "In der Ruhezeit nur Freigaben und Fehler, auf Mac und iPhone." : "Mitteilungen kommen rund um die Uhr."}
          </p>
        </>
      )}
      {err && <p className="rd-apnote">{err}</p>}
    </section>
  );
}
