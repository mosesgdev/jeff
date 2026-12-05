// Redesign component set (features.redesign): the Bauteile of design/redesign/jeff-app-mockup.html v16 as
// React components. Styles in components.css, tokens in tokens.css. Every class is prefixed rd- and lives
// under the .rd root, so nothing here touches the current app.
import { useEffect, useLayoutEffect, useRef, useState, type ButtonHTMLAttributes, type CSSProperties, type FormEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { JAV } from "./jeffAvatar.ts";
import { LOGO_NAME, LOGO_SVG } from "./logos.ts";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ---------- icons (16px grid, 1.5 stroke) ---------- */
export const ICON = {
  rail: '<rect x="2" y="3" width="12" height="10" rx="2.2"/><path d="M6.3 3v10"/>',
  inbox: '<path d="M2.5 9.5h3l1 1.5h3l1-1.5h3"/><path d="M4.2 3.5h7.6l1.7 6v3.5h-11V9.5z"/>',
  buzz: '<path d="M3 4h10a.5.5 0 0 1 .5.5v6a.5.5 0 0 1-.5.5H7.2L4.5 13v-2H3a.5.5 0 0 1-.5-.5v-6A.5.5 0 0 1 3 4z"/>',
  mail: '<rect x="2.5" y="4" width="11" height="8" rx="1.5"/><path d="M3 5l5 3.8L13 5"/>',
  wa: '<path d="M8 2.8a5.2 5.2 0 0 0-4.6 7.6L2.8 13.2l2.9-.7A5.2 5.2 0 1 0 8 2.8z"/><path d="M6.3 6.2c.3 1.6 1.6 2.9 3.4 3.4"/>',
  cal: '<rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.8h11M5.5 2v3M10.5 2v3"/>',
  web: '<circle cx="8" cy="8" r="5.5"/><path d="M2.5 8h11M8 2.5c1.6 1.6 2.3 3.5 2.3 5.5S9.6 11.9 8 13.5C6.4 11.9 5.7 10 5.7 8S6.4 4.1 8 2.5z"/>',
  plus: '<path d="M8 3.5v9M3.5 8h9"/>',
  mic: '<rect x="6" y="2" width="4" height="8" rx="2"/><path d="M3.5 7.5a4.5 4.5 0 0 0 9 0M8 12v2"/>',
  stop: '<rect x="4" y="4" width="8" height="8" rx="2" fill="currentColor" stroke="none"/>',
  up: '<path d="M8 12.5v-9M4.5 7L8 3.5 11.5 7"/>',
  right: '<path d="M6 4l4 4-4 4"/>',
  down: '<path d="M4 6l4 4 4-4"/>',
  left: '<path d="M10 4L6 8l4 4"/>',
  term: '<rect x="2.5" y="3" width="11" height="10" rx="2"/><path d="M5 6.5l2 1.5-2 1.5M8.5 10h2.5"/>',
  files: '<path d="M4 2.5h5l3 3v8H4z"/><path d="M9 2.5v3h3"/>',
  check: '<path d="M3.5 8.5l3 3 6-7"/>',
  x: '<path d="M4.5 4.5l7 7M11.5 4.5l-7 7"/>',
  doc: '<path d="M4.5 2.5h7v11h-7z"/><path d="M6.5 5.5h3M6.5 8h3M6.5 10.5h2"/>',
  test: '<path d="M3.5 8.5l2.5 2.5 6.5-6.5"/><circle cx="8" cy="8" r="6"/>',
  palette: '<circle cx="8" cy="8" r="5.5"/><circle cx="6" cy="6.2" r=".8"/><circle cx="9.8" cy="6.2" r=".8"/><circle cx="5.5" cy="9.5" r=".8"/>',
  reload: '<path d="M12.5 8a4.5 4.5 0 1 1-1.3-3.2M12.5 3v2.5H10"/>',
  ticket: '<rect x="2.5" y="2.5" width="11" height="11" rx="3"/><path d="M5.5 8.2l1.8 1.8 3.4-3.6"/>',
  meet: '<circle cx="6" cy="6" r="2.2"/><path d="M2.5 13c.4-2.2 1.9-3.4 3.5-3.4s3.1 1.2 3.5 3.4"/><circle cx="11" cy="6.5" r="1.7"/><path d="M10.5 9.7c1.6 0 2.7 1 3 2.8"/>',
  bell: '<path d="M4.5 11V7.5a3.5 3.5 0 0 1 7 0V11l1 1.2h-9z"/><path d="M6.8 13.6a1.3 1.3 0 0 0 2.4 0"/>',
  talk: '<path d="M3 3.5h10a.8.8 0 0 1 .8.8v6a.8.8 0 0 1-.8.8H7l-3 2.4V11H3a.8.8 0 0 1-.8-.8v-6A.8.8 0 0 1 3 3.5z"/>',
  tup: '<path d="M5 7.2V13H3.2a.7.7 0 0 1-.7-.7V7.9a.7.7 0 0 1 .7-.7z"/><path d="M5 7.2l2.3-4.2c.9 0 1.6.8 1.4 1.7L8.4 6.5h3.5a1.2 1.2 0 0 1 1.2 1.4l-.8 4.1a1.2 1.2 0 0 1-1.2 1H5"/>',
  tdn: '<g transform="rotate(180 8 8)"><path d="M5 7.2V13H3.2a.7.7 0 0 1-.7-.7V7.9a.7.7 0 0 1 .7-.7z"/><path d="M5 7.2l2.3-4.2c.9 0 1.6.8 1.4 1.7L8.4 6.5h3.5a1.2 1.2 0 0 1 1.2 1.4l-.8 4.1a1.2 1.2 0 0 1-1.2 1H5"/></g>',
  reply: '<path d="M6.5 4L3 7.5 6.5 11"/><path d="M3.5 7.5h6a3.5 3.5 0 0 1 3.5 3.5v1"/>',
  play: '<path d="M5.8 3.8v8.4L12.3 8z"/>',
  branch: '<circle cx="5" cy="4" r="1.5"/><circle cx="5" cy="12" r="1.5"/><circle cx="11" cy="6" r="1.5"/><path d="M5 5.5v5M11 7.5c0 2-2 2.5-6 3"/>',
  calck: '<rect x="2.5" y="3.5" width="11" height="10" rx="2"/><path d="M2.5 6.8h11M5.6 9.9l1.6 1.5 3-3"/>',
  clip: '<path d="M10.5 5.5l-4 4a1.4 1.4 0 0 0 2 2l4.5-4.5a2.8 2.8 0 0 0-4-4L4.5 7.5a4.2 4.2 0 0 0 6 6"/>',
  ext: '<path d="M6 4h6v6M12 4l-7.5 7.5"/>',
  download: '<path d="M8 2.5v8M4.5 7L8 10.5 11.5 7M3 13h10"/>',
  search: '<circle cx="7" cy="7" r="4.5"/><path d="M10.5 10.5l3 3"/>',
  dots: '<circle cx="4" cy="8" r=".9" fill="currentColor"/><circle cx="8" cy="8" r=".9" fill="currentColor"/><circle cx="12" cy="8" r=".9" fill="currentColor"/>',
  gear: '<circle cx="8" cy="8" r="2"/><path d="M8 1.8v1.7M8 12.5v1.7M1.8 8h1.7M12.5 8h1.7M3.6 3.6l1.2 1.2M11.2 11.2l1.2 1.2M3.6 12.4l1.2-1.2M11.2 4.8l1.2-1.2"/>',
  pin: '<path d="M6 2.5h4l-.5 4 2 2v1h-7v-1l2-2z"/><path d="M8 9.5v4"/>',
  smile: '<circle cx="8" cy="8" r="5.5"/><path d="M5.8 9.6c.5.8 1.3 1.2 2.2 1.2s1.7-.4 2.2-1.2"/><circle cx="6.2" cy="6.6" r=".6" fill="currentColor"/><circle cx="9.8" cy="6.6" r=".6" fill="currentColor"/>',
  edit: '<path d="M10.5 3l2.5 2.5-7 7H3.5V10z"/>',
  trash: '<path d="M3.5 4.5h9M6.5 4.5V3h3v1.5M4.5 4.5l.6 8.5h5.8l.6-8.5"/>',
  archive: '<rect x="2.5" y="3" width="11" height="3" rx="1"/><path d="M3.5 6v6.5h9V6M6.5 8.5h3"/>',
  unread: '<rect x="2.5" y="4" width="11" height="8" rx="1.5"/><path d="M3 5l5 3.8L13 5"/><circle cx="12.5" cy="4" r="1.8" fill="currentColor" stroke="none"/>',
  grid: '<rect x="2.5" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="9" y="2.5" width="4.5" height="4.5" rx="1"/><rect x="2.5" y="9" width="4.5" height="4.5" rx="1"/><rect x="9" y="9" width="4.5" height="4.5" rx="1"/>',
} as const;
export type IconName = keyof typeof ICON;

export function Icon({ name, size = 16, stroke = 1.5, style }: { name: IconName; size?: number; stroke?: number; style?: CSSProperties }) {
  return (
    <svg
      className="rd-ico"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={stroke}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      style={style}
      dangerouslySetInnerHTML={{ __html: ICON[name] }}
    />
  );
}

/* ---------- buttons ---------- */
type BtnProps = ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "quiet" | "blue"; size?: "md" | "sm"; icon?: IconName; tip?: string };
export function Button({ variant = "secondary", size = "md", icon, tip, className, children, type = "button", ...rest }: BtnProps) {
  const v = variant === "primary" ? "p" : variant === "quiet" ? "q" : variant === "blue" ? "blue" : "";
  return (
    <button type={type} className={cx("rd-btn", v, size === "sm" && "sm", className)} data-tip={tip} {...rest}>
      {icon && <Icon name={icon} size={14} />}
      {children}
    </button>
  );
}

