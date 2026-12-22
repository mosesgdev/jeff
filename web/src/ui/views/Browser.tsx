// Jeff's browser page. The page draws the chrome (tabs, address, back/forward); the real pages are
// Chromium WebContentsViews the Electron shell places exactly over the empty area below, which this
// page reports with setBounds. In a plain browser tab (no shell) there is nothing to embed: say so.
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { post, shell, type BrowserTab } from "../../lib/api.ts";
import { onLive } from "../../lib/live.ts";
import { Icon, IconButton, OnePasswordLogo, cx } from "../ui.tsx";
import { followBox, usePaneCover } from "../nativeView.ts";
import { openOnePassword, useOnePassword } from "./onePassword.ts";

type State = { active: number | null; tabs: BrowserTab[] };

/** The agent's browser commands (server → live stream → here → shell → result back). Runs while the app is open. */
export function useBrowserAgent() {
  useEffect(() => {
    const sh = shell();
    if (!sh) return;
    return onLive("browser.cmd", async (e) => {
      let result: unknown;
      try {
        result = await sh.browser.agent(e.action, e.args);
      } catch (err) {
        result = { ok: false, error: String((err as Error)?.message ?? err) };
      }
      post("/api/browser/result", { id: e.id, result }).catch(() => {});
    });
  }, []);
}

export function BrowserPage({ onNotice }: { onNotice: (t: string) => void }) {
  const sh = shell();
  const onePw = useOnePassword(sh);
  const [st, setSt] = useState<State>({ active: null, tabs: [] });
  const [url, setUrl] = useState("");
  const [editing, setEditing] = useState(false);
  const stage = useRef<HTMLDivElement>(null);
  const cur = st.tabs.find((t) => t.id === st.active) ?? null;
  // An app overlay over the page area: the view steps aside, a snapshot stands in (nativeView.ts).
  const resend = useRef<() => void>(() => {});
  const cov = usePaneCover(stage, cur?.id ?? null, () => resend.current());

  useEffect(() => {
    if (!sh) return;
    sh.browser.list().then((s) => setSt(s));
    const offs = [sh.browser.onState(setSt), sh.browser.onNotice((n) => onNotice(n.text))];
    return () => offs.forEach((f) => f());
  }, []);
  useEffect(() => {
    if (!editing) setUrl(cur?.url ?? "");
  }, [cur?.url, editing]);

  // Report where the page area is; hide the views when the page leaves.
  useLayoutEffect(() => {
    if (!sh || !stage.current) return;
    const el = stage.current;
    let last = "";
    const send = () => {
      const r = el.getBoundingClientRect();
      const b = cov.coverRef.current ? null : { x: Math.round(r.left), y: Math.round(r.top), width: Math.round(r.width), height: Math.round(r.height) };
      const k = JSON.stringify(b);
      if (k === last) return;
      last = k;
      sh.browser.setBounds(b);
    };
    send();
    resend.current = send;
    const stop = followBox(el, send);
    return () => {
      stop();
      resend.current = () => {};
      sh.browser.setBounds(null);
    };
  }, [!!sh, st.tabs.length > 0]);

  if (!sh)
    return (
      <div className="rd-empty">
        <p>Der Browser läuft in der Jeff-App. Hier im normalen Browser-Tab gibt es ihn nicht.</p>
      </div>
    );

  const go = (e: React.FormEvent) => {
    e.preventDefault();
    const u = url.trim();
    if (!u) return;
    setEditing(false);
    if (cur) sh.browser.navigate(cur.id, u);
    else sh.browser.open(u);
  };
  return (
    <div className="rd-browser">
      <div className="rd-btabs" role="tablist" aria-label="Tabs">
        {st.tabs.map((t) => (
          <div key={t.id} className={cx("rd-btab", t.id === st.active && "on")} role="tab" aria-selected={t.id === st.active}>
            <button type="button" className="rd-btab-b" onClick={() => sh.browser.activate(t.id)} title={t.url}>
              {t.favicon ? <img src={t.favicon} alt="" width={14} height={14} /> : <Icon name="web" size={14} />}
              <span className="rd-tr">{t.loading ? "Lädt …" : t.title || t.url}</span>
            </button>
            <button type="button" className="rd-btab-x" aria-label="Tab schließen" onClick={() => sh.browser.close(t.id)}>
              <Icon name="x" size={11} />
            </button>
          </div>
        ))}
        <IconButton icon="plus" label="Neuer Tab" onClick={() => sh.browser.open("https://www.google.com/")} />
      </div>
      <form className="rd-row rd-bbar" onSubmit={go}>
        <IconButton icon="left" label="Zurück" disabled={!cur?.canBack} onClick={() => cur && sh.browser.back(cur.id)} />
        <IconButton icon="right" label="Vor" disabled={!cur?.canForward} onClick={() => cur && sh.browser.forward(cur.id)} />
        <IconButton icon="reload" label="Neu laden" disabled={!cur} onClick={() => cur && sh.browser.reload(cur.id)} />
        <label className="rd-url rd-mono rd-sp">
          <Icon name="web" size={12} />
          <input value={url} onFocus={(e) => (setEditing(true), e.currentTarget.select())} onBlur={() => setEditing(false)} onChange={(e) => setUrl(e.target.value)} placeholder="Adresse oder Suche" aria-label="Adresse" spellCheck={false} />
        </label>
        {onePw && <IconButton icon={<OnePasswordLogo />} label="1Password" aria-haspopup="dialog" onClick={openOnePassword(sh)} />}
      </form>
      <div ref={stage} className="rd-bstage">
        {cov.shot && <img className="rd-bstage-cover" src={cov.shot} alt="" />}
        {!st.tabs.length && (
          <div className="rd-empty">
            <p>Kein Tab offen. Gib oben eine Adresse ein.</p>
          </div>
        )}
      </div>
    </div>
  );
}
