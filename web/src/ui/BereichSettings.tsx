// A Bereich's settings: its logo, name and colour. Opens from the Bereich's right-click menu in the rail
// ("Einstellungen …") as the same floating sheet as Aussehen, on the right of the stage. Everything is kept
// on the server (mini1, data/areas.json and data/area-logos/), so every device shows the same Bereich. The
// logo replaces the colour block in the rail, the page header and the session lists; without one (or when it
// fails to load) the colour block stays.
import { useEffect, useRef, useState } from "react";
import { send } from "../lib/api.ts";
import { PALETTE, type AreaLook } from "./areas.ts";
import { Switch, Field, IconButton, LinkButton, Swatch, cx } from "./ui.tsx";

const ACCEPT = "image/png,image/jpeg,image/webp,image/gif,image/svg+xml";
const TYPES = /^image\/(png|jpeg|webp|gif|svg\+xml)$/;
const MAX = 2 * 1024 * 1024;

const dataUrl = (f: File) =>
  new Promise<string>((ok, fail) => {
    const r = new FileReader();
    r.onload = () => ok(String(r.result));
    r.onerror = () => fail(new Error("Die Datei ließ sich nicht lesen."));
    r.readAsDataURL(f);
  });

export function BereichSettings({ area, onClose, onLooks }: { area: AreaLook; onClose: () => void; onLooks: () => void }) {
  const [name, setName] = useState(area.name);
  const [err, setErr] = useState("");
  const [busy, setBusy] = useState(false);
  const [drag, setDrag] = useState(false);
  const [out, setOut] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const url = `/api/areas/${encodeURIComponent(area.id)}`;
  useEffect(() => setName(area.name), [area.id, area.name]);

  const close = () => {
    setOut(true);
    setTimeout(onClose, 150);
  };
  useEffect(() => {
    const key = (e: KeyboardEvent) => e.key === "Escape" && close();
    const down = (e: PointerEvent) => {
      const t = e.target as Element;
      if (ref.current && !ref.current.contains(t) && !t.closest?.("[data-settings-open]")) close();
    };
    window.addEventListener("keydown", key);
    document.addEventListener("pointerdown", down, true);
    return () => {
      window.removeEventListener("keydown", key);
      document.removeEventListener("pointerdown", down, true);
    };
  });

  const run = async (p: Promise<unknown>) => {
    setBusy(true);
    setErr("");
    try {
      await p;
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(false);
    }
  };
  const upload = async (fl: FileList | null | undefined) => {
    const f = fl?.[0];
    if (!f) return;
    if (!TYPES.test(f.type)) return setErr("Nur PNG, JPEG, WebP, GIF oder SVG.");
    if (f.size > MAX) return setErr("Das Logo darf höchstens 2 MB groß sein.");
    await run(dataUrl(f).then((data) => send("PUT", `${url}/logo`, { data })));
  };
  const saveName = () => {
    const n = name.trim();
    if (!n) return setName(area.name);
    if (n !== area.name) void run(send("PATCH", url, { label: n }));
  };
  const setColor = (c: string | null) => void run(send("PATCH", url, { color: c }));
  const drop = {
    onDragOver: (e: React.DragEvent) => {
      if (e.dataTransfer.types.includes("Files")) (e.preventDefault(), setDrag(true));
    },
    onDragLeave: () => setDrag(false),
    onDrop: (e: React.DragEvent) => {
      e.preventDefault();
      setDrag(false);
      void upload(e.dataTransfer.files);
    },
  };
  const colors = PALETTE.includes(area.color) ? PALETTE : [...PALETTE, area.color];
  const renamed = area.configLabel && area.name !== area.configLabel;

  return (
    <div ref={ref} className={cx("rd-pop", "rd-sheet", out && "out")} role="dialog" aria-label={`Einstellungen für ${area.name}`} aria-busy={busy || undefined}>
      <div className="rd-row" style={{ gap: "var(--gap)" }}>
        <span style={{ fontWeight: 600, fontFamily: "var(--f-head)", fontSize: 15 }}>Einstellungen</span>
        <span className="rd-i4 rd-tr rd-sp" style={{ fontSize: 12 }}>
          {area.name}
        </span>
        <IconButton icon="x" label="Schließen (Esc)" onClick={close} />
      </div>

      <section className="rd-apsec">
        <p className="rd-lbl">Logo</p>
        <div className="rd-row" style={{ gap: "var(--gap-bar)" }} {...drop}>
          <label className={cx("rd-bslogo", drag && "drag")} role="button" tabIndex={0} data-tip={area.customLogo ? "Logo ersetzen" : "Logo hochladen"} aria-label={area.customLogo ? "Logo ersetzen" : "Logo hochladen"} onKeyDown={(e) => (e.key === "Enter" || e.key === " ") && (e.preventDefault(), (e.currentTarget.querySelector("input") as HTMLInputElement)?.click())}>
            <Swatch color={area.color} logo={area.logo} logoFull={area.logoFull} size={24} />
            <input type="file" accept={ACCEPT} hidden onChange={(e) => (void upload(e.target.files), (e.target.value = ""))} />
          </label>
          <div className="rd-col" style={{ gap: "var(--gap-dense)", minWidth: 0 }}>
            <div className="rd-row" style={{ gap: "var(--gap-bar)" }}>
              <label className="rd-link" role="button" tabIndex={-1} style={{ cursor: "pointer" }}>
                {area.customLogo ? "Ersetzen" : "Hochladen"}
                <input type="file" accept={ACCEPT} hidden onChange={(e) => (void upload(e.target.files), (e.target.value = ""))} />
              </label>
              {area.customLogo && <LinkButton onClick={() => void run(send("DELETE", `${url}/logo`))}>Entfernen</LinkButton>}
            </div>
            <span className="rd-i4" style={{ fontSize: 11.5 }}>
              PNG, SVG, JPEG oder WebP bis 2 MB. Ohne Logo zeigt Jeff die Farbe.
            </span>
          </div>
        </div>
      </section>

      <section className="rd-apsec">
        <label className="rd-lbl" htmlFor="rd-bsname">
          Name
        </label>
        <Field
          id="rd-bsname"
          value={name}
          maxLength={40}
          style={{ width: "100%" }}
          onChange={(e) => setName(e.target.value)}
          onBlur={saveName}
          onKeyDown={(e) => {
            if (e.key === "Enter") (e.preventDefault(), (e.target as HTMLInputElement).blur());
            if (e.key === "Escape") (e.stopPropagation(), setName(area.name));
          }}
        />
        {renamed && (
          <p className="rd-apnote">
            In der Konfiguration heißt er {area.configLabel}; Notizen und Vault-Ordner bleiben gleich.{" "}
            <LinkButton onClick={() => void run(send("PATCH", url, { label: null }))}>Zurück zu {area.configLabel}</LinkButton>
          </p>
        )}
      </section>

      <section className="rd-apsec">
        <p className="rd-lbl">Farbe</p>
        <div className="rd-row" role="radiogroup" aria-label="Farbe" style={{ gap: "var(--gap)", flexWrap: "wrap" }}>
          {colors.map((c) => {
            const on = area.color === c;
            return <button key={c} type="button" role="radio" aria-checked={on} className={cx("rd-swb", on && "on")} style={{ background: c }} onClick={() => !on && setColor(c)} aria-label={`Farbe ${c}`} />;
          })}
          <label className="rd-swb rd-bscustom" data-tip="Eigene Farbe" aria-label="Eigene Farbe">
            <input type="color" value={area.color} onChange={(e) => setColor(e.target.value)} />
          </label>
        </div>
        <p className="rd-apnote">Die Farbe ist die Kennung des Bereichs: Swatch, Arbeitspunkt und der Ton seiner Seiten.</p>
      </section>

      <section className="rd-apsec">
        <Switch on={!!area.focus} onChange={(v) => void run(send("PATCH", url, { focus: v }))} label="Fokuszeit täglich schützen" />
        <p className="rd-apnote">Für Nebenprojekte: Heute bietet jeden Tag eine freie Stunde an, bevor der Rest verplant wird.</p>
      </section>

      {err && (
        <p className="rd-apnote" role="alert" style={{ color: "var(--red)" }}>
          {err}
        </p>
      )}

      <div className="rd-row" style={{ gap: "var(--s4)", paddingTop: "var(--s3)", borderTop: "1px solid var(--hair)" }}>
        <button type="button" className="rd-qlink" data-looks-open onClick={onLooks}>
          Aussehen …
        </button>
        <span className="rd-sp" />
        <button type="button" className="rd-qlink" onClick={() => void run(send("PATCH", url, { label: null, color: null }))}>
          Zurücksetzen
        </button>
      </div>
    </div>
  );
}