export function IconButton({ icon, label, on, size = 14, round, className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { icon: IconName | ReactNode; label: string; on?: boolean; size?: number; round?: boolean }) {
  return (
    <button type={type} className={cx("rd-ib", on && "on", round && "round", className)} aria-label={label} data-tip={label} aria-pressed={on === undefined ? undefined : on} {...rest}>
      {typeof icon === "string" ? <Icon name={icon as IconName} size={size} /> : icon}
    </button>
  );
}

export function Chip({ on, className, children, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { on?: boolean }) {
  return (
    <button type={type} className={cx("rd-chip", on && "on", className)} aria-pressed={on === undefined ? undefined : on} {...rest}>
      {children}
    </button>
  );
}

/** Read-only label: an area with its colour dot, a source, a model (mono). Clickable when onClick is given. */
export function Tag({ color, mono, onClick, title, children }: { color?: string; mono?: boolean; onClick?: () => void; title?: string; children: ReactNode }) {
  const inner = (
    <>
      {color && <i style={{ background: color }} />}
      {children}
    </>
  );
  return onClick ? (
    <button type="button" className={cx("rd-tag", mono && "mono")} onClick={onClick} data-tip={title}>
      {inner}
    </button>
  ) : (
    <span className={cx("rd-tag", mono && "mono")} title={title}>
      {inner}
    </span>
  );
}

export function Field({ className, ...rest }: InputHTMLAttributes<HTMLInputElement>) {
  return <input className={cx("rd-fld", className)} {...rest} />;
}

/* ---------- small things ---------- */
export const Dot = ({ kind, style }: { kind?: "g" | "b" | "r"; style?: CSSProperties }) => <span className={cx("rd-dot", kind)} style={style} />;
export const WorkDot = ({ color }: { color?: string }) => <span className="rd-wdot" style={color ? ({ "--c": color } as CSSProperties) : undefined} />;
export const Kbd = ({ children }: { children: ReactNode }) => <span className="rd-kbd">{children}</span>;
export const Swatch = ({ color, size = 16, children }: { color: string; size?: 16 | 12 | 10; children?: ReactNode }) => (
  <span className={cx("rd-swq", size === 12 && "s12", size === 10 && "s10")} style={{ background: color }}>
    {children}
  </span>
);
/** The user's own face: their Buzz profile picture through the server (config user.buzz). */
export const ME_PICTURE = "/api/user/avatar";
/** A picture, or the initial when there is none or it fails to load. `me` shows the user's own face. */
export function Face({ name, src }: { name: string; src?: string }) {
  // A failed load is tried again (5 s, 20 s, 1 min, 3 min): right after a deploy the server may not
  // have the picture yet, and one miss must not leave the initial standing until the next reload.
  const [fails, setFails] = useState(0);
  const [down, setDown] = useState(false);
  useEffect(() => (setFails(0), setDown(false)), [src]);
  useEffect(() => {
    if (!down || fails > 4) return;
    const t = setTimeout(() => setDown(false), [5, 20, 60, 180][fails - 1] * 1000);
    return () => clearTimeout(t);
  }, [down, fails]);
  if (!src || down) return <>{(name.trim()[0] ?? "?").toUpperCase()}</>;
  const url = fails ? `${src}${src.includes("?") ? "&" : "?"}r=${fails}` : src;
  return <img src={url} alt="" onError={() => (setFails((f) => f + 1), setDown(true))} />;
}
export function Avatar({ name, src, me, size = 28 }: { name: string; src?: string; me?: boolean; size?: 28 | 26 | 20 }) {
  return (
    <span className={cx("rd-av", size === 20 && "s20", size === 26 && "s26")} aria-hidden="true">
      <Face name={name} src={src ?? (me ? ME_PICTURE : undefined)} />
    </span>
  );
}
export function LinkButton({ children, className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} className={cx("rd-link", className)} {...rest}>
      {children}
    </button>
  );
}
export function Switch({ on, onChange, label, className }: { on: boolean; onChange?: (v: boolean) => void; label?: ReactNode; className?: string }) {
  if (!label) return <span className={cx("rd-sw", on && "on", className)} />;
  return (
    <button type="button" role="switch" aria-checked={on} className={cx("rd-swrow", className)} onClick={() => onChange?.(!on)}>
      <span className="rd-sp" style={{ textAlign: "left" }}>
        {label}
      </span>
      <span className={cx("rd-sw", on && "on")} />
    </button>
  );
}
export function Segmented<T extends string>({ value, options, onChange, label }: { value: T; options: [T, string][]; onChange: (v: T) => void; label?: string }) {
  return (
    <div className="rd-seg" role="radiogroup" aria-label={label}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="radio" aria-checked={v === value} className={v === value ? "on" : undefined} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
export function Tabs<T extends string>({ value, options, onChange, style }: { value: T; options: [T, string][]; onChange: (v: T) => void; style?: CSSProperties }) {
  return (
    <div className="rd-tabs" role="tablist" style={style}>
      {options.map(([v, l]) => (
        <button key={v} type="button" role="tab" aria-selected={v === value} className={v === value ? "on" : undefined} onClick={() => onChange(v)}>
          {l}
        </button>
      ))}
    </div>
  );
}
export const Range = (p: InputHTMLAttributes<HTMLInputElement>) => <input type="range" className="rd-rng" {...p} />;

/** Two icons in the DOM, cross-faded (blur + scale) when `on` flips. */
export function IconSwap({ on, a, b }: { on: boolean; a: ReactNode; b: ReactNode }) {
  return (
    <span className={cx("rd-isw", on && "on")}>
      <span>{a}</span>
      <span>{b}</span>
    </span>
  );
}

/* ---------- logos of the layer underneath ---------- */
let logoSeq = 0;
export function Logo({ k, grey, size = 20 }: { k: string; grey?: boolean; size?: 20 | 18 }) {
  const uid = useRef("u" + ++logoSeq).current;
  const name = LOGO_NAME[k] ?? k;
  if (k === "jeff")
    return (
      <span className={cx("rd-lg", "jeff", grey && "gs", size === 18 && "s18")} data-tip={name} aria-label={name} role="img">
        <JeffStatic size={16} />
      </span>
    );
  const svg = LOGO_SVG[k];
  if (!svg)
    return (
      <span className={cx("rd-lg", grey && "gs", size === 18 && "s18")} data-tip={name} aria-label={name} role="img" style={{ fontSize: 10, fontWeight: 600, color: "var(--ink3)" }}>
        {name[0]}
      </span>
    );
  return <span className={cx("rd-lg", grey && "gs", size === 18 && "s18")} data-tip={name} aria-label={name} role="img" dangerouslySetInnerHTML={{ __html: svg.replace(/bee-mask|gcclip/g, (m) => m + uid) }} />;
}

/* ---------- Jeff ---------- */
export function JeffStatic({ size }: { size: number }) {
  return (
    <svg className="rd-jst" width={size} height={size} viewBox="0 0 20 20" aria-hidden="true">
      <circle cx="10" cy="13" r="6" fill="currentColor" />
      <rect x="7.2" y="10.7" width="1.9" height="3.8" rx=".95" fill="var(--jbg)" />
      <rect x="10.9" y="10.7" width="1.9" height="3.8" rx=".95" fill="var(--jbg)" />
      <path d="M6.2 7.3C3.4 7.4 2.5 4 5 3.5 5.4 1.6 8.1 1.2 9.3 2.4 10.4 1.1 13.4 1.4 13.9 3.3 16.5 3.5 17 6.9 13.8 7.3Z" fill="var(--jbg)" stroke="currentColor" strokeWidth="1.1" strokeLinejoin="round" />
      <rect x="6.2" y="6.6" width="7.6" height="1.9" rx=".6" fill="var(--jbg)" stroke="currentColor" strokeWidth="1.1" />
    </svg>
  );
}
export type JeffMode = "idle" | "work" | "need" | "done";
/** The 3D Jeff. `k` names one figure (its pose survives re-renders), `frozen` paints it once without motion
 *  (older Jeff messages in a thread), `badge` shows the blue "needs you" dot in need mode. */
export function JeffAvatar({ k, size, mode = "idle", frozen, badge, style }: { k: string; size: number; mode?: JeffMode; frozen?: boolean; badge?: boolean; style?: CSSProperties }) {
  useLayoutEffect(() => {
    JAV.req();
  });
  useEffect(() => () => JAV.req(), []);
  return (
    <span className="rd-jav" data-jk={k} data-jm={mode} data-sz={size} data-jf={frozen ? "1" : undefined} style={{ width: size, height: size, ...style }}>
      <JeffStatic size={size} />
      {badge && mode === "need" && <span className="rd-jbd" />}
    </span>
  );
}

/* ---------- voice input ---------- */
type Rec = { stop: () => void; abort: () => void };
/** Dictation through the browser's speech recognition (de-DE). Where there is none, says so instead. */
export function useDictation(onText: (t: string) => void) {
  const [rec, setRec] = useState<{ t0: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const r = useRef<Rec | null>(null);
  const got = useRef("");
  const start = () => {
    const SR = (window as any).SpeechRecognition ?? (window as any).webkitSpeechRecognition;
    setNote(null);
    if (!SR) {
      setNote("Diktieren geht in diesem Fenster nicht.");
      return;
    }
    try {
      const s = new SR();
      s.lang = "de-DE";
      s.interimResults = false;
      s.continuous = true;
      got.current = "";
      s.onresult = (e: any) => {
        for (let i = e.resultIndex; i < e.results.length; i++) if (e.results[i].isFinal) got.current += (got.current ? " " : "") + e.results[i][0].transcript.trim();
      };
      s.onerror = (e: any) => {
        setNote(e?.error === "not-allowed" ? "Kein Zugriff auf das Mikrofon." : "Diktieren hat nicht geklappt.");
        setRec(null);
      };
      s.onend = () => {
        if (got.current) onText(got.current);
        got.current = "";
        setRec(null);
      };
      s.start();
      r.current = s;
      setRec({ t0: Date.now() });
    } catch {
      setNote("Diktieren hat nicht geklappt.");
    }
  };
  const stop = (keep: boolean) => {
    if (!r.current) return setRec(null);
    if (keep) r.current.stop();
    else {
      got.current = "";
      r.current.abort();
    }
    r.current = null;
  };
  useEffect(() => () => r.current?.abort(), []);
  useEffect(() => {
    if (!note) return;
    const t = setTimeout(() => setNote(null), 4000);
    return () => clearTimeout(t);
  }, [note]);
  return { rec, note, start, stop };
}

function RecTime({ t0 }: { t0: number }) {
  const [, tick] = useState(0);
  useEffect(() => {
    const i = setInterval(() => tick((n) => n + 1), 250);
    return () => clearInterval(i);
  }, []);
  const n = Math.floor((Date.now() - t0) / 1000);
  return (
    <span className="rd-num" style={{ color: "var(--ink3)" }}>
      {Math.floor(n / 60)}:{String(n % 60).padStart(2, "0")}
    </span>
  );
}

/** Every composer: field, voice input, send. Same shape everywhere (40 high, radius 20). */
export function Composer({
  placeholder,
  value,
  onChange,
  onSend,
  lift,
  attach,
  chip,
  meta,
  multiline,
  autoFocus,
  disabled,
  label,
  style,
  className,
  pillClass,
  above,
  onFiles,
  canSend,
  stop,
}: {
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  onSend: (v: string) => void;
  lift?: boolean;
  attach?: () => void;
  chip?: string;
  meta?: ReactNode;
  multiline?: boolean;
  autoFocus?: boolean;
  disabled?: boolean;
  label?: string;
  style?: CSSProperties;
  className?: string;
  pillClass?: string;
  /** Shown above the field inside the composer (attachment chips). */
  above?: ReactNode;
  /** Files pasted or dropped onto the composer. */
  onFiles?: (files: File[]) => void;
  /** Send with an empty field (attachments only). */
  canSend?: boolean;
  /** While the agent works and the field is empty: the send button stops it. */
  stop?: () => void;
}) {
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const valRef = useRef(value);
  valRef.current = value;
  const dict = useDictation((t) => {
    const v = valRef.current.trim();
    onChange((v ? v + " " : "") + t);
    requestAnimationFrame(() => ref.current?.focus());
  });
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (dict.rec) dict.stop(true);
    const v = value.trim();
    if (stop && !v && !canSend) return stop();
    if ((!v && !canSend) || disabled) return;
    onSend(v);
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && dict.rec) {
      e.preventDefault();
      e.stopPropagation();
      dict.stop(false);
    } else if (multiline && e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault();
      submit();
    }
  };
  const common = {
    ref,
    value,
    placeholder,
    "aria-label": label ?? placeholder,
    autoFocus,
    autoComplete: "off",
    onChange: (e: any) => onChange(e.target.value),
    onKeyDown: onKey,
    onPaste: onFiles
      ? (e: React.ClipboardEvent) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) (e.preventDefault(), onFiles(files));
        }
      : undefined,
  };
  const stopping = !!stop && !value.trim() && !canSend;
  return (
    <form
      className={cx("rd-cw", className)}
      style={style}
      onSubmit={submit}
      onDragOver={onFiles ? (e) => e.preventDefault() : undefined}
      onDrop={onFiles ? (e) => (e.preventDefault(), e.dataTransfer.files.length && onFiles(Array.from(e.dataTransfer.files))) : undefined}
    >
      {above}
      <div className={cx("rd-pill", lift && "lift", dict.rec && "rec", pillClass)}>
        {attach && <IconButton icon="plus" label="Anhängen" round onClick={attach} />}
        {dict.rec ? (
          <span className="rd-vrec" role="status">
            <span className="rd-vmeter" aria-hidden="true">
              <i />
              <i />
              <i />
              <i />
              <i />
            </span>
            <RecTime t0={dict.rec.t0} />
          </span>
        ) : multiline ? (
          <textarea rows={1} {...common} />
        ) : (
          <input {...common} />
        )}
        {chip && !dict.rec && <span className="rd-tag mono">{chip}</span>}
        <button type="button" className="rd-mic" aria-label={dict.rec ? "Aufnahme beenden" : "Diktieren"} data-tip={dict.rec ? "Aufnahme beenden" : "Diktieren"} onClick={() => (dict.rec ? dict.stop(true) : dict.start())}>
          <IconSwap on={!!dict.rec} a={<Icon name="stop" size={14} />} b={<Icon name="mic" size={14} />} />
        </button>
        <button type="submit" className="rd-send" aria-label={stopping ? "Stoppen" : "Senden"} data-tip={stopping ? "Stoppen" : undefined} disabled={disabled}>
          {stopping ? <Icon name="stop" size={12} /> : <Icon name="up" size={14} stroke={1.8} />}
        </button>
      </div>
      {(dict.note || meta) && <div className="rd-meta">{dict.note ?? meta}</div>}
    </form>
  );
}

