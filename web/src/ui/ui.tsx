// Redesign component set (features.redesign): the Bauteile of design/redesign/jeff-app-mockup.html v16 as
// React components. Styles in components.css, tokens in tokens.css. Every class is prefixed rd- and lives
// under the .rd root, so nothing here touches the current app.
import { noteSpoken } from "../lib/voice.ts";
import { shortDate } from "../lib/dates.ts";
import jeffStillLight from "./jeff-still-light.png";
import jeffStillDark from "./jeff-still-dark.png";
import { useCallback, useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore, type ButtonHTMLAttributes, type CSSProperties, type FormEvent, type InputHTMLAttributes, type KeyboardEvent, type ReactNode, type Ref } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { createPortal } from "react-dom";
import {
  SmilePlusIcon,
  Add01Icon, Remove01Icon, CenterFocusIcon, Folder01Icon, BulbIcon, CheckListIcon, TickDouble02Icon, AudioWave01Icon, ClipboardIcon, MessageAdd01Icon, CursorRectangleSelection01Icon, Archive01Icon, ArrowDown01Icon, ArrowDown02Icon, ArrowLeft01Icon, ArrowRight01Icon, ArrowUp02Icon, BubbleChatIcon, Calendar01Icon,
  CalendarCheckIn01Icon, Cancel01Icon, CheckmarkCircle02Icon, Delete02Icon, Download01Icon, ExternalLinkIcon, File01Icon, GitBranchIcon,
  GlobeIcon, GridViewIcon, InboxIcon, InboxUnreadIcon, Mail01Icon, Message01Icon, Mic01Icon, MoreHorizontalIcon, Note01Icon,
  Notification01Icon, NotificationOff01Icon, PaintBoardIcon, PaperclipIcon, PencilEdit01Icon, PinIcon, PlayIcon, Bookmark02Icon, AlarmClockIcon, Undo02Icon, Refresh01Icon, ReplyIcon, Search01Icon,
  Settings01Icon, SidebarLeftIcon, SmileIcon, StopIcon, TerminalIcon, ThumbsDownIcon, ThumbsUpIcon, Tick02Icon, Ticket01Icon,
  UserMultipleIcon, WhatsappIcon, SidebarRightIcon, BrainIcon, Clock01Icon, MagicWand01Icon, UserGroupIcon,
  MailReplyAll01Icon, ArrowTurnForwardIcon, PencilEdit02Icon, SparklesIcon, Upload01Icon, Image01Icon, MicOff01Icon, Call02Icon, HelpCircleIcon, CancelCircleIcon, CircleIcon, HandIcon, AlertCircleIcon,
  ComputerScreenShareIcon, LaptopPhoneSyncIcon, Key01Icon, Maximize01Icon, Minimize01Icon, TextBoldIcon, TextFontIcon, HashtagIcon, InformationCircleIcon, Logout03Icon, LeftToRightListNumberIcon, CodeSquareIcon, LeftToRightBlockQuoteIcon, TextItalicIcon, TextStrikethroughIcon, Link01Icon, LeftToRightListBulletIcon, SourceCodeIcon,
} from "@hugeicons/core-free-icons";
import { clearShareNote, liveStreams, record, startLive, stopLive, toggleShare, useLive } from "../lib/gptlive.ts";
import { hovering } from "../lib/drag.ts";
import { composerOf, dropOffer, editQuote, isPick, offerSender, quotesFor, replyToOffer, removeQuote, setDraft, takeOffer, takeQuotes, offerOpen, useOffer, useQuotes, withQuotes, type Quote } from "../lib/quotes.ts";
import { clipToFile, shell, type ClipEntry, type ShellApi } from "../lib/api.ts";
import { JAV } from "./jeffAvatar.ts";
import { filterCommands, menuQuery, type SlashCommand } from "../lib/slash.ts";
import { keyFor } from "../lib/steer.ts";
import type { NeedKind } from "../lib/homeStatus.ts";
import { LOGO_NAME, LOGO_SVG } from "./logos.ts";
import { VoiceBeam, type VoiceBeamMotion } from "../vendor/voice-glow/index.js";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

/* ---------- icons: Hugeicons, Stroke Rounded (hugeicons.com, MIT), as in the earlier apps ----------
   One glyph per meaning. This map is the only place that imports from @hugeicons/core-free-icons. */
export const ICON = {
  rail: SidebarLeftIcon,
  inbox: InboxIcon,
  buzz: BubbleChatIcon,
  mail: Mail01Icon,
  wa: WhatsappIcon,
  cal: Calendar01Icon,
  folder: Folder01Icon,
  bulb: BulbIcon,
  tasks: CheckListIcon,
  checks: TickDouble02Icon,
  web: GlobeIcon,
  plus: Add01Icon,
  minus: Remove01Icon,
  mic: Mic01Icon,
  stop: StopIcon,
  up: ArrowUp02Icon,
  arrowDown: ArrowDown02Icon,
  right: ArrowRight01Icon,
  down: ArrowDown01Icon,
  left: ArrowLeft01Icon,
  term: TerminalIcon,
  files: File01Icon,
  check: Tick02Icon,
  x: Cancel01Icon,
  doc: Note01Icon,
  test: CheckmarkCircle02Icon,
  palette: PaintBoardIcon,
  reload: Refresh01Icon,
  ticket: Ticket01Icon,
  meet: UserMultipleIcon,
  bell: Notification01Icon,
  bellOff: NotificationOff01Icon,
  talk: Message01Icon,
  tup: ThumbsUpIcon,
  tdn: ThumbsDownIcon,
  reply: ReplyIcon,
  play: PlayIcon,
  branch: GitBranchIcon,
  calck: CalendarCheckIn01Icon,
  clip: PaperclipIcon,
  ext: ExternalLinkIcon,
  download: Download01Icon,
  search: Search01Icon,
  dots: MoreHorizontalIcon,
  gear: Settings01Icon,
  pin: PinIcon,
  bookmark: Bookmark02Icon,
  alarm: AlarmClockIcon,
  undo: Undo02Icon,
  smile: SmileIcon,
  smileplus: SmilePlusIcon,
  edit: PencilEdit01Icon,
  trash: Delete02Icon,
  archive: Archive01Icon,
  unread: InboxUnreadIcon,
  grid: GridViewIcon,
  side: SidebarRightIcon,
  focus: CenterFocusIcon,
  brain: BrainIcon,
  clock: Clock01Icon,
  wand: MagicWand01Icon,
  team: UserGroupIcon,
  replyAll: MailReplyAll01Icon,
  forward: ArrowTurnForwardIcon,
  compose: PencilEdit02Icon,
  spark: SparklesIcon,
  upload: Upload01Icon,
  image: Image01Icon,
  clipboard: ClipboardIcon,
  wave: AudioWave01Icon,
  micOff: MicOff01Icon,
  /** Sharing the screen in a GPT Live call. */
  share: ComputerScreenShareIcon,
  help: HelpCircleIcon,
  xCircle: CancelCircleIcon,
  /** Something broke (a failed session in the narrow list). */
  alert: AlertCircleIcon,
  circle: CircleIcon,
  hand: HandIcon,
  /** A plain handset; the hang-up button turns it down (135°). */
  phone: Call02Icon,
  quote: MessageAdd01Icon,
  /** Annotate mode in the browser pane: point at an element or drag out an area. */
  pick: CursorRectangleSelection01Icon,
  device: LaptopPhoneSyncIcon,
  key: Key01Icon,
  full: Maximize01Icon,
  unfull: Minimize01Icon,
  bold: TextBoldIcon,
  italic: TextItalicIcon,
  strike: TextStrikethroughIcon,
  link: Link01Icon,
  list: LeftToRightListBulletIcon,
  code: SourceCodeIcon,
  codeBlock: CodeSquareIcon,
  numbers: LeftToRightListNumberIcon,
  blockquote: LeftToRightBlockQuoteIcon,
  format: TextFontIcon,
  hash: HashtagIcon,
  info: InformationCircleIcon,
  leave: Logout03Icon,
} as const;
export type IconName = keyof typeof ICON;