/* ---------- menu ---------- */
export function Menu({ children, style, className, label }: { children: ReactNode; style?: CSSProperties; className?: string; label?: string }) {
  return (
    <div className={cx("rd-pop", "rd-menu", className)} role="menu" aria-label={label} style={style}>
      {children}
    </div>
  );
}
export function MenuItem({ children, className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement>) {
  return (
    <button type={type} role="menuitem" className={cx("rd-mi", className)} {...rest}>
      {children}
    </button>
  );
}

/** Closes a popover on outside pointer-down and on Escape. */
export function useDismiss(open: boolean, close: () => void, ref: React.RefObject<HTMLElement | null>) {
  useEffect(() => {
    if (!open) return;
    const down = (e: PointerEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) close();
    };
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") close();
    };
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", key);
    return () => {
      document.removeEventListener("pointerdown", down, true);
      document.removeEventListener("keydown", key);
    };
  }, [open]);
}

/* ---------- card ---------- */
export function Card({ children, className, id, style, done }: { children: ReactNode; className?: string; id?: string; style?: CSSProperties; done?: boolean }) {
  return (
    <article className={cx("rd-card", done && "done", className)} id={id} style={style}>
      {children}
    </article>
  );
}
export const CardHead = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
  <header className="rd-card-h" style={style}>
    {children}
  </header>
);
export const CardBody = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
  <div className="rd-card-b" style={style}>
    {children}
  </div>
);
export const CardFoot = ({ children, style }: { children: ReactNode; style?: CSSProperties }) => (
  <footer className="rd-card-f" style={style}>
    {children}
  </footer>
);

/* ---------- row ---------- */
export function Row({ icon, title, line, on, done, onClick, isStatic, className, right }: { icon?: ReactNode; title: ReactNode; line?: ReactNode; on?: boolean; done?: boolean; onClick?: () => void; isStatic?: boolean; className?: string; right?: ReactNode }) {
  const body = (
    <>
      {icon && <span className="eic">{icon}</span>}
      <span className="rd-col rd-sp" style={{ gap: 2 }}>
        <span className="et">{title}</span>
        {line}
      </span>
      {right}
    </>
  );
  if (isStatic) return <div className={cx("rd-er", "static", on && "on", done && "done", className)}>{body}</div>;
  return (
    <button type="button" className={cx("rd-er", on && "on", done && "done", className)} onClick={onClick} aria-current={on ? "true" : undefined}>
      {body}
    </button>
  );
}
/** The area line under a row: colour dot, area name, the place inside it. */
export const AreaLine = ({ color, children }: { color?: string; children: ReactNode }) => (
  <span className="rd-ebl">
    {color && <i style={{ background: color }} />}
    {children}
  </span>
);

/* ---------- toast ---------- */
export function Toast({ children, action, onAction, bar, float, out, style }: { children: ReactNode; action?: string; onAction?: () => void; bar?: boolean; float?: boolean; out?: boolean; style?: CSSProperties }) {
  return (
    <div className={cx("rd-toast", float && "float", out && "out")} role="status" style={style}>
      <span>{children}</span>
      {action && (
        <button type="button" onClick={onAction}>
          {action}
        </button>
      )}
      {bar && <span className="rd-tbar" />}
    </div>
  );
}