export function Icon({ name, size = 16, stroke = 1.5, style }: { name: IconName; size?: number; stroke?: number; style?: CSSProperties }) {
  return <HugeiconsIcon className="rd-ico" icon={ICON[name]} size={size} strokeWidth={stroke} color="currentColor" aria-hidden="true" style={style} />;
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
export function Tag({ color, logo, logoFull, mono, onClick, title, children }: { color?: string; logo?: string | null; logoFull?: boolean; mono?: boolean; onClick?: () => void; title?: string; children: ReactNode }) {
  const inner = (
    <>
      {color && (logo ? <Swatch color={color} logo={logo} logoFull={logoFull} size={12} /> : <i style={{ background: color }} />)}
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

export function Field({ className, ...rest }: InputHTMLAttributes<HTMLInputElement> & { ref?: Ref<HTMLInputElement> }) {
  return <input className={cx("rd-fld", className)} {...rest} />;
}

/* ---------- small things ---------- */
export const Dot = ({ kind, style }: { kind?: "g" | "b" | "r" | "a"; style?: CSSProperties }) => <span className={cx("rd-dot", kind)} style={style} />;
/** The spinner's 8 dashes (r 4, 1.7 long, 1.44 apart, from 3 o'clock clockwise) as arcs: the same picture as a
 *  dashed circle, also where stroke-dasharray is not drawn (the Elyx canvas). */
const SPIN_D = "M9.000 5.000A4 4 0 0 1 8.644 6.649M7.828 7.828A4 4 0 0 1 6.411 8.743M5.000 9.000A4 4 0 0 1 3.351 8.644M2.172 7.828A4 4 0 0 1 1.257 6.411M1.000 5.000A4 4 0 0 1 1.356 3.351M2.172 2.172A4 4 0 0 1 3.589 1.257M5.000 1.000A4 4 0 0 1 6.649 1.356M7.828 2.172A4 4 0 0 1 8.743 3.589";
/** "Läuft": a small dashed ring that turns (pulses with reduced motion). Neutral ink by default; a session's
 *  status (StatusLabel, RowMark, the lists) colours it --st-run. Only on the session that itself works; with `label` the word sits beside it.
 *  `still`: the same ring standing still, where the session already turns elsewhere on screen (one spinner
 *  per session). */
export const Spinner = ({ size = 10, label, style, still }: { size?: number; label?: ReactNode; style?: CSSProperties; still?: boolean }) => (
  <span className={cx("rd-spin", label != null && "lbl", still && "still")} style={style} role={label == null ? "img" : undefined} aria-label={label == null ? "Läuft" : undefined}>
    <svg width={size} height={size} viewBox="0 0 10 10" aria-hidden>
      <path d={SPIN_D} fill="none" stroke="currentColor" strokeWidth={1.6} />
    </svg>
    {label != null && <span className="rd-spin-l">{label}</span>}
  </span>
);
/** A session's state as icon + word at the end of its row (like T3's "Done", and iOS's StatusLabel):
 *  readable at a glance. One colour per state (tokens.css --st-*): läuft blue, fertig green, braucht dich amber,
 *  fehlgeschlagen muted red, bereit neutral. */
export type RowState = "idle" | "running" | "waiting" | "replied" | "done" | "failed";
const NEED_WORD: Record<NeedKind, string> = { freigabe: "Freigabe", frage: "Frage", blockiert: "Blockiert", wartet: "Braucht dich" };
const STATUS: Record<RowState, { word: string; icon: IconName; cls: string }> = {
  running: { word: "Läuft", icon: "circle", cls: "run" },
  replied: { word: "Fertig", icon: "test", cls: "ok" },
  waiting: { word: "Braucht dich", icon: "help", cls: "need" },
  // One word for finished (Alex, 19 Dec): a closed session is "Fertig" with the same check; "Erledigt" is the action.
  done: { word: "Fertig", icon: "test", cls: "ok" },
  failed: { word: "Fehlgeschlagen", icon: "xCircle", cls: "err" },
  idle: { word: "Bereit", icon: "circle", cls: "" },
};
/** Status-Zeichen (after Diri's row marks): when a row's own status turns from "Läuft" into its result, the
 *  ring's dots gather into the centre (0.26 s) and the result's mark swells in (from 0.22 s, 0.30 s), 0.52 s in all,
 *  once. Only on a change this row saw happen, never when a list first appears; reduced motion shows the mark at once
 *  (components.css .rd-arrive). `useSettled` counts the changes, `Arrive` plays the last one around its mark. */
/** A result worth marking: Fertig (replied, done) or Fehlgeschlagen. "Bereit" just stops. */
export const isResult = (s: RowState) => s === "replied" || s === "done" || s === "failed";
export function useSettled(running: boolean) {
  const was = useRef(running);
  const [n, setN] = useState(0);
  useLayoutEffect(() => {
    if (was.current && !running) setN((x) => x + 1);
    was.current = running;
  }, [running]);
  return n;
}
// The spinner's 8 dashes (r 4 of 10) and its centre, as offsets from the middle of a 14px mark.
const ARRIVE_DOTS = [...Array.from({ length: 8 }, (_, i) => [Math.cos((i * Math.PI) / 4) * 4.8, Math.sin((i * Math.PI) / 4) * 4.8]), [0, 0]];
export function Arrive({ n, children }: { n: number; children: ReactNode }) {
  const [ended, setEnded] = useState(0);
  if (!n || ended === n) return <>{children}</>;
  return (
    <span key={n} className="rd-arrive" onAnimationEnd={(e) => e.target === e.currentTarget && setEnded(n)}>
      <span className="rd-arrive-m">{children}</span>
      <span className="rd-arrive-d" aria-hidden>
        {ARRIVE_DOTS.map(([x, y], i) => (
          <span key={i} style={{ "--dx": `${x.toFixed(2)}px`, "--dy": `${y.toFixed(2)}px` } as CSSProperties} />
        ))}
      </span>
    </span>
  );
}
/** `compact`: only the icon (the narrow list beside a session); the word is its tooltip and label. */
/** `need`: what the session waits for (lib/homeStatus.ts), which wins over its own state: a parent whose child
 *  waits, an answer with choices ("Frage"), a fresh failure ("Blockiert"). */
export function StatusLabel({ state, approval, compact, need }: { state: RowState; approval?: boolean; compact?: boolean; need?: NeedKind }) {
  const st = need ? STATUS.waiting : (STATUS[state] ?? STATUS.idle);
  const word = need ? NEED_WORD[need] : state === "waiting" && approval ? "Freigabe" : st.word;
  const hand = need ? need === "freigabe" : state === "waiting" && approval;
  const spins = state === "running" && !need;
  const settled = useSettled(spins);
  return (
    <span className={cx("rd-stl", st.cls, compact && "c")} title={word} role={compact ? "img" : undefined} aria-label={compact ? word : undefined}>
      {spins ? <Spinner size={12} /> : <Arrive n={need || !isResult(state) ? 0 : settled}><Icon name={hand ? "hand" : need === "blockiert" ? "xCircle" : st.icon} size={14} stroke={1.8} /></Arrive>}
      {!compact && word}
    </span>
  );
}
/** A status as its mark only (a session's narrow header): one shape per state, never colour or motion alone —
 *  the turning ring (Läuft; it pulses with reduced motion), a check (Fertig), the filled amber dot (braucht dich,
 *  Freigabe), a red "!" (Fehlgeschlagen), an open circle (Bereit). The word is its label and tooltip. */
export function StatusMark({ state, approval }: { state: RowState; approval?: boolean }) {
  const st = STATUS[state] ?? STATUS.idle;
  const word = state === "waiting" && approval ? "Freigabe" : st.word;
  const settled = useSettled(state === "running");
  return (
    <span className={cx("rd-stl", "c", st.cls)} role="img" aria-label={word} data-tip={word}>
      {state === "running" ? <Spinner size={12} /> : state === "waiting" ? <Dot kind="a" /> : <Arrive n={isResult(state) ? settled : 0}><Icon name={state === "failed" ? "alert" : st.icon} size={14} stroke={1.8} /></Arrive>}
    </span>
  );
}
/** The narrow list's status mark beside a session (DESIGN.md "Sessionliste schmal"): only what is not settled.
 *  Läuft = the turning ring, braucht dich (Frage, Freigabe, wartet, a waiting child) = the amber dot, failed
 *  (also a fresh failure, "Blockiert") = a red "!". Fertig and Bereit show nothing: the row is quiet.
 *  The word is its label and tooltip. Null when there is nothing to say. */
export function RowMark({ state, need }: { state: RowState; need?: NeedKind }) {
  const failed = need === "blockiert" || (!need && state === "failed");
  const waits = !failed && (!!need || state === "waiting");
  const runs = !failed && !waits && state === "running";
  const settled = useSettled(runs);
  if (!failed && !waits && !runs) return null;
  const word = failed ? "Fehlgeschlagen" : waits ? (need ? NEED_WORD[need] : "Braucht dich") : "Läuft";
  return (
    <span className={cx("rd-rmark", failed && "err", waits && "need")} role="img" aria-label={word} title={word}>
      {runs ? <Spinner size={12} /> : waits ? <Dot kind="a" /> : <Arrive n={settled}><Icon name="alert" size={14} stroke={1.8} /></Arrive>}
    </span>
  );
}
export const WorkDot = ({ color }: { color?: string }) => <span className="rd-wdot" style={color ? ({ "--c": color } as CSSProperties) : undefined} />;
export const Kbd = ({ children }: { children: ReactNode }) => <span className="rd-kbd">{children}</span>;
/** A Bereich's mark: its logo when it has one (set in the Bereich's settings), else its colour block. A
 *  logo that fails to load falls back to the colour. `round` for the collapsed rail (a circle in a circle). */
/** A Bereich's colour block or logo. `logoFull`: the logo is an app icon (opaque, square; the server says so),
 *  drawn edge to edge in the tile's shape instead of on the white plate. */
export function Swatch({ color, logo, logoFull, size = 16, round, children }: { color: string; logo?: string | null; logoFull?: boolean; size?: 24 | 22 | 20 | 18 | 16 | 12 | 10; round?: boolean; children?: ReactNode }) {
  const [bad, setBad] = useState<string | null>(null);
  const img = logo && bad !== logo ? logo : null;
  return (
    <span className={cx("rd-swq", size !== 16 && `s${size}`, img && "lg", img && logoFull && "full", round && "round")} style={img ? undefined : { background: color }}>
      {img && <img src={img} alt="" draggable={false} onError={() => setBad(img)} />}
      {children}
    </span>
  );
}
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

/** 1Password's own mark for the browser toolbars' 1Password button (DESIGN.md "Icons": real products keep their
 *  logos). Flat at toolbar size: blue ring, white disc, the dark keyhole bar. Decorative; the button carries the label. */
export function OnePasswordLogo({ size = 16 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" aria-hidden="true" focusable="false">
      <circle cx="12" cy="12" r="11" fill="#0572EC" />
      <circle cx="12" cy="12" r="8" fill="#fff" />
      <path d="M10.4 6.2h3.2v3.9l-.9.8.9.8v6.1h-3.2v-3.9l.9-.8-.9-.8z" fill="#1b2a3a" />
    </svg>
  );
}

/* ---------- Jeff ---------- */
/** Jeff, still: a picture of the real 3D figure (jeffAvatar.ts, white hat) in its resting pose, light and dark,
 *  rendered by scripts/jeff-still.ts. For small places (Spotlight rows, 16px marks) and as the 3D figure's stand-in
 *  until it draws. Never a hand-drawn mark (DESIGN.md "Jeff avatar"). */
export function JeffStatic({ size }: { size: number }) {
  return (
    <span className="rd-jst" style={{ width: size, height: size }} aria-hidden="true">
      <img className="l" src={jeffStillLight} alt="" width={size} height={size} draggable={false} />
      <img className="d" src={jeffStillDark} alt="" width={size} height={size} draggable={false} />
    </span>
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
/** Dictation: the mic records, mini1 writes it down locally (whisper.cpp, server/voice). Works in the Mac
 *  app and the browser alike (the browser's own speech recognition does not run in Electron). */
export function useDictation(onText: (t: string) => void) {
  const [rec, setRec] = useState<{ t0: number } | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const r = useRef<{ stop: (keep: boolean) => Promise<string> } | null>(null);
  const start = () => {
    setNote(null);
    setRec({ t0: Date.now() });
    record()
      .then((x) => (r.current = x))
      .catch(() => (setRec(null), setNote("Kein Zugriff auf das Mikrofon.")));
  };
  const stop = (keep: boolean) => {
    const x = r.current;
    r.current = null;
    setRec(null);
    if (!x) return;
    if (keep) setNote("Schreibt mit …");
    x.stop(keep).then(
      (t) => (setNote(null), noteSpoken(t), t.trim() && onText(t.trim())),
      (e: Error) => setNote(e.message || "Diktieren hat nicht geklappt."),
    );
  };
  useEffect(() => () => void r.current?.stop(false), []);
  useEffect(() => {
    if (!note || note === "Schreibt mit …") return;
    const t = setTimeout(() => setNote(null), 6000);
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

/** One row of a composer's slash menu (lib/slash.ts). */
export type { SlashCommand };

/** What was shown last, for as long as it fades out (its frame with it: the caller sets the class "out"). */
export function useLeaving<T>(now: T | null, ms = 150): { value: T | null; out: boolean } {
  const [held, setHeld] = useState(now);
  const last = useRef(now);
  if (now !== null) last.current = now;
  useEffect(() => {
    if (now !== null) return setHeld(now);
    const t = setTimeout(() => setHeld(null), ms);
    return () => clearTimeout(t);
  }, [now === null, ms]);
  return now !== null ? { value: now, out: false } : { value: held === null ? null : last.current, out: true };
}

const REF_ICON: Record<NonNullable<Quote["ref"]>["kind"], IconName> = { Session: "talk", Datei: "doc", Link: "link" };
/** The calm hint over a composer while something hovers that can be dropped: it lies over the pill (nothing moves)
 *  and fades with its frame; the words stay in it while it fades out. */
function DropHint({ text }: { text: string | null }) {
  const last = useRef("");
  if (text) last.current = text;
  return (
    <span className={cx("rd-cdrop", text && "on")} aria-hidden>
      {last.current}
    </span>
  );
}

/** Every composer: field, voice input, send. Same shape everywhere (40 high, radius 20). With pickers (`lead`,
 *  `tool`) it takes two rows: the field on top, below one toolbar in two groups (left: attach, clipboard, `lead`;
 *  right: `tool`, mic, send), never wrapping; send always sits bottom right. DESIGN.md "Composer". */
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
  sendAs,
  tool,
  lead,
  live,
  commands,
  variant,
  stack,
  avatar,
  token,
  onUntoken,
  onEscape,
  drop,
  quoteImages,
  mirror,
}: {
  placeholder: string;
  value: string;
  onChange: (v: string) => void;
  /** `quotes`: the quotes that went into `v` (their pictures are attached by a composer with `quoteImages`). */
  onSend: (v: string, quotes?: Quote[]) => void;
  /** The pictures of element and area quotes go along as attachments (session composers). */
  quoteImages?: boolean;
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
  /** The send button's own name and icon where a second composer stands right beside this one ("Jeff fragen" in Buzz). */
  sendAs?: { label: string; icon: IconName };
  /** A control inside the pill, before the mic (the Hermes/T3 switch): the toolbar's right group. */
  tool?: ReactNode;
  /** Pickers in the toolbar's left group, after attach (the project). They shrink first (ellipsis, then icon only). */
  lead?: ReactNode;
  /** GPT Live from this composer: what Alex says goes to Jeff through `ask` (lib/gptlive.ts); `origin` the session
   *  open beside it, whose context the call gets. */
  live?: Parameters<typeof startLive>[0];
  /** Slash commands of the session's harness: `/` at the start opens a menu over the field. Leave it out
   *  where there are none (Buzz, mail, WhatsApp, T3 without commands). */
  commands?: SlashCommand[] | null;
  /** Two rows even without pickers (the main composers: field on top, toolbar below, DESIGN.md "Composer"). */
  stack?: boolean;
  /** "inline": the compact pill inside a card (Steuern): no mic, no status line, optional avatar and token. */
  variant?: "inline";
  /** Inline only: who writes, left of the pill (28px). */
  avatar?: ReactNode;
  /** A prefilled addressee in front of the text ("@Jeff"), accent as text colour only. Backspace at the very start
   *  removes it as a whole (`onUntoken`); it is never part of `value`. */
  token?: string | null;
  onUntoken?: () => void;
  /** Something hovers over the drop area around the composer: what letting go does ("Als Verweis einfügen"), null
   *  while nothing does. Drawn over the pill, so nothing moves. Leave it out where nothing can be dropped. */
  drop?: string | null;
  /** Esc in the field (after the slash menu and dictation had theirs): close without losing the text. */
  onEscape?: () => void;
  /** The text drawn behind the (then transparent) field, the same characters styled (Buzz's chips and Markdown
   *  while typing). Every glyph must keep its width: only colours, backgrounds, strokes and lines. */
  mirror?: ReactNode;
}) {
  const inline = variant === "inline";
  const ref = useRef<HTMLTextAreaElement & HTMLInputElement>(null);
  const valRef = useRef(value);
  valRef.current = value;
  // Clipboard history (Mac app only): the button, ⌘⇧V, and Finder files on ⌘V go to the composer last focused.
  const me = useRef({});
  const clip = shell()?.clipboard;
  const [cid] = useState(() => Math.random().toString(36).slice(2, 9));
  const quotes = quotesFor(useQuotes(), cid);
  const liveNow = useLive();
  const liveHere = !!liveNow && liveOwner === cid;
  // Heute → "Sprechen" (views/Heute.tsx): the page opens Jeff's page, and the composer there starts GPT Live once.
  useEffect(() => {
    if (!live || liveNow) return;
    let want = false;
    try {
      want = sessionStorage.getItem("jeff.live.start") === "1";
      if (want) sessionStorage.removeItem("jeff.live.start");
    } catch {
      /* no storage: nothing to start */
    }
    if (want) ((liveOwner = cid), void startLive(live));
  }, [!!live]);
  const sendRef = useRef(onSend);
  sendRef.current = onSend;
  // The quote popover answers through this composer (quotes first, then the reply).
  const imgRef = useRef(!!quoteImages);
  imgRef.current = !!quoteImages;
  useEffect(() => offerSender(cid, (t) => {
    const qs = takeQuotes(cid);
    sendRef.current(withQuotes(t, qs, { images: imgRef.current }), qs);
  }), [cid]);
  const [clipOpen, setClipOpen] = useState(false);
  const [plusOpen, setPlusOpen] = useState(false);
  const plusRef = useRef<HTMLSpanElement>(null);
  useDismiss(plusOpen, () => setPlusOpen(false), plusRef);
  const insert = (t: string) => {
    const el = ref.current;
    const v = valRef.current;
    const a = el?.selectionStart ?? v.length;
    const b = el?.selectionEnd ?? v.length;
    onChange(v.slice(0, a) + t + v.slice(b));
    requestAnimationFrame(() => (el?.focus(), el?.setSelectionRange(a + t.length, a + t.length)));
  };
  const takeFiles = (files: File[]) => (onFiles ? onFiles(files) : insert(files.map((f) => f.name).join(" ")));
  const onFilesRef = useRef(takeFiles);
  onFilesRef.current = takeFiles;
  useEffect(() => {
    if (!clip) return;
    const mine = () => lastComposer === me.current;
    const offKey = shell()?.onKey((k) => k === "clipboard" && mine() && setClipOpen((o) => !o));
    const offPaste = clip.onPasteFiles(() => mine() && clip.pasteFiles().then((fs) => fs.length && onFilesRef.current(fs.map(clipToFile))));
    return () => (offKey?.(), offPaste());
  }, [clip]);
  const dict = useDictation((t) => {
    const v = valRef.current.trim();
    onChange((v ? v + " " : "") + t);
    requestAnimationFrame(() => ref.current?.focus());
  });
  // The slash menu: open while the field holds `/word` at its start; Esc closes it for that text.
  const slashQ = commands?.length ? menuQuery(value) : null;
  const [slashOff, setSlashOff] = useState<string | null>(null);
  const [slashAt, setSlashAt] = useState(0);
  const slashRows = slashQ !== null && slashOff !== value ? filterCommands(commands!, slashQ) : [];
  const slashOpen = slashRows.length > 0 && !dict.rec;
  const slashSel = Math.min(slashAt, slashRows.length - 1);
  useEffect(() => setSlashAt(0), [slashQ]);
  const pickSlash = (c: SlashCommand | undefined) => {
    if (!c) return;
    const t = `/${c.name} `;
    onChange(t);
    // Cursor to the end once React shows the text; not if Alex already typed on (that would move his cursor back).
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      if (el.value === t) el.setSelectionRange(t.length, t.length);
    });
  };
  const submit = (e?: FormEvent) => {
    e?.preventDefault();
    if (dict.rec) dict.stop(true);
    const v = value.trim();
    const quoted = quotes.length > 0;
    if (stop && !v && !canSend && !quoted) return stop();
    if ((!v && !canSend && !quoted) || disabled) return;
    const qs = quoted ? takeQuotes(cid) : [];
    onSend(withQuotes(v, qs, { images: !!quoteImages }), qs);
  };
  const onKey = (e: KeyboardEvent) => {
    if ((token || onEscape) && !slashOpen && !dict.rec) {
      const el = e.currentTarget as HTMLTextAreaElement;
      const k = keyFor({ key: e.key, shift: e.shiftKey, composing: e.nativeEvent.isComposing, atStart: el.selectionStart === 0 && el.selectionEnd === 0, token: !!token && !!onUntoken });
      if (k === "untoken") return (e.preventDefault(), onUntoken!());
      if (k === "close" && onEscape) return (e.preventDefault(), e.stopPropagation(), onEscape());
    }
    if (slashOpen && !e.nativeEvent.isComposing) {
      const n = slashRows.length;
      if (e.key === "ArrowDown" || e.key === "ArrowUp") {
        e.preventDefault();
        return setSlashAt((slashSel + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
      }
      // Enter takes the row, unless the field already holds exactly that command: then it sends.
      if ((e.key === "Enter" && !e.shiftKey && value.trim().toLowerCase() !== `/${slashRows[slashSel].name}`) || e.key === "Tab") {
        e.preventDefault();
        return pickSlash(slashRows[slashSel]);
      }
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        return setSlashOff(value);
      }
    }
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
    "aria-label": (token ? token + " " : "") + (label ?? placeholder),
    autoFocus,
    autoComplete: "off",
    onChange: (e: any) => onChange(e.target.value),
    onKeyDown: onKey,
    onFocus: () => (lastComposer = me.current),
    ...(slashOpen ? { "aria-controls": `${cid}-slash`, "aria-activedescendant": `${cid}-slash-${slashSel}`, "aria-autocomplete": "list" as const, "aria-expanded": true } : {}),
    onPaste: onFiles
      ? (e: React.ClipboardEvent) => {
          const files = Array.from(e.clipboardData.files);
          if (files.length) (e.preventDefault(), onFiles(files));
        }
      : undefined,
  };
  // The mirror sits exactly over the field: its box, padding and type copied, its scroll kept in step.
  const mirRef = useRef<HTMLDivElement>(null);
  const hasMirror = mirror !== undefined && multiline;
  useLayoutEffect(() => {
    const t = ref.current, m = mirRef.current;
    if (!hasMirror || !t || !m) return;
    const sync = () => {
      const cs = getComputedStyle(t);
      Object.assign(m.style, { top: t.offsetTop + "px", left: t.offsetLeft + "px", width: t.offsetWidth + "px", height: t.offsetHeight + "px", padding: cs.padding, font: cs.font, lineHeight: cs.lineHeight, letterSpacing: cs.letterSpacing, wordSpacing: cs.wordSpacing, tabSize: cs.tabSize });
      m.scrollTop = t.scrollTop;
    };
    sync();
    const ro = new ResizeObserver(sync);
    ro.observe(t);
    t.addEventListener("scroll", sync);
    return () => (ro.disconnect(), t.removeEventListener("scroll", sync));
  });
  const empty = !value.trim() && !canSend && !quotes.length;
  const stopping = !!stop && empty;
  const stacked = !inline && !!(lead || tool || stack);
  const barRef = useRef<HTMLDivElement>(null);
  useComposerFit(barRef, stacked);
  const left = (
    <>
      {/* In the Mac app attach and clipboard history are both ways to add something: one + with a small menu
          (the clipboard keeps ⌘⇧V). Without attach the clipboard keeps its own labelled button. */}
      {attach && clip ? (
        <span className="rd-plusw" ref={plusRef}>
          <IconButton icon="plus" label="Anhängen" round on={plusOpen || clipOpen} aria-haspopup="menu" aria-expanded={plusOpen} data-cliptoggle="" onClick={() => setPlusOpen((o) => !o)} />
          {plusOpen && (
            <Menu label="Anhängen" className="rd-plusmenu">
              <MenuItem onClick={() => (setPlusOpen(false), attach())}>
                <Icon name="upload" size={14} />
                <span className="rd-sp">Datei anhängen …</span>
              </MenuItem>
              <MenuItem onClick={() => (setPlusOpen(false), (lastComposer = me.current), setClipOpen(true))}>
                <Icon name="clipboard" size={14} />
                <span className="rd-sp">Zwischenablage-Verlauf</span>
                <span className="rd-kbd">⌘⇧V</span>
              </MenuItem>
            </Menu>
          )}
        </span>
      ) : attach ? (
        <IconButton icon="plus" label="Datei anhängen" round onClick={attach} />
      ) : (
        clip && !dict.rec && <IconButton icon="clipboard" label="Zwischenablage-Verlauf (⌘⇧V)" round on={clipOpen} data-cliptoggle="" onClick={() => ((lastComposer = me.current), setClipOpen((o) => !o))} />
      )}
      {lead && !dict.rec && lead}
    </>
  );
  const field = dict.rec ? (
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
    mirror !== undefined ? (
      <>
        <textarea rows={1} {...common} className="rd-mirrored" />
        <div className="rd-mirror" aria-hidden="true" ref={mirRef}>
          {mirror}
        </div>
      </>
    ) : (
      <textarea rows={1} {...common} />
    )
  ) : (
    <input {...common} />
  );
  const right = (
    <>
      {chip && !dict.rec && <span className="rd-tag mono">{chip}</span>}
      {tool && !dict.rec && tool}
      {live && !dict.rec && (
        <button
          type="button"
          className={cx("rd-mic", "rd-livebtn", liveHere && "on")}
          aria-label={liveHere ? "GPT Live beenden" : "GPT Live: mit Jeff sprechen"}
          data-tip={liveHere ? "GPT Live beenden" : "GPT Live: mit Jeff sprechen"}
          onClick={() => (liveHere ? stopLive() : ((liveOwner = cid), void startLive(live)))}
        >
          <Icon name="wave" size={15} />
        </button>
      )}
      {!inline && <button type="button" className="rd-mic" aria-label={dict.rec ? "Aufnahme beenden" : "Diktieren"} data-tip={dict.rec ? "Aufnahme beenden" : "Diktieren"} onClick={() => (dict.rec ? dict.stop(true) : dict.start())}>
        <IconSwap on={!!dict.rec} a={<Icon name="stop" size={14} />} b={<Icon name="mic" size={14} />} />
      </button>}
      {/* dimmed and not clickable while there is nothing to send (no text, attachment or quote) */}
      <button type="submit" className="rd-send" aria-label={stopping ? "Stoppen" : (sendAs?.label ?? "Senden")} data-tip={stopping ? "Stoppen" : sendAs?.label} disabled={disabled || (empty && !stopping && !dict.rec)}>
        {stopping ? <Icon name="stop" size={12} /> : <Icon name={sendAs?.icon ?? "up"} size={14} stroke={1.8} />}
      </button>
    </>
  );
  const form = (
    <form
      className={cx("rd-cw", !inline && className, inline && "inline")}
      data-cid={cid}
      style={style}
      onSubmit={submit}
      onDragOver={onFiles ? (e) => hovering(e.dataTransfer.types) === "files" && e.preventDefault() : undefined}
      onDrop={onFiles ? (e) => !e.defaultPrevented && hovering(e.dataTransfer.types) === "files" && (e.preventDefault(), e.dataTransfer.files.length && onFiles(Array.from(e.dataTransfer.files))) : undefined}
    >
      {quotes.some((q) => !q.chip) && (
        <div className="rd-quotes" aria-label="Zitate für die nächste Nachricht">
          {quotes.filter((q) => !q.chip).map((q) => (
            <div key={q.id} className={cx("rd-quote", isPick(q) && "pick")} role="button" tabIndex={0} title="Notiz ändern oder Zitat löschen" onClick={(e) => editQuote(q, e.currentTarget.getBoundingClientRect())} onKeyDown={(e) => e.key === "Enter" && editQuote(q, e.currentTarget.getBoundingClientRect())}>
              {isPick(q) && q.image && <img className="rd-quote-img" src={q.image} alt="" />}
              <span className={cx("rd-quote-t", isPick(q) && "rd-mono")}>{q.text.replace(/\s+/g, " ")}</span>
              {q.note ? <span className="rd-quote-n">{q.note}</span> : <span className="rd-quote-add">Notiz</span>}
              <span className="rd-quote-s">{q.source}</span>
              <button type="button" aria-label="Zitat entfernen" onClick={(e) => (e.stopPropagation(), removeQuote(q.id))}>
                <Icon name="x" size={10} />
              </button>
            </div>
          ))}
        </div>
      )}
      {liveHere && liveNow && <LiveView s={liveNow} />}
      {above}
      {slashOpen && <SlashMenu id={`${cid}-slash`} rows={slashRows} sel={slashSel} onHover={setSlashAt} onPick={pickSlash} />}
      {clip && clipOpen && <ClipPicker api={clip} canFiles={!!onFiles} onClose={() => (setClipOpen(false), ref.current?.focus())} onText={insert} onFiles={takeFiles} />}
      <div className={cx("rd-pill", lift && "lift", dict.rec && "rec", stacked && "stack", inline && "inline", hasMirror && "mirrored", pillClass)}>
        {drop !== undefined && <DropHint text={drop} />}
        {quotes.some((q) => q.chip) && (
          <div className="rd-qchips" aria-label="Übernommen in die nächste Nachricht">
            {quotes.filter((q) => q.chip).map((q) => (
              <span key={q.id} className="rd-qchip" title={q.ref ? `${q.source}: ${q.text}` : `${q.source}\n\n${q.text}`}>
                <Icon name={q.ref ? REF_ICON[q.ref.kind] : "quote"} size={12} />
                <span className="rd-qchip-s">{q.source}</span>
                <span className="rd-qchip-t">{q.text.replace(/\s+/g, " ")}</span>
                <button type="button" aria-label={q.ref ? "Verweis entfernen" : "Zitat entfernen"} onClick={() => removeQuote(q.id)}>
                  <Icon name="x" size={10} />
                </button>
              </span>
            ))}
          </div>
        )}
        {stacked ? (
          <>
            {field}
            <div className="rd-cbar" ref={barRef}>
              <div className="rd-cbar-l">{left}</div>
              <div className="rd-cbar-r">{right}</div>
            </div>
          </>
        ) : (
          <>
            {!inline && left}
            {token && !dict.rec && (
              <span className="rd-ctok" aria-hidden="true">
                {token}
              </span>
            )}
            {field}
            {right}
          </>
        )}
      </div>
      {!inline && <div className="rd-meta">{dict.note ?? meta}</div>}
    </form>
  );
  return inline ? (
    <div className={cx("rd-cinl", className)}>
      {avatar}
      {form}
    </div>
  ) : (
    form
  );
}

/** Fits the composer's toolbar into its width without wrapping, one step at a time (classes on `.rd-cbar`):
 *  1 `fit-m` the model pill keeps only its icon and chevron; 2 `fit-p` the project pill's name ends in … (never
 *  under about 12 characters, "Ohne Projekt" never); 3 `fit-pi` the project pill keeps only folder and chevron.
 *  Measured, not guessed: the pills' text depends on the project, the harness and the Mac app's clipboard button. */
function useComposerFit(ref: { current: HTMLDivElement | null }, on: boolean) {
  useLayoutEffect(() => {
    const bar = ref.current;
    if (!on || !bar) return;
    const steps = ["fit-m", "fit-p", "fit-pi"];
    const l = bar.firstElementChild as HTMLElement | null;
    const r = bar.lastElementChild as HTMLElement | null;
    let busy = false;
    const fit = () => {
      if (busy || !l || !r) return;
      busy = true;
      bar.classList.remove(...steps);
      // The left group shrinks to the room the right group (fixed size) leaves; it fits when its controls side by
      // side (with their gaps) are no wider. Measured on the controls, not scrollWidth: the round buttons' hit areas
      // and the + menu (absolute) reach past them.
      const fits = () => {
        const kids = Array.from(l.children) as HTMLElement[];
        const gap = parseFloat(getComputedStyle(l).columnGap) || 0;
        const need = kids.reduce((n, k) => n + k.getBoundingClientRect().width, 0) + gap * Math.max(0, kids.length - 1);
        return need <= l.getBoundingClientRect().width + 0.5;
      };
      for (const st of steps) {
        if (fits()) break;
        bar.classList.add(st);
      }
      busy = false;
    };
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(bar);
    // a picked project or harness changes a pill's text: fit again (our own class changes are attributes, not watched)
    const mo = new MutationObserver(fit);
    mo.observe(bar, { childList: true, subtree: true, characterData: true });
    return () => (ro.disconnect(), mo.disconnect());
  }, [on]);
}

/** The composer that started the running GPT Live conversation (its panel shows there). */
let liveOwner: string | null = null;

/* ---------- GPT Live: the look (gptlive.ts drives the call) ---------- */
type LivePhase = NonNullable<ReturnType<typeof useLive>>["phase"];
/** What the visualizer shows: the call's phase, or "speaking" while Jeff's voice is audible. */
type VizState = LivePhase | "speaking";

const media = (q: string) => (typeof window !== "undefined" ? window.matchMedia(q) : null);
export function useMedia(q: string) {
  return useSyncExternalStore(
    (f) => {
      const m = media(q);
      m?.addEventListener("change", f);
      return () => m?.removeEventListener("change", f);
    },
    () => !!media(q)?.matches,
  );
}

/** Mic muted in the running call (the fullscreen view's button); reset when a call ends. */
let liveMuted = false;
const BARS = 5;
/** Bands from low to high, laid out so the strongest (lowest) sits in the middle. */
const BAR_ORDER = [3, 1, 0, 2, 4];

/**
 * Levels of the call's audio, read through Web Audio analysers on the mic and on Jeff's voice (read-only:
 * nothing is connected to the speakers). Writes each bar's level to its `--v`, every frame, without React;
 * returns whether Jeff is speaking now.
 */
function useLiveLevels(phase: LivePhase, muted: boolean) {
  const ref = useRef<HTMLSpanElement>(null);
  const [speaking, setSpeaking] = useState(false);
  const live = phase === "listening" || phase === "asking";
  const asking = useRef(false);
  asking.current = phase === "asking";
  liveMuted = muted;
  useEffect(() => {
    if (!live) {
      setSpeaking(false);
      return;
    }
    const AC = window.AudioContext ?? (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    const ctx = new AC();
    void ctx.resume().catch(() => {});
    const taps = new Map<MediaStream, AnalyserNode>();
    const tap = (st: MediaStream | null) => {
      if (!st || !st.getAudioTracks().length) return null;
      let a = taps.get(st);
      if (!a) {
        try {
          a = ctx.createAnalyser();
          a.fftSize = 256;
          a.smoothingTimeConstant = 0.72;
          ctx.createMediaStreamSource(st).connect(a);
          taps.set(st, a);
        } catch {
          return null;
        }
      }
      return a;
    };
    const buf = new Uint8Array(128);
    const zero = new Array<number>(BARS).fill(0);
    // Speech lives roughly in bins 2..40 (~350 Hz to 7.5 kHz at 48 kHz); five bands across it.
    const bands = (a: AnalyserNode | null) => {
      if (!a) return zero;
      a.getByteFrequencyData(buf);
      const out: number[] = [];
      const lo = 2;
      const w = (40 - lo) / BARS;
      for (let b = 0; b < BARS; b++) {
        let sum = 0;
        const from = Math.floor(lo + b * w);
        const to = Math.floor(lo + (b + 1) * w);
        for (let k = from; k < to; k++) sum += buf[k];
        const v = sum / (to - from) / 255;
        out.push(Math.min(1, Math.max(0, (v - 0.15) * 1.6)));
      }
      return out;
    };
    let raf = 0;
    let said = false;
    let heardAt = 0;
    const tick = (t: number) => {
      raf = requestAnimationFrame(tick);
      const { mic, remote } = liveStreams();
      mic?.getAudioTracks().forEach((tr) => tr.enabled === liveMuted && (tr.enabled = !liveMuted));
      const r = bands(tap(remote));
      const loud = r.reduce((x, y) => x + y, 0) / BARS;
      if (loud > 0.05) {
        heardAt = t;
        if (!said) (said = true), setSpeaking(true);
      } else if (said && t - heardAt > 450) (said = false), setSpeaking(false);
      // Thinking: flat bars under the sweep; listening: Alex's level (none while muted).
      const show = said ? r : liveMuted || asking.current ? zero : bands(tap(mic));
      const el = ref.current;
      if (el) for (let i = 0; i < el.children.length; i++) (el.children[i] as HTMLElement).style.setProperty("--v", show[BAR_ORDER[i % BARS]].toFixed(3));
    };
    raf = requestAnimationFrame(tick);
    return () => {
      cancelAnimationFrame(raf);
      const el = ref.current;
      if (el) for (const c of Array.from(el.children)) (c as HTMLElement).style.removeProperty("--v");
      void ctx.close().catch(() => {});
    };
  }, [live]);
  return { ref, speaking };
}

/** Five bars in the manner of a voice agent's visualizer: a sweep while connecting or thinking, the
 *  live level while listening (Alex) or speaking (Jeff), flat when the call is over. */
function LiveBars({ state, barsRef }: { state: VizState; barsRef: React.RefObject<HTMLSpanElement | null> }) {
  return (
    <span ref={barsRef} className="rd-viz" data-state={state} aria-hidden="true">
      {Array.from({ length: BARS }, (_, i) => (
        <i key={i} style={{ "--i": i } as CSSProperties} />
      ))}
    </span>
  );
}

/** Error glow: clearly red (the light theme's tuning washes red out to pink, so it always uses the dark one). */
const GLOW_RED = ["#ff3b30", "#ff453a", "#e0262f", "#ff5c4d", "#d91f26", "#ff4f45", "#c81d25"];

/**
 * The fullscreen call's voice glow: the original voice-glow (vendored, type mobile, colorful) behind the transcript
 * and the buttons. It reads the call's own streams (Alex's mic, or Jeff's voice while he speaks) through its own
 * read-only analyser, exactly as the original does with a microphone; nothing here changes the call. Thinking is our
 * own driver of its `motion` input (the original's is Pro): the lobes gather into one soft beam that sways gently
 * round the middle, as on the iPhone (ios/Jeff/Views/LiveCall.swift). Reduced motion: no beam, a still glow.
 */
function LiveGlow({ state, muted }: { state: VizState; muted: boolean }) {
  const still = useMedia("(prefers-reduced-motion: reduce)");
  const thinking = (state === "connecting" || state === "asking") && !still;
  const on = useRef(thinking);
  on.current = thinking;
  const beam = useRef({ gather: 0, t: 0, last: 0 });
  const motion = useCallback((): VoiceBeamMotion | null => {
    const b = beam.current;
    const now = performance.now();
    const dt = b.last ? Math.min(0.05, (now - b.last) / 1000) : 1 / 60;
    b.last = now;
    const target = on.current ? 1 : 0;
    b.gather += (target - b.gather) * (1 - Math.exp(-dt / (target ? 0.45 : 0.35)));
    if (b.gather < 0.002) return (b.t = 0), null;
    b.t += dt;
    const ph = (2 * Math.PI * b.t) / 3.2;
    return { gather: b.gather, offset: 0.3 * Math.sin(ph), stretch: 0.25 * Math.abs(Math.cos(ph)), heldLevel: 0.45 };
  }, []);
  const error = state === "error";
  const { mic, remote } = liveStreams();
  const stream = state === "speaking" ? remote : state === "listening" && !muted ? mic : null;
  const dark = document.body.classList.contains("rd-dark");
  return (
    <VoiceBeam
      type="mobile"
      className="rd-livefs-glow"
      theme={error || dark ? "dark" : "light"}
      stream={stream}
      level={error ? 0.42 : (state === "connecting" || state === "asking") && still ? 0.35 : 0}
      motion={motion}
      active={state !== "ended"}
      idle={error ? 0 : muted && state === "listening" ? 0.22 : undefined}
      {...(error ? { colors: GLOW_RED, hueRange: 0, bandStrength: 0, coreLight: 0, saturation: 2, strength: 1 } : {})}
      aria-hidden="true"
    >
      <div className="rd-livefs-glow-host" />
    </VoiceBeam>
  );
}

const liveLabel = (s: NonNullable<ReturnType<typeof useLive>>, speaking: boolean, muted: boolean) =>
  s.phase === "connecting"
    ? "Verbindet …"
    : s.phase === "error"
      ? (s.error ?? "Fehler")
      : s.phase === "ended"
        ? "Gespräch beendet"
        : speaking
          ? "Jeff spricht"
          : s.phase === "asking"
            ? "Jeff denkt nach …"
            : muted
              ? "Stumm"
              : "Hört zu";

/** Why sharing did not work, under the call's head; the call goes on. */
function ShareNoteLine({ note }: { note: NonNullable<ReturnType<typeof useLive>>["shareNote"] }) {
  if (!note) return null;
  return (
    <div className="rd-live-n">
      <span>{note.text}</span>
      {note.settings && (
        <button type="button" className="rd-live-x" onClick={() => void shell()?.screenSettings?.()}>
          Einstellungen öffnen
        </button>
      )}
      <button type="button" className="rd-live-x ico" aria-label="Hinweis schließen" onClick={clearShareNote}>
        <Icon name="x" size={12} />
      </button>
    </div>
  );
}

/** The running conversation: over the composer on a desk, fullscreen on a phone or touch screen. */
function LiveView({ s }: { s: NonNullable<ReturnType<typeof useLive>> }) {
  const full = useMedia("(max-width: 640px), (pointer: coarse)");
  const [muted, setMuted] = useState(false);
  const { ref, speaking } = useLiveLevels(s.phase, muted);
  const over = s.phase === "error" || s.phase === "ended";
  useEffect(() => () => void (liveMuted = false), []);
  const state: VizState = speaking && !over ? "speaking" : s.phase;
  // env(safe-area-inset-*) is only non-zero with viewport-fit=cover; set it while the fullscreen call is
  // open (not app-wide, so nothing else moves under the notch) and put the old value back after.
  useEffect(() => {
    const m = full ? document.querySelector<HTMLMetaElement>('meta[name="viewport"]') : null;
    if (!m || /viewport-fit/.test(m.content)) return;
    const was = m.content;
    m.content = `${was}, viewport-fit=cover`;
    return () => void (m.content = was);
  }, [full]);
  const label = liveLabel(s, speaking, muted);
  const sharing = s.share === "on";
  if (full) {
    const root = document.querySelector(".rd-root");
    const view = (
      <div className={cx("rd-livefs", s.phase)} role="dialog" aria-modal="true" aria-label="GPT Live">
        <LiveGlow state={state} muted={muted} />
        <div className="rd-livefs-top">{sharing ? "GPT Live · Bildschirm wird geteilt" : "GPT Live"}</div>
        <div className="rd-livefs-mid">
          <p className="rd-livefs-l" role="status" aria-live="polite">
            {label}
          </p>
          <ShareNoteLine note={s.shareNote} />
        </div>
        <div className="rd-livefs-t">
          {s.lines.slice(-4).map((l, k) => (
            <p key={k} className={l.who}>
              <b>{l.who === "du" ? "Du" : "Jeff"}</b>
              <span>{l.text}</span>
            </p>
          ))}
        </div>
        <div className="rd-livefs-bar">
          {over ? (
            <button type="button" className="rd-livefs-btn" onClick={() => stopLive()} aria-label="Schließen">
              <Icon name="x" size={24} />
            </button>
          ) : (
            <>
              <button type="button" className={cx("rd-livefs-btn", muted && "on")} onClick={() => setMuted(!muted)} aria-pressed={muted} aria-label={muted ? "Mikrofon an" : "Mikrofon stumm"}>
                <Icon name={muted ? "micOff" : "mic"} size={24} />
              </button>
              {s.share !== "none" && (
                <button type="button" className={cx("rd-livefs-btn", sharing && "on")} onClick={toggleShare} aria-label={sharing ? "Bildschirm nicht mehr teilen" : "Bildschirm teilen"}>
                  <Icon name="share" size={24} />
                </button>
              )}
              <button type="button" className="rd-livefs-btn end" onClick={() => stopLive()} aria-label="Auflegen">
                <Icon name="phone" size={28} style={{ transform: "rotate(135deg)" }} />
              </button>
            </>
          )}
        </div>
      </div>
    );
    return root ? createPortal(view, root) : view;
  }
  return (
    <div className={cx("rd-live", s.phase)} role="status" aria-live="polite">
      <div className="rd-live-h">
        <LiveBars state={state} barsRef={ref} />
        <span className="rd-live-l">GPT Live · {label}</span>
        <span className="rd-sp" />
        {s.share !== "none" && (
          <button type="button" className={cx("rd-live-x", "share", sharing && "on")} onClick={toggleShare} aria-label={sharing ? "Bildschirm nicht mehr teilen" : undefined} data-tip={sharing ? "Bildschirm nicht mehr teilen" : undefined}>
            <Icon name="share" size={14} />
            {sharing ? "Teilt Bildschirm" : "Bildschirm teilen"}
            {sharing && <Icon name="x" size={12} />}
          </button>
        )}
        <button type="button" className="rd-live-x" onClick={() => stopLive()}>
          {over ? "Schließen" : "Beenden"}
        </button>
      </div>
      <ShareNoteLine note={s.shareNote} />
      {s.lines.length > 0 && (
        <div className="rd-live-t">
          {s.lines.slice(-4).map((l, k) => (
            <p key={k} className={l.who}>
              <b>{l.who === "du" ? "Du" : "Jeff"}</b> {l.text}
            </p>
          ))}
        </div>
      )}
    </div>
  );
}

/** The composer that had focus last: the clipboard shortcut and Finder paste go there. */
let lastComposer: object | null = null;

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
    // Esc closes only the popover: the pane or view behind it (which listens on window) sees it handled.
    const key = (e: globalThis.KeyboardEvent) => {
      if (e.key === "Escape") e.preventDefault(), close();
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
      <span className="rd-col rd-sp" style={{ gap: "var(--s05)" }}>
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
export const AreaLine = ({ color, logo, logoFull, children }: { color?: string; logo?: string | null; logoFull?: boolean; children: ReactNode }) => (
  <span className="rd-ebl">
    {color && (logo ? <Swatch color={color} logo={logo} logoFull={logoFull} size={12} /> : <i style={{ background: color }} />)}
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

/* ---------- clipboard history ---------- */
const ago = (t: number) => {
  const m = Math.round((Date.now() - t) / 60000);
  return m < 1 ? "gerade" : m < 60 ? `vor ${m} Min.` : m < 1440 ? `vor ${Math.round(m / 60)} Std.` : shortDate(t);
};
const base = (p: string) => p.split("/").pop() || p;

/** What was copied on this Mac, newest first: type to filter, ↑↓ and Enter or a click to insert. Text goes
 *  in at the cursor; pictures and files are attached (where the composer takes files). */
/** The slash menu over a composer: the commands matching what follows `/`, name and one line of what it does.
 *  The field keeps focus (arrows move, Enter or Tab takes, Esc closes); about eight rows show, the rest scroll. */
function SlashMenu({ id, rows, sel, onHover, onPick }: { id: string; rows: SlashCommand[]; sel: number; onHover: (i: number) => void; onPick: (c: SlashCommand) => void }) {
  const list = useRef<HTMLDivElement>(null);
  const names = rows.map((c) => c.name).join("\n");
  useLayoutEffect(() => {
    const el = list.current?.children[sel] as HTMLElement | undefined;
    el?.scrollIntoView({ block: "nearest" });
  }, [sel, names]); // not `rows`: a new array on every render would scroll the page back to the menu
  return (
    <div className="rd-slash" role="presentation">
      <div ref={list} className="rd-slash-l" id={id} role="listbox" aria-label="Befehle">
        {rows.map((c, i) => (
          <div
            key={c.name}
            id={`${id}-${i}`}
            role="option"
            aria-selected={i === sel}
            className={cx("rd-slash-i", i === sel && "on")}
            onMouseMove={() => i !== sel && onHover(i)}
            onPointerDown={(e) => e.preventDefault()}
            onClick={() => onPick(c)}
            title={c.desc || undefined}
          >
            <span className="rd-slash-n">/{c.name}</span>
            <span className="rd-slash-d">{c.desc}</span>
            {c.skill && <span className="rd-slash-k">Skill</span>}
          </div>
        ))}
      </div>
    </div>
  );
}

function ClipPicker({ api, canFiles, onClose, onText, onFiles }: { api: NonNullable<ShellApi["clipboard"]>; canFiles: boolean; onClose: () => void; onText: (t: string) => void; onFiles: (f: File[]) => void }) {
  const [all, setAll] = useState<ClipEntry[] | null>(null);
  const [q, setQ] = useState("");
  const [at, setAt] = useState(0);
  const [sure, setSure] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  // Outside clicks close it, except on its own button (that toggles it).
  useEffect(() => {
    const down = (e: PointerEvent) => {
      const t = e.target as HTMLElement;
      if (!box.current?.contains(t) && !t.closest?.("[data-cliptoggle]")) onClose();
    };
    const esc = (e: globalThis.KeyboardEvent) => e.key === "Escape" && (e.preventDefault(), onClose());
    document.addEventListener("pointerdown", down, true);
    document.addEventListener("keydown", esc);
    return () => (document.removeEventListener("pointerdown", down, true), document.removeEventListener("keydown", esc));
  }, []);
  const load = () => api.list().then(setAll).catch(() => setAll([]));
  useEffect(() => void load(), []);
  const ql = q.trim().toLowerCase();
  const shown = (all ?? []).filter((e) => !ql || (e.text ?? "").toLowerCase().includes(ql) || (e.paths ?? []).some((p) => p.toLowerCase().includes(ql)) || (e.kind === "image" && "bild".includes(ql)));
  const pick = async (e: ClipEntry | undefined) => {
    if (!e) return;
    if (e.kind !== "text" && !canFiles) return;
    const got = await api.get(e.id);
    if (!got) return void load();
    onClose();
    if (got.kind === "text") onText(got.text);
    else if (got.files.length) onFiles(got.files.map(clipToFile));
  };
  const key = (e: KeyboardEvent) => {
    if (e.key === "ArrowDown") (e.preventDefault(), setAt((a) => Math.min(a + 1, shown.length - 1)));
    else if (e.key === "ArrowUp") (e.preventDefault(), setAt((a) => Math.max(a - 1, 0)));
    else if (e.key === "Enter") (e.preventDefault(), void pick(shown[at]));
  };
  useEffect(() => setAt(0), [q]);
  return (
    <div ref={box} className="rd-pop rd-clip" role="dialog" aria-label="Zwischenablage-Verlauf">
      <div className="rd-clip-h">
        <Icon name="search" size={13} />
        <input autoFocus value={q} onChange={(e) => setQ(e.target.value)} onKeyDown={key} placeholder="Zwischenablage durchsuchen" aria-label="Zwischenablage durchsuchen" />
        <span className="rd-clip-k">nur auf diesem Mac</span>
      </div>
      <div className="rd-clip-l" role="listbox">
        {all === null ? (
          <div className="rd-clip-e">Lädt …</div>
        ) : shown.length === 0 ? (
          <div className="rd-clip-e">{all.length ? "Nichts gefunden." : "Nichts kopiert. Was du ab jetzt kopierst, steht hier."}</div>
        ) : (
          shown.map((e, i) => {
            const off = e.kind !== "text" && !canFiles;
            return (
              <div key={e.id} role="option" aria-selected={i === at} aria-disabled={off} className={cx("rd-clip-i", i === at && "on", off && "off")} onMouseEnter={() => setAt(i)} onClick={() => void pick(e)} title={off ? "Hier gehen keine Dateien" : undefined}>
                {e.kind === "image" ? (
                  e.thumb ? <img src={e.thumb} alt="" /> : <Icon name="image" size={14} />
                ) : (
                  <Icon name={e.kind === "files" ? "files" : "doc"} size={14} />
                )}
                <span className="rd-clip-t">{e.kind === "text" ? e.text : e.kind === "image" ? `Bild · ${e.w}×${e.h}` : (e.paths ?? []).map(base).join(", ")}</span>
                <span className="rd-clip-a">{ago(e.at)}</span>
                <button type="button" className="rd-clip-x" aria-label="Aus dem Verlauf entfernen" onClick={(ev) => (ev.stopPropagation(), void api.remove(e.id).then(load))}>
                  <Icon name="x" size={11} />
                </button>
              </div>
            );
          })
        )}
      </div>
      {(all?.length ?? 0) > 0 && (
        <div className="rd-clip-f">
          <span>{all!.length === 1 ? "1 Eintrag" : `${all!.length} Einträge`} · Passwörter aus 1Password werden nie gespeichert</span>
          <button type="button" className={cx("rd-clip-c", sure && "bad")} onClick={() => (sure ? void api.clear().then(() => (setSure(false), load())) : setSure(true))}>
            {sure ? "Wirklich alles löschen?" : "Verlauf löschen"}
          </button>
        </div>
      )}
    </div>
  );
}

/* ---------- quoting ---------- */
/** Over selected text in a message (as in Claude): the quote, a note on it and a button that collects it
 *  (Enter does the same; ⌘Enter sends quote and note right away from the composer it belongs to). Clicking a
 *  collected quote's card opens it here again: change the note, or delete it. */
export function QuoteLayer() {
  const o = useOffer();
  const [t, setT] = useState("");
  const [err, setErr] = useState("");
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    setT(o?.note ?? "");
    setErr("");
    // A pick (the click was in the page, not here) and a reopened card: the note field takes the keys.
    if (o?.edit || o?.pick) requestAnimationFrame(() => field.current?.focus());
  }, [o?.text, o?.edit, o?.pick]);
  if (!o) return null;
  const w = 380;
  const left = Math.max(8, Math.min(o.x - w / 2, window.innerWidth - w - 8));
  const above = o.y > (o.pick ? 230 : 150);
  const add = () => {
    const to = o.to;
    takeOffer(t);
    window.getSelection()?.removeAllRanges();
    composerOf(to)?.focus();
  };
  const sendNow = () => {
    if (!t.trim() || !replyToOffer(t.trim())) return add();
    window.getSelection()?.removeAllRanges();
  };
  return (
    <div className="rd-qpop" role="dialog" aria-label="Zitat" style={{ left, width: w, ...(above ? { bottom: window.innerHeight - o.y + 10 } : { top: o.yb != null ? Math.min(o.yb + 10, window.innerHeight - 200) : o.y + 28 }) }} onMouseDown={(e) => (e.target as HTMLElement).tagName !== "INPUT" && e.preventDefault()}>
      {o.pick ? (
        <div className="rd-qpop-pick">
          {o.pick.image && <img src={o.pick.image} alt="" />}
          <span className="rd-mono">{o.text}</span>
        </div>
      ) : (
        <blockquote className="rd-qpop-q">{o.text.replace(/\s+/g, " ").trim()}</blockquote>
      )}
      <div className="rd-qpop-r">
        <input
          ref={field}
          value={t}
          onChange={(e) => (setT(e.target.value), setDraft(e.target.value))}
          // Something else taking the focus while Alex writes (a running session's composer or prompt
          // mounting with autofocus) loses it back here at once, inside the blur: one frame later his next keys
          // would already be in the other field. Closing the popover (a click outside, Escape, Sammeln, Senden)
          // clears the offer first, so then the focus goes; leaving the window or tabbing within it does not count.
          onBlur={(e) => {
            const to = e.relatedTarget as HTMLElement | null;
            if (!offerOpen() || !e.target.value.trim() || to?.closest(".rd-qpop") || !document.hasFocus()) return;
            const el = e.target;
            el.focus();
            // a browser that finishes the other field's focus after this handler: once more when it is done
            queueMicrotask(() => offerOpen() && el.isConnected && document.activeElement !== el && !document.activeElement?.closest(".rd-qpop") && el.focus());
          }}
          onKeyDown={(e) => {
            if (e.key === "Enter" && !e.nativeEvent.isComposing) (e.preventDefault(), e.metaKey || e.ctrlKey ? sendNow() : add());
            if (e.key === "Escape") (e.preventDefault(), dropOffer());
          }}
          placeholder={o.edit || o.pick ? (o.pick ? "Notiz dazu" : "Notiz zum Zitat") : "Antwort schreiben"}
          aria-label="Notiz zum Zitat"
        />
        {o.edit && (
          <button type="button" className="rd-qpop-add" aria-label="Zitat löschen" data-tip="Zitat löschen" onClick={() => (removeQuote(o.edit!), dropOffer())}>
            <Icon name="trash" size={16} />
          </button>
        )}
        <button type="button" className="rd-qpop-add" aria-label={o.edit ? "Notiz speichern" : "Zu den Zitaten"} data-tip={o.edit ? "Speichern" : "Sammeln (⌘Enter sendet gleich)"} onClick={add}>
          <Icon name={o.edit ? "check" : "quote"} size={16} />
        </button>
      </div>
      {err && <div className="rd-qpop-e">{err}</div>}
    </div>
  );
}