/* ---------- tooltip: one layer for every [data-tip], clamped to the viewport ---------- */
export function Tooltips() {
  const [tip, setTip] = useState<{ text: string; x: number; y: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const pos = useRef<{ el: Element; r: DOMRect } | null>(null);
  useEffect(() => {
    let tm = 0;
    let cur: Element | null = null;
    const hide = () => {
      clearTimeout(tm);
      cur = null;
      setTip(null);
    };
    const over = (e: PointerEvent) => {
      if (e.pointerType === "touch") return;
      const el = (e.target as Element)?.closest?.(".rd [data-tip]");
      if (!el || el === cur || el.getAttribute("aria-expanded") === "true") return;
      hide();
      cur = el;
      tm = window.setTimeout(() => {
        if (!cur || !cur.isConnected) return;
        const text = cur.getAttribute("data-tip");
        if (!text) return;
        const r = cur.getBoundingClientRect();
        pos.current = { el: cur, r };
        setTip({ text, x: r.left + r.width / 2, y: r.bottom + 6 });
      }, 150);
    };
    const out = (e: PointerEvent) => {
      if (cur && !cur.contains(e.relatedTarget as Node)) hide();
    };
    document.addEventListener("pointerover", over);
    document.addEventListener("pointerout", out);
    for (const t of ["pointerdown", "scroll", "keydown"]) document.addEventListener(t, hide, true);
    return () => {
      document.removeEventListener("pointerover", over);
      document.removeEventListener("pointerout", out);
      for (const t of ["pointerdown", "scroll", "keydown"]) document.removeEventListener(t, hide, true);
    };
  }, []);
  useLayoutEffect(() => {
    const el = ref.current;
    const p = pos.current;
    if (!el || !tip || !p) return;
    const w = el.offsetWidth;
    const h = el.offsetHeight;
    const W = innerWidth;
    const H = innerHeight;
    let x = p.r.left + p.r.width / 2 - w / 2;
    if (x + w > W - 8) x = Math.min(p.r.right, W - 8) - w;
    if (x < 8) x = 8;
    let y = p.r.bottom + 6;
    if (y + h > H - 8) y = p.r.top - 6 - h;
    el.style.left = x + "px";
    el.style.top = y + "px";
  }, [tip]);
  if (!tip) return null;
  return (
    <div ref={ref} className="rd-tt" role="tooltip" style={{ left: tip.x, top: tip.y }}>
      {tip.text}
    </div>
  );
}

export { cx };
